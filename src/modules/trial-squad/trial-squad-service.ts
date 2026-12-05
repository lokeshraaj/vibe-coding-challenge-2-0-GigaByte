import mongoose from "mongoose";
import {
  Academy,
  AuditLog,
  Coach,
  Match,
  MatchParticipant,
  Player,
  Scout,
  TrialSquad,
  ITrialSquadDocument,
  ITrialSquadPlayerSubdoc,
  resolveAthleteKey,
} from "@/models";
import { calculatePlayerEligibilityFromDb } from "@/modules/eligibility/eligibility-service";
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  TenantIsolationError,
  ValidationError,
} from "@/lib/errors";
import {
  IEligibilityCalculation,
  IPlayerTrialResult,
  ITrialSquad,
  ITrialSquadPlayerSnapshot,
  TrialSquadStatus,
} from "@/types";
import {
  REQUIRED_SQUAD_SIZE,
  SportAverageResult,
  TrialSquadCandidate,
  buildShortSquadSummary,
  compareTrialCandidates,
  computeSportMatchScoreAverage,
  normalizeTrialDate,
  selectTopTrialCandidates,
} from "./trial-squad-ranking";

const MAX_AUTO_SELECT_RETRIES = 3;

export interface CreateTrialSquadInput {
  academyId: string;
  coachId: string;
  actorUserId: string;
  sport: string;
  trialDate: string; // YYYY-MM-DD
  title?: string;
  playerIds?: string[];
  coachSport?: string | null;
}

export interface UpdateTrialSquadInput {
  squadId: string;
  academyId: string;
  coachId: string;
  actorUserId: string;
  coachSport?: string | null;
  action: "SET" | "ADD" | "REMOVE" | "REPLACE" | "AUTO_SELECT";
  title?: string;
  playerIds?: string[];
  playerId?: string;
  replacePlayerId?: string;
  expectedVersion?: number;
}

export interface LockTrialSquadInput {
  squadId: string;
  academyId: string;
  coachId: string;
  actorUserId: string;
  coachSport?: string | null;
}

export interface TrialSquadMutationResult {
  squad: ITrialSquad;
  actualCount: number;
  requiredCount: number;
  isShort: boolean;
  message: string;
}

function assertValidObjectId(id: string, label: string): mongoose.Types.ObjectId {
  if (!id || !mongoose.Types.ObjectId.isValid(id)) {
    throw new BadRequestError(`Invalid ${label} ID.`);
  }
  return new mongoose.Types.ObjectId(id);
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildSportRegex(sport: string): RegExp {
  return new RegExp(`^${escapeRegex(sport.trim())}$`, "i");
}

function isDuplicateKeyError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const err = error as Record<string, any>;
  return (
    err.code === 11000 ||
    err.cause?.code === 11000 ||
    err.errorResponse?.code === 11000
  );
}

function mapSnapshotToDto(subdoc: ITrialSquadPlayerSubdoc): ITrialSquadPlayerSnapshot {
  return {
    playerId: subdoc.playerId.toString(),
    athleteKey: subdoc.athleteKey,
    playerCode: subdoc.playerCode,
    playerName: subdoc.playerName,
    position: subdoc.position,
    attendancePercentage: subdoc.attendancePercentage,
    matchesPlayed: subdoc.matchesPlayed,
    averageScore:
      typeof subdoc.averageScore === "number" && Number.isFinite(subdoc.averageScore)
        ? subdoc.averageScore
        : null,
    hasRecordedScore: Boolean(subdoc.hasRecordedScore),
    rank: subdoc.rank,
    selectedManually: Boolean(subdoc.selectedManually),
    selectedAt: subdoc.selectedAt
      ? new Date(subdoc.selectedAt).toISOString()
      : new Date().toISOString(),
  };
}

function areSameSelectionSets(
  a: Array<{ playerId: mongoose.Types.ObjectId | string }>,
  b: Array<{ playerId: mongoose.Types.ObjectId | string }>
): boolean {
  if (a.length !== b.length) return false;
  const setA = new Set(a.map((item) => item.playerId.toString()));
  return b.every((item) => setA.has(item.playerId.toString()));
}

function mapSquadDocToDto(doc: ITrialSquadDocument | Record<string, any>): ITrialSquad {
  const players = (doc.selectedPlayers || []).map(mapSnapshotToDto);
  const autoPlayers = (
    doc.autoSelectedPlayers && doc.autoSelectedPlayers.length > 0
      ? doc.autoSelectedPlayers
      : doc.isManuallyModified
      ? []
      : doc.selectedPlayers || []
  ).map(mapSnapshotToDto);
  const actualCount = typeof doc.actualCount === "number" ? doc.actualCount : players.length;
  const requiredCount =
    typeof doc.requiredCount === "number" ? doc.requiredCount : REQUIRED_SQUAD_SIZE;

  const isManuallyModified =
    typeof doc.isManuallyModified === "boolean"
      ? doc.isManuallyModified
      : players.some((p: ITrialSquadPlayerSnapshot) => p.selectedManually) ||
        (autoPlayers.length > 0 &&
          !areSameSelectionSets(
            players.map((p: ITrialSquadPlayerSnapshot) => ({ playerId: p.playerId })),
            autoPlayers.map((p: ITrialSquadPlayerSnapshot) => ({ playerId: p.playerId }))
          ));

  return {
    id: doc._id.toString(),
    academyId: doc.academyId.toString(),
    coachId: doc.coachId.toString(),
    sport: doc.sport,
    trialDate: new Date(doc.trialDate).toISOString(),
    title: doc.title || "",
    status: doc.status as TrialSquadStatus,
    requiredCount,
    actualCount,
    isShort: typeof doc.isShort === "boolean" ? doc.isShort : actualCount < requiredCount,
    shortageReason: doc.shortageReason || "",
    autoSelectedPlayers: autoPlayers,
    selectedPlayers: players,
    isManuallyModified,
    lockedAt: doc.lockedAt ? new Date(doc.lockedAt).toISOString() : null,
    lockedBy: doc.lockedBy ? doc.lockedBy.toString() : null,
    version: typeof doc.version === "number" ? doc.version : 0,
    createdAt: doc.createdAt ? new Date(doc.createdAt).toISOString() : new Date().toISOString(),
    updatedAt: doc.updatedAt ? new Date(doc.updatedAt).toISOString() : new Date().toISOString(),
  };
}

/**
 * Computes average match scores strictly scoped to (academyId, sport) for a set of players.
 * Missing/null scores on MatchParticipant entries are never converted to 0.
 */
export async function computePlayersSportAverages(
  academyId: string,
  sport: string,
  playerIds: string[]
): Promise<Map<string, SportAverageResult>> {
  const resultMap = new Map<string, SportAverageResult>();
  for (const id of playerIds) {
    resultMap.set(id, {
      averageScore: null,
      hasRecordedScore: false,
      scoredMatchesCount: 0,
    });
  }

  if (playerIds.length === 0) {
    return resultMap;
  }

  const academyObjId = assertValidObjectId(academyId, "academy");
  const playerObjIds = playerIds.map((id) => assertValidObjectId(id, "player"));

  const sportMatches = await Match.find({
    academyId: academyObjId,
    sport: buildSportRegex(sport),
  })
    .select("_id")
    .lean();

  const sportMatchIds = sportMatches.map((m) => m._id);
  if (sportMatchIds.length === 0) {
    return resultMap;
  }

  const participants = await MatchParticipant.find({
    academyId: academyObjId,
    matchId: { $in: sportMatchIds },
    playerId: { $in: playerObjIds },
  })
    .select("playerId score")
    .lean();

  const scoresByPlayer = new Map<string, Array<number | null | undefined>>();
  for (const entry of participants) {
    const pId = entry.playerId.toString();
    const list = scoresByPlayer.get(pId) || [];
    list.push(entry.score as number | null | undefined);
    scoresByPlayer.set(pId, list);
  }

  for (const [pId, scores] of scoresByPlayer.entries()) {
    resultMap.set(pId, computeSportMatchScoreAverage(scores));
  }

  return resultMap;
}

interface AssignedAthletesOnDate {
  byPlayerId: Map<string, { squadId: string; sport: string }>;
  byAthleteKey: Map<string, { squadId: string; sport: string; playerId: string }>;
}

/**
 * Finds all playerIds AND canonical athleteKeys already assigned to a TrialSquad
 * on trialDate across the entire academy (regardless of sport, coach, team, or squad).
 */
async function getAssignedAthletesForDate(
  academyId: string,
  trialDate: Date,
  excludeSquadId?: mongoose.Types.ObjectId
): Promise<AssignedAthletesOnDate> {
  const query: Record<string, unknown> = {
    academyId: assertValidObjectId(academyId, "academy"),
    trialDate,
  };
  if (excludeSquadId) {
    query._id = { $ne: excludeSquadId };
  }

  const existingSquads = await TrialSquad.find(query)
    .select("_id sport selectedPlayers.playerId selectedPlayers.athleteKey")
    .lean();

  const byPlayerId = new Map<string, { squadId: string; sport: string }>();
  const byAthleteKey = new Map<string, { squadId: string; sport: string; playerId: string }>();
  const missingKeyPlayerIds: mongoose.Types.ObjectId[] = [];
  const missingKeyMeta: Array<{ playerId: string; squadId: string; sport: string }> = [];

  for (const sq of existingSquads) {
    const sqId = sq._id.toString();
    for (const sp of sq.selectedPlayers || []) {
      const pId = sp.playerId.toString();
      byPlayerId.set(pId, { squadId: sqId, sport: sq.sport });
      if (sp.athleteKey) {
        byAthleteKey.set(sp.athleteKey, { squadId: sqId, sport: sq.sport, playerId: pId });
      } else {
        missingKeyPlayerIds.push(sp.playerId as mongoose.Types.ObjectId);
        missingKeyMeta.push({ playerId: pId, squadId: sqId, sport: sq.sport });
      }
    }
  }

  // Fallback resolution for legacy snapshots created prior to athleteKey persistence
  if (missingKeyPlayerIds.length > 0) {
    const legacyPlayers = await Player.find({ _id: { $in: missingKeyPlayerIds } })
      .select("_id athleteGroupId userId")
      .lean();
    const resolvedMap = new Map(
      legacyPlayers.map((lp) => [lp._id.toString(), resolveAthleteKey(lp as any)])
    );
    for (const meta of missingKeyMeta) {
      const key = resolvedMap.get(meta.playerId) || meta.playerId;
      if (!byAthleteKey.has(key)) {
        byAthleteKey.set(key, {
          squadId: meta.squadId,
          sport: meta.sport,
          playerId: meta.playerId,
        });
      }
    }
  }

  return { byPlayerId, byAthleteKey };
}

/**
 * Validates an explicit list of playerIds against:
 * - max 5 players, no duplicate playerIds or duplicate athleteKeys
 * - academy ownership & ACTIVE status
 * - matching sport
 * - authoritative READY status (reusing calculatePlayerEligibilityFromDb; trial-date absence does NOT disqualify)
 * - one-sport-per-player-per-date rule across all sports & coaches in the academy
 * Recomputes authoritative average match scores from DB (never trusts client values).
 */
async function evaluateAndPreparePlayerSnapshots(params: {
  academyId: string;
  sport: string;
  trialDate: Date;
  playerIds: string[];
  selectedManually: boolean;
  autoSelectedIdSet?: Set<string>;
  excludeSquadId?: mongoose.Types.ObjectId;
}): Promise<ITrialSquadPlayerSubdoc[]> {
  const {
    academyId,
    sport,
    trialDate,
    playerIds,
    selectedManually,
    autoSelectedIdSet,
    excludeSquadId,
  } = params;

  if (playerIds.length > REQUIRED_SQUAD_SIZE) {
    throw new ValidationError(
      `A trial squad can contain a maximum of ${REQUIRED_SQUAD_SIZE} players (received ${playerIds.length}).`
    );
  }

  const uniqueSet = new Set<string>();
  for (const pId of playerIds) {
    if (uniqueSet.has(pId)) {
      throw new ValidationError(`Duplicate player ID '${pId}' in squad selection.`);
    }
    uniqueSet.add(pId);
  }

  if (playerIds.length === 0) {
    return [];
  }

  const academyObjId = assertValidObjectId(academyId, "academy");
  const playerObjIds = playerIds.map((id) => assertValidObjectId(id, "player"));

  const players = await Player.find({
    _id: { $in: playerObjIds },
    academyId: academyObjId,
  }).lean();

  const playerMap = new Map(players.map((p) => [p._id.toString(), p]));
  const dateLabel = trialDate.toISOString().split("T")[0];
  const seenAthleteKeys = new Set<string>();

  for (const pId of playerIds) {
    const p = playerMap.get(pId);
    if (!p) {
      throw new NotFoundError(`Player ID '${pId}' not found in this academy.`);
    }
    if (p.status !== "ACTIVE") {
      throw new ValidationError(
        `Player '${p.name}' (${p.playerCode}) has status '${p.status}' and cannot join a trial squad.`
      );
    }
    if (p.sport.trim().toLowerCase() !== sport.trim().toLowerCase()) {
      throw new ForbiddenError(
        `Sport mismatch: Player '${p.name}' belongs to ${p.sport}, not ${sport}.`
      );
    }
    const athleteKey = resolveAthleteKey(p as any);
    if (seenAthleteKeys.has(athleteKey)) {
      throw new ValidationError(
        `Duplicate athlete '${p.name}' (${p.playerCode}) in squad selection.`
      );
    }
    seenAthleteKeys.add(athleteKey);
  }

  // One sport per player per date across the entire academy (regardless of sport/coach/squad)
  const assigned = await getAssignedAthletesForDate(academyId, trialDate, excludeSquadId);
  for (const pId of playerIds) {
    const p = playerMap.get(pId)!;
    const athleteKey = resolveAthleteKey(p as any);
    const existingAssignment =
      assigned.byPlayerId.get(pId) || assigned.byAthleteKey.get(athleteKey);
    if (existingAssignment) {
      throw new ConflictError(
        `Player '${p.name}' (${p.playerCode}) is already participating in ${existingAssignment.sport} on ${dateLabel} and cannot participate in another sport on the same date.`
      );
    }
  }

  // Reuse authoritative Ready calculation for every selected player
  const eligibilities = await Promise.all(
    playerIds.map((pId) => calculatePlayerEligibilityFromDb(academyId, pId))
  );
  const eligMap = new Map(eligibilities.map((e) => [e.playerId, e]));

  for (const pId of playerIds) {
    const elig = eligMap.get(pId)!;
    if (elig.status !== "READY") {
      const p = playerMap.get(pId)!;
      throw new ValidationError(
        `Ineligible player '${p.name}' (${p.playerCode}): status is NOT_READY (${elig.attendancePercentage}% attendance, ${elig.matchesPlayed} matches).`
      );
    }
  }

  // Recompute one-sport match score averages from DB (missing scores stay null)
  const averagesMap = await computePlayersSportAverages(academyId, sport, playerIds);
  const now = new Date();

  return playerIds.map((pId, index) => {
    const p = playerMap.get(pId)!;
    const elig = eligMap.get(pId)!;
    const avg = averagesMap.get(pId)!;
    const isManualEntry = autoSelectedIdSet ? !autoSelectedIdSet.has(pId) : selectedManually;

    return {
      playerId: p._id as mongoose.Types.ObjectId,
      athleteKey: resolveAthleteKey(p as any),
      playerCode: p.playerCode,
      playerName: p.name,
      position: p.position,
      attendancePercentage: elig.attendancePercentage,
      matchesPlayed: elig.matchesPlayed,
      averageScore: avg.averageScore,
      hasRecordedScore: avg.hasRecordedScore,
      rank: index + 1,
      selectedManually: isManualEntry,
      selectedAt: now,
    };
  });
}

/**
 * Selects up to 5 available Ready candidates in (academyId, sport) on trialDate,
 * ranked strictly by one-sport average match score descending (missing scores last).
 * Excludes athletes already participating in any sport on trialDate.
 * Single-day session absence never disqualifies a Ready player.
 */
async function autoSelectRankedSnapshots(params: {
  academyId: string;
  sport: string;
  trialDate: Date;
  excludeSquadId?: mongoose.Types.ObjectId;
}): Promise<{
  snapshots: ITrialSquadPlayerSubdoc[];
  actualCount: number;
  requiredCount: number;
  isShort: boolean;
  shortageReason: string;
}> {
  const { academyId, sport, trialDate, excludeSquadId } = params;
  const academyObjId = assertValidObjectId(academyId, "academy");

  const activePlayers = await Player.find({
    academyId: academyObjId,
    sport: buildSportRegex(sport),
    status: "ACTIVE",
  }).lean();

  const assigned = await getAssignedAthletesForDate(academyId, trialDate, excludeSquadId);
  const availablePlayers = activePlayers.filter((p) => {
    const pId = p._id.toString();
    const athleteKey = resolveAthleteKey(p as any);
    return !assigned.byPlayerId.has(pId) && !assigned.byAthleteKey.has(athleteKey);
  });

  // Authoritative Ready check via existing eligibility-service
  const eligibilities = await Promise.all(
    availablePlayers.map((p) =>
      calculatePlayerEligibilityFromDb(academyId, p._id.toString())
    )
  );
  const eligMap = new Map(eligibilities.map((e) => [e.playerId, e]));

  const readyPlayers = availablePlayers.filter(
    (p) => eligMap.get(p._id.toString())?.status === "READY"
  );

  const readyIds = readyPlayers.map((p) => p._id.toString());
  const averagesMap = await computePlayersSportAverages(academyId, sport, readyIds);
  const playerDocMap = new Map(readyPlayers.map((p) => [p._id.toString(), p]));

  const candidates: TrialSquadCandidate[] = readyPlayers.map((p) => {
    const pId = p._id.toString();
    const elig = eligMap.get(pId)!;
    const avg = averagesMap.get(pId)!;

    return {
      playerId: pId,
      playerCode: p.playerCode,
      playerName: p.name,
      position: p.position,
      sport: p.sport,
      eligibilityStatus: elig.status,
      attendancePercentage: elig.attendancePercentage,
      matchesPlayed: elig.matchesPlayed,
      averageScore: avg.averageScore,
      hasRecordedScore: avg.hasRecordedScore,
    };
  });

  const outcome = selectTopTrialCandidates(
    candidates,
    sport,
    trialDate.toISOString(),
    REQUIRED_SQUAD_SIZE
  );

  const now = new Date();
  const snapshots: ITrialSquadPlayerSubdoc[] = outcome.selected.map((c, idx) => {
    const pDoc = playerDocMap.get(c.playerId)!;
    return {
      playerId: new mongoose.Types.ObjectId(c.playerId),
      athleteKey: resolveAthleteKey(pDoc as any),
      playerCode: c.playerCode,
      playerName: c.playerName,
      position: c.position,
      attendancePercentage: c.attendancePercentage,
      matchesPlayed: c.matchesPlayed,
      averageScore: c.averageScore,
      hasRecordedScore: c.hasRecordedScore,
      rank: idx + 1,
      selectedManually: false,
      selectedAt: now,
    };
  });

  return {
    snapshots,
    actualCount: outcome.actualCount,
    requiredCount: outcome.requiredCount,
    isShort: outcome.isShort,
    shortageReason: outcome.shortageReason,
  };
}

async function recordAuditSafe(params: {
  academyId: string;
  actorId: string;
  action: string;
  resourceId: string;
  details: Record<string, unknown>;
}) {
  try {
    await AuditLog.create({
      academyId: new mongoose.Types.ObjectId(params.academyId),
      actorId: new mongoose.Types.ObjectId(params.actorId),
      action: params.action,
      resourceType: "TRIAL_SQUAD",
      resourceId: params.resourceId,
      details: params.details,
    });
  } catch (err) {
    console.error("[TrialSquad AuditLog Error]", err);
  }
}

function formatSquadResponseMessage(
  actionLabel: string,
  actualCount: number,
  requiredCount: number,
  isShort: boolean,
  shortageReason?: string
): string {
  if (actualCount === 0) {
    return shortageReason || "No eligible Trial Ready players available for selection.";
  }
  if (isShort) {
    return `${actionLabel} as short squad (${actualCount} of ${requiredCount} Trial Ready players selected).`;
  }
  return `${actionLabel} successfully with ${actualCount} Trial Ready players.`;
}

/**
 * 1. Create a Trial Squad (defaults to auto-selecting Top 5 Ready players by sport average).
 */
export async function createTrialSquad(
  input: CreateTrialSquadInput
): Promise<TrialSquadMutationResult> {
  const academyObjId = assertValidObjectId(input.academyId, "academy");
  const coachObjId = assertValidObjectId(input.coachId, "coach");

  const [academy, coach] = await Promise.all([
    Academy.findById(academyObjId).select("_id status").lean(),
    Coach.findOne({ _id: coachObjId, academyId: academyObjId }).select("_id sport").lean(),
  ]);

  if (!academy) {
    throw new NotFoundError("Academy not found.");
  }
  if (!coach) {
    throw new NotFoundError("Coach profile not found in this academy.");
  }

  const requestedSport = input.sport.trim();
  const authoritativeCoachSport = input.coachSport?.trim() || coach.sport?.trim();

  if (
    authoritativeCoachSport &&
    requestedSport.toLowerCase() !== authoritativeCoachSport.toLowerCase()
  ) {
    throw new ForbiddenError(
      `Access denied: You are assigned to ${authoritativeCoachSport} and cannot create a ${requestedSport} trial squad.`
    );
  }

  const effectiveSport = authoritativeCoachSport || requestedSport;
  const trialDate = normalizeTrialDate(input.trialDate);
  const dateLabel = trialDate.toISOString().split("T")[0];
  const squadTitle = input.title?.trim() || `${effectiveSport} Trial Squad — ${dateLabel}`;

  // Explicit manual player selection on creation (while preserving initial auto-selected reference)
  if (input.playerIds !== undefined) {
    const [autoReference, snapshots] = await Promise.all([
      autoSelectRankedSnapshots({
        academyId: input.academyId,
        sport: effectiveSport,
        trialDate,
      }),
      evaluateAndPreparePlayerSnapshots({
        academyId: input.academyId,
        sport: effectiveSport,
        trialDate,
        playerIds: input.playerIds,
        selectedManually: true,
      }),
    ]);

    const autoIdSet = new Set(
      autoReference.snapshots.map((s) => s.playerId.toString())
    );
    const taggedSnapshots = snapshots.map((s) => ({
      ...s,
      selectedManually: !autoIdSet.has(s.playerId.toString()),
    }));
    const isManuallyModified = !areSameSelectionSets(
      taggedSnapshots,
      autoReference.snapshots
    );

    const actualCount = taggedSnapshots.length;
    const { isShort, shortageReason } = buildShortSquadSummary(
      actualCount,
      effectiveSport,
      trialDate.toISOString(),
      REQUIRED_SQUAD_SIZE
    );

    try {
      const created = await TrialSquad.create({
        academyId: academyObjId,
        coachId: coachObjId,
        sport: effectiveSport,
        trialDate,
        title: squadTitle,
        autoSelectedPlayers: autoReference.snapshots,
        selectedPlayers: taggedSnapshots,
        isManuallyModified,
        status: "DRAFT",
        requiredCount: REQUIRED_SQUAD_SIZE,
        actualCount,
        isShort,
        shortageReason,
        version: 0,
      });

      await recordAuditSafe({
        academyId: input.academyId,
        actorId: input.actorUserId,
        action: "TRIAL_SQUAD_CREATED",
        resourceId: created._id.toString(),
        details: {
          sport: effectiveSport,
          trialDate: dateLabel,
          actualCount,
          isShort,
          isManuallyModified,
        },
      });

      const squad = mapSquadDocToDto(created);
      return {
        squad,
        actualCount,
        requiredCount: REQUIRED_SQUAD_SIZE,
        isShort,
        message: formatSquadResponseMessage(
          "Trial squad created",
          actualCount,
          REQUIRED_SQUAD_SIZE,
          isShort,
          shortageReason
        ),
      };
    } catch (err) {
      if (isDuplicateKeyError(err)) {
        throw new ConflictError(
          `One or more selected players were simultaneously assigned to another trial squad on ${dateLabel}.`
        );
      }
      throw err;
    }
  }

  // Automatic Top-5 sport-specific Ready ranking with race-condition retry
  for (let attempt = 1; attempt <= MAX_AUTO_SELECT_RETRIES; attempt++) {
    const selection = await autoSelectRankedSnapshots({
      academyId: input.academyId,
      sport: effectiveSport,
      trialDate,
    });

    try {
      const created = await TrialSquad.create({
        academyId: academyObjId,
        coachId: coachObjId,
        sport: effectiveSport,
        trialDate,
        title: squadTitle,
        autoSelectedPlayers: selection.snapshots,
        selectedPlayers: selection.snapshots,
        isManuallyModified: false,
        status: "DRAFT",
        requiredCount: selection.requiredCount,
        actualCount: selection.actualCount,
        isShort: selection.isShort,
        shortageReason: selection.shortageReason,
        version: 0,
      });

      await recordAuditSafe({
        academyId: input.academyId,
        actorId: input.actorUserId,
        action: "TRIAL_SQUAD_CREATED",
        resourceId: created._id.toString(),
        details: {
          sport: effectiveSport,
          trialDate: dateLabel,
          actualCount: selection.actualCount,
          isShort: selection.isShort,
        },
      });

      const squad = mapSquadDocToDto(created);
      return {
        squad,
        actualCount: selection.actualCount,
        requiredCount: selection.requiredCount,
        isShort: selection.isShort,
        message: formatSquadResponseMessage(
          "Trial squad created",
          selection.actualCount,
          selection.requiredCount,
          selection.isShort,
          selection.shortageReason
        ),
      };
    } catch (err) {
      if (isDuplicateKeyError(err) && attempt < MAX_AUTO_SELECT_RETRIES) {
        continue;
      }
      if (isDuplicateKeyError(err)) {
        throw new ConflictError(
          `Concurrent squad selection conflict on ${dateLabel}. Please retry.`
        );
      }
      throw err;
    }
  }

  throw new ConflictError("Failed to create trial squad due to concurrent updates.");
}

/**
 * 2. Retrieve Trial Squads filtered by academy, sport, trialDate, coachId, and status.
 */
export async function listTrialSquads(filter: {
  academyId?: string;
  coachId?: string;
  sport?: string;
  trialDate?: string;
  status?: TrialSquadStatus;
}): Promise<ITrialSquad[]> {
  const query: Record<string, unknown> = {};

  if (filter.academyId) {
    query.academyId = assertValidObjectId(filter.academyId, "academy");
  }
  if (filter.coachId) {
    query.coachId = assertValidObjectId(filter.coachId, "coach");
  }
  if (filter.sport && filter.sport !== "ALL") {
    query.sport = buildSportRegex(filter.sport);
  }
  if (filter.trialDate) {
    query.trialDate = normalizeTrialDate(filter.trialDate);
  }
  if (filter.status) {
    query.status = filter.status;
  }

  const docs = await TrialSquad.find(query)
    .sort({ trialDate: -1, createdAt: -1 })
    .lean();

  return docs.map(mapSquadDocToDto);
}

/**
 * Sanitizes a squad for Scout visibility by ensuring zero NOT_READY players are ever exposed.
 */
async function sanitizeSquadForScout(
  squad: ITrialSquad,
  eligibilityCache: Map<string, Promise<IEligibilityCalculation>>
): Promise<ITrialSquad> {
  const verifiedPlayers: ITrialSquadPlayerSnapshot[] = [];

  for (const sp of squad.selectedPlayers) {
    let promise = eligibilityCache.get(sp.playerId);
    if (!promise) {
      promise = calculatePlayerEligibilityFromDb(squad.academyId, sp.playerId);
      eligibilityCache.set(sp.playerId, promise);
    }

    try {
      const elig = await promise;
      if (elig.status === "READY") {
        verifiedPlayers.push({
          ...sp,
          rank: verifiedPlayers.length + 1,
        });
      }
    } catch {
      // Player not found or inactive — omit from scout view
    }
  }

  const actualCount = verifiedPlayers.length;
  const requiredCount = squad.requiredCount || REQUIRED_SQUAD_SIZE;
  const { isShort, shortageReason } = buildShortSquadSummary(
    actualCount,
    squad.sport,
    squad.trialDate,
    requiredCount
  );

  return {
    ...squad,
    selectedPlayers: verifiedPlayers,
    actualCount,
    isShort,
    shortageReason: actualCount < requiredCount ? shortageReason : "",
  };
}

/**
 * 3. Retrieve a single Trial Squad by ID with strict role, academy, sport, and scout authorization.
 */
export async function getTrialSquadById(params: {
  squadId: string;
  academyId?: string;
  role: string;
  userId: string;
  coachId?: string;
  sport?: string | null;
}): Promise<ITrialSquad> {
  const squadObjId = assertValidObjectId(params.squadId, "trial squad");
  const isPlatformAdmin = params.role === "PLATFORM_ADMIN" || params.role === "SUPER_ADMIN";

  const doc = await TrialSquad.findById(squadObjId).lean();
  if (!doc) {
    throw new NotFoundError("Trial squad not found.");
  }

  if (!isPlatformAdmin) {
    if (!params.academyId || doc.academyId.toString() !== params.academyId) {
      throw new TenantIsolationError(
        "Cross-tenant access violation: Trial squad belongs to another academy."
      );
    }
  }

  if (params.role === "COACH") {
    if (!params.coachId || doc.coachId.toString() !== params.coachId) {
      throw new ForbiddenError(
        "Unauthorized: Coaches can only access their own trial squads."
      );
    }
    if (params.sport && doc.sport.trim().toLowerCase() !== params.sport.trim().toLowerCase()) {
      throw new ForbiddenError(
        `Access denied: You are assigned to ${params.sport} and cannot access ${doc.sport} squads.`
      );
    }
  }

  const dto = mapSquadDocToDto(doc);

  if (params.role === "SCOUT") {
    const scoutRecord = await Scout.findOne({
      userId: assertValidObjectId(params.userId, "user"),
      academyId: assertValidObjectId(params.academyId || "", "academy"),
    })
      .populate("assignedCoachId", "sport")
      .lean();

    if (!scoutRecord || !scoutRecord.assignedCoachId) {
      throw new ForbiddenError("No assigned coach associated with this scout profile.");
    }

    const assignedCoachId =
      (scoutRecord.assignedCoachId as any)._id?.toString() ||
      scoutRecord.assignedCoachId.toString();

    if (doc.coachId.toString() !== assignedCoachId) {
      throw new ForbiddenError(
        "Unauthorized: Scouts can only view squads managed by their assigned coach."
      );
    }

    const scoutSport =
      params.sport || scoutRecord.sport || (scoutRecord.assignedCoachId as any).sport;

    if (scoutSport && doc.sport.trim().toLowerCase() !== scoutSport.trim().toLowerCase()) {
      throw new ForbiddenError(
        `Access denied: Scout discipline (${scoutSport}) does not match squad sport (${doc.sport}).`
      );
    }

    return sanitizeSquadForScout(dto, new Map());
  }

  return dto;
}

/**
 * 4. Update a DRAFT Trial Squad (add, remove, replace, set, or re-auto-select).
 * Strictly rejects any modification once LOCKED.
 */
export async function updateTrialSquadDraft(
  input: UpdateTrialSquadInput
): Promise<TrialSquadMutationResult> {
  const squadObjId = assertValidObjectId(input.squadId, "trial squad");
  const academyObjId = assertValidObjectId(input.academyId, "academy");
  const coachObjId = assertValidObjectId(input.coachId, "coach");

  const existing = await TrialSquad.findById(squadObjId);
  if (!existing) {
    throw new NotFoundError("Trial squad not found.");
  }

  if (existing.academyId.toString() !== academyObjId.toString()) {
    throw new TenantIsolationError(
      "Cross-tenant access violation: Trial squad belongs to another academy."
    );
  }

  if (existing.coachId.toString() !== coachObjId.toString()) {
    throw new ForbiddenError("Unauthorized: Coaches can only edit their own trial squads.");
  }

  if (
    input.coachSport &&
    existing.sport.trim().toLowerCase() !== input.coachSport.trim().toLowerCase()
  ) {
    throw new ForbiddenError(
      `Access denied: Coach sport (${input.coachSport}) does not match squad sport (${existing.sport}).`
    );
  }

  // Authoritative backend LOCKED guard
  if (existing.status === "LOCKED") {
    throw new ForbiddenError(
      "Trial squad is LOCKED and immutable. Additions, removals, and replacements are forbidden."
    );
  }

  if (
    input.expectedVersion !== undefined &&
    existing.version !== input.expectedVersion
  ) {
    throw new ConflictError(
      "Trial squad has been modified by another request. Please refresh and try again."
    );
  }

  const currentIds = existing.selectedPlayers.map((p) => p.playerId.toString());
  const preservedAutoSelected =
    existing.autoSelectedPlayers && existing.autoSelectedPlayers.length > 0
      ? existing.autoSelectedPlayers
      : existing.isManuallyModified
      ? []
      : existing.selectedPlayers;
  let nextSnapshots: ITrialSquadPlayerSubdoc[] = [];
  let nextAutoSelected = preservedAutoSelected;
  let isManuallyModified = Boolean(existing.isManuallyModified);

  if (input.action === "AUTO_SELECT") {
    const autoResult = await autoSelectRankedSnapshots({
      academyId: input.academyId,
      sport: existing.sport,
      trialDate: existing.trialDate,
      excludeSquadId: existing._id as mongoose.Types.ObjectId,
    });
    nextSnapshots = autoResult.snapshots;
    nextAutoSelected = autoResult.snapshots;
    isManuallyModified = false;
  } else {
    let targetPlayerIds: string[];

    switch (input.action) {
      case "SET": {
        targetPlayerIds = input.playerIds !== undefined ? input.playerIds : currentIds;
        break;
      }
      case "ADD": {
        const addId = input.playerId!;
        assertValidObjectId(addId, "player");
        if (currentIds.includes(addId)) {
          throw new ConflictError("Player is already selected in this trial squad.");
        }
        if (currentIds.length >= REQUIRED_SQUAD_SIZE) {
          throw new ValidationError(
            `Cannot add player: Trial squad already has the maximum of ${REQUIRED_SQUAD_SIZE} players.`
          );
        }
        targetPlayerIds = [...currentIds, addId];
        break;
      }
      case "REMOVE": {
        const removeId = input.playerId!;
        assertValidObjectId(removeId, "player");
        if (!currentIds.includes(removeId)) {
          throw new NotFoundError("Player is not currently in this trial squad.");
        }
        targetPlayerIds = currentIds.filter((id) => id !== removeId);
        break;
      }
      case "REPLACE": {
        const oldId = input.replacePlayerId!;
        const newId = input.playerId!;
        assertValidObjectId(oldId, "replacePlayerId");
        assertValidObjectId(newId, "playerId");
        const oldIdx = currentIds.indexOf(oldId);
        if (oldIdx === -1) {
          throw new NotFoundError("Player to replace is not in this trial squad.");
        }
        if (oldId === newId) {
          throw new ValidationError("Replacement player must differ from existing player.");
        }
        if (currentIds.includes(newId)) {
          throw new ConflictError("Replacement player is already in this trial squad.");
        }
        targetPlayerIds = [...currentIds];
        targetPlayerIds[oldIdx] = newId;
        break;
      }
      default:
        throw new ValidationError("Unsupported update action.");
    }

    const autoIdSet = new Set(preservedAutoSelected.map((p) => p.playerId.toString()));
    nextSnapshots = await evaluateAndPreparePlayerSnapshots({
      academyId: input.academyId,
      sport: existing.sport,
      trialDate: existing.trialDate,
      playerIds: targetPlayerIds,
      selectedManually: true,
      autoSelectedIdSet: autoIdSet,
      excludeSquadId: existing._id as mongoose.Types.ObjectId,
    });
    isManuallyModified = !areSameSelectionSets(nextSnapshots, preservedAutoSelected);
  }

  const actualCount = nextSnapshots.length;
  const { isShort, shortageReason } = buildShortSquadSummary(
    actualCount,
    existing.sport,
    existing.trialDate.toISOString(),
    REQUIRED_SQUAD_SIZE
  );

  const updateFields: Record<string, unknown> = {
    autoSelectedPlayers: nextAutoSelected,
    selectedPlayers: nextSnapshots,
    isManuallyModified,
    actualCount,
    isShort,
    shortageReason,
  };

  if (input.title !== undefined) {
    updateFields.title = input.title.trim() || existing.title;
  }

  try {
    // Conditional atomic update prevents modifying a concurrently LOCKED or stale squad
    const updated = await TrialSquad.findOneAndUpdate(
      {
        _id: squadObjId,
        academyId: academyObjId,
        coachId: coachObjId,
        status: "DRAFT",
        version: existing.version,
      },
      {
        $set: updateFields,
        $inc: { version: 1 },
      },
      { new: true }
    );

    if (!updated) {
      const latest = await TrialSquad.findById(squadObjId).select("status").lean();
      if (latest?.status === "LOCKED") {
        throw new ForbiddenError(
          "Trial squad was LOCKED concurrently and can no longer be modified."
        );
      }
      throw new ConflictError(
        "Trial squad was updated concurrently by another request. Please refresh and retry."
      );
    }

    await recordAuditSafe({
      academyId: input.academyId,
      actorId: input.actorUserId,
      action: "TRIAL_SQUAD_UPDATED",
      resourceId: updated._id.toString(),
      details: {
        action: input.action,
        actualCount,
        isShort,
        version: updated.version,
      },
    });

    const squad = mapSquadDocToDto(updated);
    return {
      squad,
      actualCount,
      requiredCount: REQUIRED_SQUAD_SIZE,
      isShort,
      message: formatSquadResponseMessage(
        "Draft trial squad updated",
        actualCount,
        REQUIRED_SQUAD_SIZE,
        isShort,
        shortageReason
      ),
    };
  } catch (err) {
    if (isDuplicateKeyError(err)) {
      const dateLabel = existing.trialDate.toISOString().split("T")[0];
      throw new ConflictError(
        `One or more selected players were simultaneously added to another trial squad on ${dateLabel}.`
      );
    }
    throw err;
  }
}

/**
 * 5. Lock a DRAFT Trial Squad permanently after re-verifying Ready status and snapshots.
 */
export async function lockTrialSquad(
  input: LockTrialSquadInput
): Promise<TrialSquadMutationResult> {
  const squadObjId = assertValidObjectId(input.squadId, "trial squad");
  const academyObjId = assertValidObjectId(input.academyId, "academy");
  const coachObjId = assertValidObjectId(input.coachId, "coach");
  const userObjId = assertValidObjectId(input.actorUserId, "user");

  const existing = await TrialSquad.findById(squadObjId);
  if (!existing) {
    throw new NotFoundError("Trial squad not found.");
  }

  if (existing.academyId.toString() !== academyObjId.toString()) {
    throw new TenantIsolationError(
      "Cross-tenant access violation: Trial squad belongs to another academy."
    );
  }

  if (existing.coachId.toString() !== coachObjId.toString()) {
    throw new ForbiddenError("Unauthorized: Coaches can only lock their own trial squads.");
  }

  if (
    input.coachSport &&
    existing.sport.trim().toLowerCase() !== input.coachSport.trim().toLowerCase()
  ) {
    throw new ForbiddenError(
      `Access denied: Coach sport (${input.coachSport}) does not match squad sport (${existing.sport}).`
    );
  }

  if (existing.status === "LOCKED") {
    throw new ConflictError("Trial squad is already LOCKED.");
  }

  const currentIds = existing.selectedPlayers.map((p) => p.playerId.toString());
  const manualFlags = new Map(
    existing.selectedPlayers.map((p) => [p.playerId.toString(), Boolean(p.selectedManually)])
  );

  // Re-verify Ready eligibility, active status, sport, and date uniqueness at lock time
  const verifiedSnapshots = await evaluateAndPreparePlayerSnapshots({
    academyId: input.academyId,
    sport: existing.sport,
    trialDate: existing.trialDate,
    playerIds: currentIds,
    selectedManually: false,
    excludeSquadId: existing._id as mongoose.Types.ObjectId,
  });

  const finalSnapshots = verifiedSnapshots.map((s) => ({
    ...s,
    selectedManually: manualFlags.get(s.playerId.toString()) ?? false,
  }));

  const actualCount = finalSnapshots.length;
  const { isShort, shortageReason } = buildShortSquadSummary(
    actualCount,
    existing.sport,
    existing.trialDate.toISOString(),
    REQUIRED_SQUAD_SIZE
  );

  try {
    const locked = await TrialSquad.findOneAndUpdate(
      {
        _id: squadObjId,
        academyId: academyObjId,
        coachId: coachObjId,
        status: "DRAFT",
        version: existing.version,
      },
      {
        $set: {
          status: "LOCKED",
          lockedAt: new Date(),
          lockedBy: userObjId,
          selectedPlayers: finalSnapshots,
          actualCount,
          isShort,
          shortageReason,
        },
        $inc: { version: 1 },
      },
      { new: true }
    );

    if (!locked) {
      const latest = await TrialSquad.findById(squadObjId).select("status").lean();
      if (latest?.status === "LOCKED") {
        throw new ConflictError("Trial squad was already locked by another request.");
      }
      throw new ConflictError(
        "Trial squad was modified concurrently before locking. Please refresh and try again."
      );
    }

    await recordAuditSafe({
      academyId: input.academyId,
      actorId: input.actorUserId,
      action: "TRIAL_SQUAD_LOCKED",
      resourceId: locked._id.toString(),
      details: { actualCount, isShort, lockedAt: locked.lockedAt },
    });

    const squad = mapSquadDocToDto(locked);
    return {
      squad,
      actualCount,
      requiredCount: REQUIRED_SQUAD_SIZE,
      isShort,
      message: formatSquadResponseMessage(
        "Trial squad locked",
        actualCount,
        REQUIRED_SQUAD_SIZE,
        isShort,
        shortageReason
      ),
    };
  } catch (err) {
    if (isDuplicateKeyError(err)) {
      throw new ConflictError("Conflict detected while locking squad player assignments.");
    }
    throw err;
  }
}

/**
 * 6. Retrieve the authenticated player's own IN/OUT result and average match score across all
 * enrolled sports (separately per sport, never mixing scores across sports).
 * Rejects any attempt to query another athlete's playerId.
 */
export async function getPlayerOwnTrialResults(params: {
  academyId: string;
  userId: string;
  sessionPlayerId?: string;
  requestedPlayerId?: string | null;
  trialDate?: string;
}): Promise<{
  player: {
    id: string;
    playerCode: string;
    name: string;
    sport: string;
    eligibilityStatus: "READY" | "NOT_READY";
    averageScore: number | null;
    hasRecordedScore: boolean;
  };
  sportProfiles: Array<{
    id: string;
    playerCode: string;
    sport: string;
    eligibilityStatus: "READY" | "NOT_READY";
    averageScore: number | null;
    hasRecordedScore: boolean;
  }>;
  results: IPlayerTrialResult[];
}> {
  const academyObjId = assertValidObjectId(params.academyId, "academy");
  const userObjId = assertValidObjectId(params.userId, "user");

  // Resolve primary anchor player record for this authenticated user
  let anchorPlayer = null;
  if (params.sessionPlayerId && mongoose.Types.ObjectId.isValid(params.sessionPlayerId)) {
    anchorPlayer = await Player.findOne({
      _id: new mongoose.Types.ObjectId(params.sessionPlayerId),
      academyId: academyObjId,
    }).lean();
  }
  if (!anchorPlayer) {
    anchorPlayer = await Player.findOne({
      userId: userObjId,
      academyId: academyObjId,
    }).lean();
  }

  if (!anchorPlayer) {
    throw new NotFoundError("Player profile not found in this academy.");
  }

  // Fetch ALL sport profiles belonging to the same athlete (via userId or athleteGroupId)
  const profileConditions: Record<string, unknown>[] = [
    { _id: anchorPlayer._id },
    { userId: userObjId },
  ];
  if (anchorPlayer.athleteGroupId) {
    profileConditions.push({ athleteGroupId: anchorPlayer.athleteGroupId });
  }

  const allProfilesRaw = await Player.find({
    academyId: academyObjId,
    $or: profileConditions,
  }).lean();

  const seenProfileIds = new Set<string>([anchorPlayer._id.toString()]);
  const myProfiles = [anchorPlayer];
  for (const p of allProfilesRaw) {
    const id = p._id.toString();
    if (!seenProfileIds.has(id)) {
      seenProfileIds.add(id);
      myProfiles.push(p);
    }
  }

  // Strictly block ID tampering across other athletes
  if (params.requestedPlayerId && !seenProfileIds.has(params.requestedPlayerId)) {
    throw new ForbiddenError(
      "Unauthorized: Players can only view their own trial squad result."
    );
  }

  const activeProfiles = params.requestedPlayerId
    ? myProfiles.filter((p) => p._id.toString() === params.requestedPlayerId)
    : myProfiles;

  // Evaluate eligibility and sport-specific average separately for each enrolled sport
  const sportMetrics = await Promise.all(
    activeProfiles.map(async (prof) => {
      const pId = prof._id.toString();
      const [eligibility, averagesMap] = await Promise.all([
        calculatePlayerEligibilityFromDb(params.academyId, pId),
        computePlayersSportAverages(params.academyId, prof.sport, [pId]),
      ]);
      const avg = averagesMap.get(pId)!;
      return {
        profile: prof,
        pId,
        eligibility,
        avg,
      };
    })
  );

  const metricsBySport = new Map<string, (typeof sportMetrics)[number]>();
  const metricsByPlayerId = new Map<string, (typeof sportMetrics)[number]>();
  for (const m of sportMetrics) {
    metricsBySport.set(m.profile.sport.trim().toLowerCase(), m);
    metricsByPlayerId.set(m.pId, m);
  }

  const sportRegexes = activeProfiles.map((p) => buildSportRegex(p.sport));
  const squadQuery: Record<string, unknown> = {
    academyId: academyObjId,
    sport: sportRegexes.length === 1 ? sportRegexes[0] : { $in: sportRegexes },
  };

  if (params.trialDate) {
    squadQuery.trialDate = normalizeTrialDate(params.trialDate);
  }

  const squads = await TrialSquad.find(squadQuery)
    .sort({ trialDate: -1, createdAt: -1 })
    .lean();

  const results: IPlayerTrialResult[] = squads.map((sq) => {
    const matchingMetric = metricsBySport.get(sq.sport.trim().toLowerCase()) || sportMetrics[0];
    const entry = (sq.selectedPlayers || []).find((sp: ITrialSquadPlayerSubdoc) =>
      metricsByPlayerId.has(sp.playerId.toString())
    );
    const isIn = Boolean(entry);
    const avgScore = isIn
      ? typeof entry!.averageScore === "number" && Number.isFinite(entry!.averageScore)
        ? entry!.averageScore
        : null
      : matchingMetric.avg.averageScore;
    const hasScore = isIn
      ? Boolean(entry!.hasRecordedScore)
      : matchingMetric.avg.hasRecordedScore;

    return {
      squadId: sq._id.toString(),
      title: sq.title || "",
      sport: sq.sport,
      trialDate: new Date(sq.trialDate).toISOString(),
      squadStatus: sq.status as TrialSquadStatus,
      result: isIn ? "IN" : "OUT",
      playerAverageScore: avgScore,
      hasRecordedScore: hasScore,
      eligibilityStatus: matchingMetric.eligibility.status,
      lockedAt: sq.lockedAt ? new Date(sq.lockedAt).toISOString() : null,
    };
  });

  const primaryMetric =
    metricsByPlayerId.get(anchorPlayer._id.toString()) || sportMetrics[0];

  return {
    player: {
      id: primaryMetric.pId,
      playerCode: primaryMetric.profile.playerCode,
      name: primaryMetric.profile.name,
      sport: primaryMetric.profile.sport,
      eligibilityStatus: primaryMetric.eligibility.status,
      averageScore: primaryMetric.avg.averageScore,
      hasRecordedScore: primaryMetric.avg.hasRecordedScore,
    },
    sportProfiles: sportMetrics.map((m) => ({
      id: m.pId,
      playerCode: m.profile.playerCode,
      sport: m.profile.sport,
      eligibilityStatus: m.eligibility.status,
      averageScore: m.avg.averageScore,
      hasRecordedScore: m.avg.hasRecordedScore,
    })),
    results,
  };
}

/**
 * 7. Retrieve scout-visible squad information (assigned coach + assigned sport + READY players only).
 */
export async function getScoutVisibleSquads(params: {
  academyId: string;
  role: string;
  userId: string;
  requestedSport?: string;
  trialDate?: string;
  status?: TrialSquadStatus;
  coachId?: string;
  scoutSport?: string | null;
}): Promise<{
  sport?: string;
  assignedCoachId?: string;
  squads: ITrialSquad[];
}> {
  const academyObjId = assertValidObjectId(params.academyId, "academy");

  let targetCoachId = params.coachId;
  let effectiveSport = params.requestedSport;

  if (params.role === "SCOUT") {
    const scoutRecord = await Scout.findOne({
      userId: assertValidObjectId(params.userId, "user"),
      academyId: academyObjId,
    })
      .populate("assignedCoachId", "sport")
      .lean();

    if (!scoutRecord || !scoutRecord.assignedCoachId) {
      return {
        sport: params.scoutSport || undefined,
        assignedCoachId: undefined,
        squads: [],
      };
    }

    targetCoachId =
      (scoutRecord.assignedCoachId as any)._id?.toString() ||
      scoutRecord.assignedCoachId.toString();

    const assignedSport =
      params.scoutSport || scoutRecord.sport || (scoutRecord.assignedCoachId as any).sport;

    if (
      params.requestedSport &&
      params.requestedSport !== "ALL" &&
      assignedSport &&
      params.requestedSport.trim().toLowerCase() !== assignedSport.trim().toLowerCase()
    ) {
      throw new ForbiddenError(
        `Access denied: You are assigned to ${assignedSport} and cannot view ${params.requestedSport} trial squads.`
      );
    }

    effectiveSport = assignedSport || params.requestedSport;
  }

  const rawSquads = await listTrialSquads({
    academyId: params.academyId,
    coachId: targetCoachId,
    sport: effectiveSport,
    trialDate: params.trialDate,
    status: params.status,
  });

  // Strict Scout Gate: re-verify READY status on every member so NOT_READY players are never shown
  const eligibilityCache = new Map<string, Promise<IEligibilityCalculation>>();
  const sanitized = await Promise.all(
    rawSquads.map((sq) => sanitizeSquadForScout(sq, eligibilityCache))
  );

  return {
    sport: effectiveSport,
    assignedCoachId: targetCoachId,
    squads: sanitized,
  };
}

export interface RankedReadyCandidateDto extends TrialSquadCandidate {
  rank: number;
  assignedElsewhereOnDate: boolean;
  assignedSportOnDate?: string;
}

/**
 * Retrieves all eligible Trial Ready candidates for (academyId, sport) with authoritative
 * Ready status, deterministic ranking, single-sport match score average, and per-date availability.
 */
export async function getTrialSquadCandidates(params: {
  academyId: string;
  sport: string;
  trialDate?: string;
  excludeSquadId?: string;
}): Promise<{
  sport: string;
  trialDate?: string;
  candidates: RankedReadyCandidateDto[];
  notReadyCount: number;
  totalActiveSportPlayers: number;
}> {
  const academyObjId = assertValidObjectId(params.academyId, "academy");
  const normalizedDate = params.trialDate ? normalizeTrialDate(params.trialDate) : undefined;
  const excludeObjId = params.excludeSquadId
    ? assertValidObjectId(params.excludeSquadId, "excludeSquadId")
    : undefined;

  const activePlayers = await Player.find({
    academyId: academyObjId,
    sport: buildSportRegex(params.sport),
    status: "ACTIVE",
  }).lean();

  const assignedAthletes = normalizedDate
    ? await getAssignedAthletesForDate(params.academyId, normalizedDate, excludeObjId)
    : {
        byPlayerId: new Map<string, { squadId: string; sport: string }>(),
        byAthleteKey: new Map<string, { squadId: string; sport: string; playerId: string }>(),
      };

  const eligibilities = await Promise.all(
    activePlayers.map((p) =>
      calculatePlayerEligibilityFromDb(params.academyId, p._id.toString())
    )
  );
  const eligMap = new Map(eligibilities.map((e) => [e.playerId, e]));

  const readyPlayers = activePlayers.filter(
    (p) => eligMap.get(p._id.toString())?.status === "READY"
  );
  const notReadyCount = activePlayers.length - readyPlayers.length;

  const readyIds = readyPlayers.map((p) => p._id.toString());
  const averagesMap = await computePlayersSportAverages(params.academyId, params.sport, readyIds);
  const athleteKeyMap = new Map(
    readyPlayers.map((p) => [p._id.toString(), resolveAthleteKey(p as any)])
  );

  const rawCandidates: TrialSquadCandidate[] = readyPlayers.map((p) => {
    const pId = p._id.toString();
    const elig = eligMap.get(pId)!;
    const avg = averagesMap.get(pId)!;

    return {
      playerId: pId,
      playerCode: p.playerCode,
      playerName: p.name,
      position: p.position,
      sport: p.sport,
      eligibilityStatus: elig.status,
      attendancePercentage: elig.attendancePercentage,
      matchesPlayed: elig.matchesPlayed,
      averageScore: avg.averageScore,
      hasRecordedScore: avg.hasRecordedScore,
    };
  });

  const sorted = rawCandidates.sort(compareTrialCandidates);

  const candidates: RankedReadyCandidateDto[] = sorted.map((c, idx) => {
    const key = athleteKeyMap.get(c.playerId) || c.playerId;
    const booking =
      assignedAthletes.byPlayerId.get(c.playerId) || assignedAthletes.byAthleteKey.get(key);
    return {
      ...c,
      rank: idx + 1,
      assignedElsewhereOnDate: Boolean(booking),
      assignedSportOnDate: booking?.sport,
    };
  });

  return {
    sport: params.sport.trim(),
    trialDate: normalizedDate ? normalizedDate.toISOString() : undefined,
    candidates,
    notReadyCount,
    totalActiveSportPlayers: activePlayers.length,
  };
}

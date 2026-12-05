import { describe, it, expect, vi, beforeEach } from "vitest";
import mongoose from "mongoose";
import { AuthSessionPayload } from "@/types";

// ---------------------------------------------------------------------------
// Stateful In-Memory Mock Store simulating MongoDB + Partial Unique Index
// ---------------------------------------------------------------------------
const store = vi.hoisted(() => ({
  academies: [] as any[],
  coaches: [] as any[],
  scouts: [] as any[],
  players: [] as any[],
  matches: [] as any[],
  matchParticipants: [] as any[],
  trialSquads: [] as any[],
  auditLogs: [] as any[],
  eligibilityMap: new Map<string, any>(),
  nextFindOneAndUpdateError: null as any,
  nextCreateError: null as any,
}));

function makeId(hex?: string) {
  return hex ? new mongoose.Types.ObjectId(hex) : new mongoose.Types.ObjectId();
}

function matchesFilter(doc: any, query: Record<string, any>): boolean {
  if (!query || Object.keys(query).length === 0) return true;
  for (const [key, cond] of Object.entries(query)) {
    if (key === "$or" && Array.isArray(cond)) {
      if (!cond.some((sub) => matchesFilter(doc, sub))) return false;
      continue;
    }
    if (key === "selectedPlayers.playerId") {
      const ids = (doc.selectedPlayers || []).map((sp: any) => sp.playerId.toString());
      if (cond && typeof cond === "object" && "$in" in cond) {
        const targets = cond.$in.map((x: any) => x.toString());
        if (!ids.some((id: string) => targets.includes(id))) return false;
      } else if (!ids.includes(cond?.toString?.())) {
        return false;
      }
      continue;
    }

    const docVal = doc[key];
    if (cond instanceof RegExp) {
      if (typeof docVal !== "string" || !cond.test(docVal)) return false;
    } else if (cond instanceof Date) {
      if (!docVal || new Date(docVal).getTime() !== cond.getTime()) return false;
    } else if (cond && typeof cond === "object" && !Array.isArray(cond)) {
      if ("$in" in cond) {
        const matched = cond.$in.some((x: any) =>
          x instanceof RegExp
            ? typeof docVal === "string" && x.test(docVal)
            : (docVal?.toString?.() ?? docVal) === (x?.toString?.() ?? x)
        );
        if (!matched) return false;
      } else if ("$ne" in cond) {
        if ((docVal?.toString?.() ?? docVal) === (cond.$ne?.toString?.() ?? cond.$ne)) {
          return false;
        }
      } else {
        if (docVal?.toString?.() !== cond.toString?.()) return false;
      }
    } else {
      const a = docVal instanceof mongoose.Types.ObjectId ? docVal.toString() : docVal;
      const b = cond instanceof mongoose.Types.ObjectId ? cond.toString() : cond;
      if (a !== b) return false;
    }
  }
  return true;
}

function enforceUniqueTrialDatePlayerIndex(
  trialDate: Date,
  selectedPlayers: any[],
  excludeId?: string
) {
  if (!selectedPlayers || selectedPlayers.length === 0) {
    // Partial index excludes empty squads
    return;
  }
  const dateMs = new Date(trialDate).getTime();
  const candidateIds = new Set(selectedPlayers.map((sp) => sp.playerId.toString()));
  const candidateKeys = new Set(
    selectedPlayers.map((sp) => sp.athleteKey).filter(Boolean)
  );
  for (const sq of store.trialSquads) {
    if (excludeId && sq._id.toString() === excludeId) continue;
    if (new Date(sq.trialDate).getTime() !== dateMs) continue;
    for (const sp of sq.selectedPlayers || []) {
      if (
        candidateIds.has(sp.playerId.toString()) ||
        (sp.athleteKey && candidateKeys.has(sp.athleteKey))
      ) {
        const dupErr: any = new Error(
          `E11000 duplicate key error collection: athlix.trialsquads index: trialDate_1_selectedPlayers.athleteKey_1`
        );
        dupErr.code = 11000;
        throw dupErr;
      }
    }
  }
}

function makeChainableList(getter: () => any[]) {
  return {
    select: () => makeChainableList(getter),
    sort: () => makeChainableList(getter),
    populate: () => makeChainableList(getter),
    lean: async () => getter(),
    then: (resolve: any, reject: any) => Promise.resolve(getter()).then(resolve, reject),
  };
}

function makeChainableOne(getter: () => any | null) {
  return {
    select: () => makeChainableOne(getter),
    populate: () => makeChainableOne(getter),
    lean: async () => getter(),
    then: (resolve: any, reject: any) => Promise.resolve(getter()).then(resolve, reject),
  };
}

vi.mock("@/lib/db/mongodb", () => ({
  connectToDatabase: vi.fn().mockResolvedValue(true),
}));

vi.mock("@/auth", () => ({
  auth: vi.fn().mockResolvedValue(null),
}));

let mockCookieSession: AuthSessionPayload | null = null;
vi.mock("@/lib/auth/jwt", () => ({
  AUTH_COOKIE_NAME: "athlix_session",
  verifySessionToken: vi.fn(async () => mockCookieSession),
  signSessionToken: vi.fn(async () => "mock-token"),
}));

vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => ({
    get: () => (mockCookieSession ? { value: "mock-cookie-token" } : undefined),
  })),
}));

vi.mock("@/modules/eligibility/eligibility-service", () => ({
  getScoutTalentDirectory: vi.fn(async () => []),
  calculatePlayerEligibilityFromDb: vi.fn(async (academyId: string, playerId: string) => {
    const entry = store.eligibilityMap.get(playerId);
    if (!entry) {
      throw new Error(`Mock eligibility missing for ${playerId}`);
    }
    return { ...entry, academyId };
  }),
}));

vi.mock("@/models", () => ({
  resolveAthleteKey: (player: any) =>
    player.athleteGroupId?.toString?.() ||
    (player.userId ? `user:${player.userId.toString()}` : player._id.toString()),
  Academy: {
    findById: (id: any) =>
      makeChainableOne(() => store.academies.find((a) => a._id.toString() === id.toString()) || null),
  },
  Coach: {
    findOne: (q: any) =>
      makeChainableOne(() => store.coaches.find((c) => matchesFilter(c, q)) || null),
  },
  Scout: {
    findOne: (q: any) =>
      makeChainableOne(() => {
        const s = store.scouts.find((sc) => matchesFilter(sc, q));
        if (!s) return null;
        const coach = store.coaches.find((c) => c._id.toString() === s.assignedCoachId.toString());
        return {
          ...s,
          assignedCoachId: coach ? { _id: coach._id, sport: coach.sport } : s.assignedCoachId,
        };
      }),
  },
  Player: {
    find: (q: any) => makeChainableList(() => store.players.filter((p) => matchesFilter(p, q))),
    findOne: (q: any) =>
      makeChainableOne(() => store.players.find((p) => matchesFilter(p, q)) || null),
  },
  Match: {
    find: (q: any) => makeChainableList(() => store.matches.filter((m) => matchesFilter(m, q))),
  },
  MatchParticipant: {
    find: (q: any) =>
      makeChainableList(() => store.matchParticipants.filter((mp) => matchesFilter(mp, q))),
  },
  AuditLog: {
    create: vi.fn(async (doc: any) => {
      store.auditLogs.push(doc);
      return doc;
    }),
  },
  User: {},
  TrialSquad: {
    find: (q: any) => makeChainableList(() => store.trialSquads.filter((sq) => matchesFilter(sq, q))),
    findById: (id: any) =>
      makeChainableOne(() => store.trialSquads.find((sq) => sq._id.toString() === id.toString()) || null),
    create: async (doc: any) => {
      if (store.nextCreateError) {
        const err = store.nextCreateError;
        store.nextCreateError = null;
        throw err;
      }
      enforceUniqueTrialDatePlayerIndex(doc.trialDate, doc.selectedPlayers);
      const now = new Date();
      const created = {
        _id: makeId(),
        ...doc,
        createdAt: now,
        updatedAt: now,
      };
      store.trialSquads.push(created);
      return created;
    },
    findOneAndUpdate: async (filter: any, update: any) => {
      if (store.nextFindOneAndUpdateError) {
        const err = store.nextFindOneAndUpdateError;
        store.nextFindOneAndUpdateError = null;
        throw err;
      }
      const idx = store.trialSquads.findIndex((sq) => matchesFilter(sq, filter));
      if (idx === -1) return null;

      const current = store.trialSquads[idx];
      const nextSelected = update.$set?.selectedPlayers ?? current.selectedPlayers;
      enforceUniqueTrialDatePlayerIndex(
        current.trialDate,
        nextSelected,
        current._id.toString()
      );

      const updated = {
        ...current,
        ...(update.$set || {}),
        version: current.version + (update.$inc?.version || 0),
        updatedAt: new Date(),
      };
      store.trialSquads[idx] = updated;
      return updated;
    },
  },
}));

import {
  createTrialSquad,
  updateTrialSquadDraft,
  lockTrialSquad,
  getPlayerOwnTrialResults,
  getScoutVisibleSquads,
} from "@/modules/trial-squad/trial-squad-service";
import { GET as listSquadsGet, POST as createSquadPost } from "@/app/api/trial-squad/route";
import {
  GET as getSquadByIdGet,
  PATCH as patchSquad,
} from "@/app/api/trial-squad/[id]/route";
import { POST as lockSquadPost } from "@/app/api/trial-squad/[id]/lock/route";
import { GET as myResultGet } from "@/app/api/trial-squad/my-result/route";
import { GET as scoutSquadsGet } from "@/app/api/trial-squad/scout/route";
import { GET as candidatesGet } from "@/app/api/trial-squad/candidates/route";
import { GET as listPlayersGet } from "@/app/api/players/route";

describe("Trial Squad Backend & RBAC Integration Suite", () => {
  let academy1Id: mongoose.Types.ObjectId;
  let academy2Id: mongoose.Types.ObjectId;
  let coachCricketId: mongoose.Types.ObjectId;
  let coachFootballId: mongoose.Types.ObjectId;
  let coachOtherAcademyId: mongoose.Types.ObjectId;
  let coachCricketUserId: mongoose.Types.ObjectId;
  let coachFootballUserId: mongoose.Types.ObjectId;
  let scoutUserId: mongoose.Types.ObjectId;

  const pIds: Record<string, mongoose.Types.ObjectId> = {};
  const uIds: Record<string, mongoose.Types.ObjectId> = {};

  const addPlayerWithMatches = (opts: {
    key: string;
    academyId: mongoose.Types.ObjectId;
    coachId: mongoose.Types.ObjectId;
    code: string;
    name: string;
    sport: string;
    status?: "ACTIVE" | "INJURED";
    ready: boolean;
    attendancePct: number;
    matchesPlayed: number;
    sportScores: Array<number | null | undefined>;
    otherSportScores?: number[];
  }) => {
    const pid = makeId();
    const uid = makeId();
    pIds[opts.key] = pid;
    uIds[opts.key] = uid;

    store.players.push({
      _id: pid,
      academyId: opts.academyId,
      coachId: opts.coachId,
      userId: uid,
      playerCode: opts.code,
      name: opts.name,
      sport: opts.sport,
      position: "All-Rounder",
      status: opts.status || "ACTIVE",
      enrollmentDate: new Date("2026-01-01T00:00:00.000Z"),
    });

    store.eligibilityMap.set(pid.toString(), {
      playerId: pid.toString(),
      playerName: opts.name,
      sport: opts.sport,
      position: "All-Rounder",
      enrollmentDate: "2026-01-01T00:00:00.000Z",
      totalClosedSessions: 10,
      presentSessions: Math.round(opts.attendancePct / 10),
      absentSessions: 10 - Math.round(opts.attendancePct / 10),
      attendancePercentage: opts.attendancePct,
      matchesPlayed: opts.matchesPlayed,
      totalScore: 0,
      averageScore: 0,
      status: opts.ready ? "READY" : "NOT_READY",
      reasons: [opts.ready ? "Trial Ready" : "Ineligible"],
      isAttendanceMet: opts.attendancePct >= 75,
      isMatchesMet: opts.matchesPlayed >= 2,
    });

    opts.sportScores.forEach((score, i) => {
      const mId = makeId();
      store.matches.push({
        _id: mId,
        academyId: opts.academyId,
        coachId: opts.coachId,
        sport: opts.sport,
        date: new Date(`2026-11-0${i + 1}T00:00:00.000Z`),
      });
      store.matchParticipants.push({
        _id: makeId(),
        academyId: opts.academyId,
        matchId: mId,
        playerId: pid,
        score,
      });
    });

    (opts.otherSportScores || []).forEach((score) => {
      const otherSport = opts.sport === "Cricket" ? "Football" : "Cricket";
      const mId = makeId();
      store.matches.push({
        _id: mId,
        academyId: opts.academyId,
        coachId: opts.coachId,
        sport: otherSport,
        date: new Date("2026-11-20T00:00:00.000Z"),
      });
      store.matchParticipants.push({
        _id: mId,
        academyId: opts.academyId,
        matchId: mId,
        playerId: pid,
        score,
      });
    });
  };

  beforeEach(() => {
    vi.clearAllMocks();
    store.academies = [];
    store.coaches = [];
    store.scouts = [];
    store.players = [];
    store.matches = [];
    store.matchParticipants = [];
    store.trialSquads = [];
    store.auditLogs = [];
    store.eligibilityMap.clear();
    store.nextFindOneAndUpdateError = null;
    store.nextCreateError = null;
    mockCookieSession = null;

    academy1Id = makeId();
    academy2Id = makeId();
    coachCricketId = makeId();
    coachFootballId = makeId();
    coachOtherAcademyId = makeId();
    coachCricketUserId = makeId();
    coachFootballUserId = makeId();
    scoutUserId = makeId();

    store.academies.push(
      { _id: academy1Id, name: "Apex Academy", status: "ACTIVE" },
      { _id: academy2Id, name: "Rival Academy", status: "ACTIVE" }
    );

    store.coaches.push(
      {
        _id: coachCricketId,
        academyId: academy1Id,
        userId: coachCricketUserId,
        sport: "Cricket",
        status: "ACTIVE",
      },
      {
        _id: coachFootballId,
        academyId: academy1Id,
        userId: coachFootballUserId,
        sport: "Football",
        status: "ACTIVE",
      },
      {
        _id: coachOtherAcademyId,
        academyId: academy2Id,
        userId: makeId(),
        sport: "Cricket",
        status: "ACTIVE",
      }
    );

    store.scouts.push({
      _id: makeId(),
      academyId: academy1Id,
      userId: scoutUserId,
      assignedCoachId: coachCricketId,
      sport: "Cricket",
      status: "ACTIVE",
    });

    // 7 Cricket players in Academy 1:
    // 6 READY players + 1 NOT_READY player with huge score (must be excluded)
    addPlayerWithMatches({
      key: "c1",
      academyId: academy1Id,
      coachId: coachCricketId,
      code: "PLCR001",
      name: "Rahul",
      sport: "Cricket",
      ready: true,
      attendancePct: 90,
      matchesPlayed: 3,
      sportScores: [50, 70], // avg 60
      otherSportScores: [999], // must be ignored in Cricket average!
    });
    addPlayerWithMatches({
      key: "c2",
      academyId: academy1Id,
      coachId: coachCricketId,
      code: "PLCR002",
      name: "Arjun",
      sport: "Cricket",
      ready: true,
      attendancePct: 80,
      matchesPlayed: 2,
      sportScores: [80, 100], // avg 90 (Rank 1)
    });
    addPlayerWithMatches({
      key: "c3",
      academyId: academy1Id,
      coachId: coachCricketId,
      code: "PLCR003",
      name: "Kabir",
      sport: "Cricket",
      ready: true,
      attendancePct: 85,
      matchesPlayed: 3,
      sportScores: [40, null, 60], // missing score ignored -> avg 50
    });
    addPlayerWithMatches({
      key: "c4",
      academyId: academy1Id,
      coachId: coachCricketId,
      code: "PLCR004",
      name: "Dev",
      sport: "Cricket",
      ready: true,
      attendancePct: 80,
      matchesPlayed: 2,
      sportScores: [0, 0], // genuine 0 avg (ahead of missing-score player)
    });
    addPlayerWithMatches({
      key: "c5",
      academyId: academy1Id,
      coachId: coachCricketId,
      code: "PLCR005",
      name: "Vikram",
      sport: "Cricket",
      ready: true,
      attendancePct: 95,
      matchesPlayed: 4,
      sportScores: [20, 30], // avg 25
    });
    addPlayerWithMatches({
      key: "c6",
      academyId: academy1Id,
      coachId: coachCricketId,
      code: "PLCR006",
      name: "NoScore Ready",
      sport: "Cricket",
      ready: true,
      attendancePct: 100,
      matchesPlayed: 2,
      sportScores: [null, undefined], // no recorded scores -> ranked 6th (after Dev's 0)
    });
    addPlayerWithMatches({
      key: "c_not_ready",
      academyId: academy1Id,
      coachId: coachCricketId,
      code: "PLCR007",
      name: "Not Ready High Scorer",
      sport: "Cricket",
      ready: false,
      attendancePct: 70,
      matchesPlayed: 5,
      sportScores: [150, 150], // avg 150, must NEVER be selected
    });

    // Football players (only 2 Ready -> creates a SHORT squad)
    addPlayerWithMatches({
      key: "f1",
      academyId: academy1Id,
      coachId: coachFootballId,
      code: "PLFO001",
      name: "Leo",
      sport: "Football",
      ready: true,
      attendancePct: 88,
      matchesPlayed: 3,
      sportScores: [2, 4],
    });
    addPlayerWithMatches({
      key: "f2",
      academyId: academy1Id,
      coachId: coachFootballId,
      code: "PLFO002",
      name: "Mateo",
      sport: "Football",
      ready: true,
      attendancePct: 80,
      matchesPlayed: 2,
      sportScores: [1, 1],
    });
  });

  it("auto-selects top 5 Ready players by single-sport average, ignores other sports & Not Ready, places missing scores after zero", async () => {
    const res = await createTrialSquad({
      academyId: academy1Id.toString(),
      coachId: coachCricketId.toString(),
      actorUserId: coachCricketUserId.toString(),
      sport: "Cricket",
      trialDate: "2026-12-05",
    });

    expect(res.actualCount).toBe(5);
    expect(res.requiredCount).toBe(5);
    expect(res.isShort).toBe(false);
    expect(res.squad.status).toBe("DRAFT");

    const selected = res.squad.selectedPlayers;
    // Order: Arjun (90) -> Rahul (60, NOT 999) -> Kabir (50) -> Vikram (25) -> Dev (0)
    expect(selected.map((s) => s.playerName)).toEqual([
      "Arjun",
      "Rahul",
      "Kabir",
      "Vikram",
      "Dev",
    ]);
    expect(selected.find((s) => s.playerName === "Rahul")?.averageScore).toBe(60);
    expect(selected.find((s) => s.playerName === "Kabir")?.averageScore).toBe(50);
    expect(selected.find((s) => s.playerName === "Dev")?.averageScore).toBe(0);
    expect(selected.some((s) => s.playerName === "Not Ready High Scorer")).toBe(false);
    expect(selected.some((s) => s.playerName === "NoScore Ready")).toBe(false);
  });

  it("handles short squads (< 5 Ready) and empty squads safely without adding Not Ready players", async () => {
    const shortRes = await createTrialSquad({
      academyId: academy1Id.toString(),
      coachId: coachFootballId.toString(),
      actorUserId: coachFootballUserId.toString(),
      sport: "Football",
      trialDate: "2026-12-05",
    });

    expect(shortRes.actualCount).toBe(2);
    expect(shortRes.requiredCount).toBe(5);
    expect(shortRes.isShort).toBe(true);
    expect(shortRes.squad.selectedPlayers.map((s) => s.playerName)).toEqual(["Leo", "Mateo"]);

    // Empty squad for Basketball (0 Ready players)
    const basketCoachId = makeId();
    store.coaches.push({
      _id: basketCoachId,
      academyId: academy1Id,
      userId: makeId(),
      sport: "Basketball",
      status: "ACTIVE",
    });

    const emptyRes = await createTrialSquad({
      academyId: academy1Id.toString(),
      coachId: basketCoachId.toString(),
      actorUserId: makeId().toString(),
      sport: "Basketball",
      trialDate: "2026-12-05",
    });

    expect(emptyRes.actualCount).toBe(0);
    expect(emptyRes.isShort).toBe(true);
    expect(emptyRes.squad.selectedPlayers).toEqual([]);
    expect(emptyRes.message).toMatch(/No eligible Trial Ready players/i);
  });

  it("enforces ONE squad per player per date regardless of sport & handles race conditions", async () => {
    // 1. Rahul selected in Cricket on Dec 5
    await createTrialSquad({
      academyId: academy1Id.toString(),
      coachId: coachCricketId.toString(),
      actorUserId: coachCricketUserId.toString(),
      sport: "Cricket",
      trialDate: "2026-12-05",
      playerIds: [pIds.c1.toString()],
    });

    // 2. Trying to select Rahul again on Dec 5 in another squad MUST be rejected (even if Football sport)
    store.players.find((p) => p._id.equals(pIds.c1)).sport = "Football";
    await expect(
      createTrialSquad({
        academyId: academy1Id.toString(),
        coachId: coachFootballId.toString(),
        actorUserId: coachFootballUserId.toString(),
        sport: "Football",
        trialDate: "2026-12-05",
        playerIds: [pIds.c1.toString()],
      })
    ).rejects.toThrow(/already participating in Cricket on 2026-12-05/i);

    // 3. Selecting Rahul on Dec 6 IS allowed
    const nextDay = await createTrialSquad({
      academyId: academy1Id.toString(),
      coachId: coachFootballId.toString(),
      actorUserId: coachFootballUserId.toString(),
      sport: "Football",
      trialDate: "2026-12-06",
      playerIds: [pIds.c1.toString()],
    });
    expect(nextDay.actualCount).toBe(1);

    // 4. Simulated Mongo E11000 race condition during auto-select retries and succeeds cleanly
    const dupErr: any = new Error("E11000 duplicate key");
    dupErr.code = 11000;
    store.nextCreateError = dupErr;

    store.players.find((p) => p._id.equals(pIds.c1)).sport = "Cricket";
    const retried = await createTrialSquad({
      academyId: academy1Id.toString(),
      coachId: coachCricketId.toString(),
      actorUserId: coachCricketUserId.toString(),
      sport: "Cricket",
      trialDate: "2026-12-08",
    });
    expect(retried.actualCount).toBe(5);
  });

  it("supports DRAFT edits (replace/remove/add) and strictly enforces backend LOCKED immutability", async () => {
    const created = await createTrialSquad({
      academyId: academy1Id.toString(),
      coachId: coachCricketId.toString(),
      actorUserId: coachCricketUserId.toString(),
      sport: "Cricket",
      trialDate: "2026-12-05",
    });
    const squadId = created.squad.id;

    // Reject adding NOT_READY player in DRAFT
    await expect(
      updateTrialSquadDraft({
        squadId,
        academyId: academy1Id.toString(),
        coachId: coachCricketId.toString(),
        actorUserId: coachCricketUserId.toString(),
        coachSport: "Cricket",
        action: "REPLACE",
        replacePlayerId: pIds.c4.toString(), // Dev
        playerId: pIds.c_not_ready.toString(),
      })
    ).rejects.toThrow(/NOT_READY/i);

    // Reject wrong-sport player in DRAFT
    await expect(
      updateTrialSquadDraft({
        squadId,
        academyId: academy1Id.toString(),
        coachId: coachCricketId.toString(),
        actorUserId: coachCricketUserId.toString(),
        coachSport: "Cricket",
        action: "REPLACE",
        replacePlayerId: pIds.c4.toString(),
        playerId: pIds.f1.toString(),
      })
    ).rejects.toThrow(/Sport mismatch/i);

    // Valid REPLACE in DRAFT: replace Dev (c4) with NoScore Ready (c6)
    const replaced = await updateTrialSquadDraft({
      squadId,
      academyId: academy1Id.toString(),
      coachId: coachCricketId.toString(),
      actorUserId: coachCricketUserId.toString(),
      coachSport: "Cricket",
      action: "REPLACE",
      replacePlayerId: pIds.c4.toString(),
      playerId: pIds.c6.toString(),
    });
    expect(replaced.squad.selectedPlayers.some((p) => p.playerId === pIds.c6.toString())).toBe(true);
    expect(replaced.squad.selectedPlayers.find((p) => p.playerId === pIds.c6.toString())?.averageScore).toBeNull();

    // Lock the squad
    const locked = await lockTrialSquad({
      squadId,
      academyId: academy1Id.toString(),
      coachId: coachCricketId.toString(),
      actorUserId: coachCricketUserId.toString(),
      coachSport: "Cricket",
    });
    expect(locked.squad.status).toBe("LOCKED");
    expect(locked.squad.lockedAt).toBeTruthy();

    // Attempt any modification AFTER lock via service & API route -> MUST FAIL (403 Forbidden)
    await expect(
      updateTrialSquadDraft({
        squadId,
        academyId: academy1Id.toString(),
        coachId: coachCricketId.toString(),
        actorUserId: coachCricketUserId.toString(),
        coachSport: "Cricket",
        action: "REMOVE",
        playerId: pIds.c6.toString(),
      })
    ).rejects.toThrow(/LOCKED and immutable/i);

    mockCookieSession = {
      userId: coachCricketUserId.toString(),
      email: "coach.cricket@apex.com",
      name: "Cricket Coach",
      role: "COACH",
      academyId: academy1Id.toString(),
      coachId: coachCricketId.toString(),
      sport: "Cricket",
    };

    const patchRes = await patchSquad(
      new Request(`http://localhost/api/trial-squad/${squadId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "REMOVE", playerId: pIds.c6.toString() }),
      }),
      { params: Promise.resolve({ id: squadId }) }
    );
    expect(patchRes.status).toBe(403);

    const doubleLockRes = await lockSquadPost(
      new Request(`http://localhost/api/trial-squad/${squadId}/lock`, { method: "POST" }),
      { params: Promise.resolve({ id: squadId }) }
    );
    expect(doubleLockRes.status).toBe(409);
  });

  it("enforces strict RBAC for COACH, SCOUT, PLAYER, and cross-academy isolation across API routes", async () => {
    const created = await createTrialSquad({
      academyId: academy1Id.toString(),
      coachId: coachCricketId.toString(),
      actorUserId: coachCricketUserId.toString(),
      sport: "Cricket",
      trialDate: "2026-12-05",
    });
    const squadId = created.squad.id;

    // 1. PLAYER view: sees ONLY their own IN/OUT + average; blocked from tampering playerId & blocked from coach/scout routes
    mockCookieSession = {
      userId: uIds.c1.toString(), // Rahul (selected)
      email: "rahul@apex.com",
      name: "Rahul",
      role: "PLAYER",
      academyId: academy1Id.toString(),
      playerId: pIds.c1.toString(),
      sport: "Cricket",
    };

    const rahulRes = await myResultGet(new Request("http://localhost/api/trial-squad/my-result"));
    expect(rahulRes.status).toBe(200);
    const rahulJson = await rahulRes.json();
    expect(rahulJson.results).toHaveLength(1);
    expect(rahulJson.results[0].result).toBe("IN");
    expect(rahulJson.results[0].playerAverageScore).toBe(60);
    expect(rahulJson.results[0].selectedPlayers).toBeUndefined(); // Does not leak full squad list

    // Tampering with another playerId -> 403 Forbidden
    const tamperRes = await myResultGet(
      new Request(`http://localhost/api/trial-squad/my-result?playerId=${pIds.c6.toString()}`)
    );
    expect(tamperRes.status).toBe(403);

    // Player calling coach/scout routes -> 403 Forbidden
    const playerCreateRes = await createSquadPost(
      new Request("http://localhost/api/trial-squad", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ trialDate: "2026-12-05" }),
      })
    );
    expect(playerCreateRes.status).toBe(403);

    const playerListRes = await listSquadsGet(new Request("http://localhost/api/trial-squad"));
    expect(playerListRes.status).toBe(403);

    const playerScoutRes = await scoutSquadsGet(
      new Request("http://localhost/api/trial-squad/scout")
    );
    expect(playerScoutRes.status).toBe(403);

    const playerRosterRes = await listPlayersGet(
      new Request("http://localhost/api/players")
    );
    expect(playerRosterRes.status).toBe(403);

    // Unselected player (NoScore Ready c6) sees OUT
    mockCookieSession = {
      userId: uIds.c6.toString(),
      email: "noscore@apex.com",
      name: "NoScore Ready",
      role: "PLAYER",
      academyId: academy1Id.toString(),
      playerId: pIds.c6.toString(),
      sport: "Cricket",
    };
    const outRes = await myResultGet(new Request("http://localhost/api/trial-squad/my-result"));
    const outJson = await outRes.json();
    expect(outJson.results[0].result).toBe("OUT");
    expect(outJson.results[0].playerAverageScore).toBeNull();

    // 2. SCOUT view: sees authorized Cricket squad, cannot mutate, never sees NOT_READY players
    // Simulate c4 (Dev) dropping to NOT_READY after draft creation
    store.eligibilityMap.get(pIds.c4.toString()).status = "NOT_READY";
    mockCookieSession = {
      userId: scoutUserId.toString(),
      email: "scout.cricket@apex.com",
      name: "Cricket Scout",
      role: "SCOUT",
      academyId: academy1Id.toString(),
      coachId: coachCricketId.toString(),
      sport: "Cricket",
    };

    const scoutRes = await scoutSquadsGet(new Request("http://localhost/api/trial-squad/scout"));
    expect(scoutRes.status).toBe(200);
    const scoutJson = await scoutRes.json();
    expect(scoutJson.squads).toHaveLength(1);
    expect(scoutJson.squads[0].selectedPlayers).toHaveLength(4); // Dev stripped!
    expect(
      scoutJson.squads[0].selectedPlayers.some((p: any) => p.playerId === pIds.c4.toString())
    ).toBe(false);

    // Scout requesting Football squads -> 403 Forbidden
    const scoutWrongSportRes = await scoutSquadsGet(
      new Request("http://localhost/api/trial-squad/scout?sport=Football")
    );
    expect(scoutWrongSportRes.status).toBe(403);

    // Scout trying to edit/lock -> 403 Forbidden
    const scoutPatchRes = await patchSquad(
      new Request(`http://localhost/api/trial-squad/${squadId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "REMOVE", playerId: pIds.c1.toString() }),
      }),
      { params: Promise.resolve({ id: squadId }) }
    );
    expect(scoutPatchRes.status).toBe(403);

    // 3. Cross-academy Coach blocked from retrieving Academy 1's squad by ID
    mockCookieSession = {
      userId: makeId().toString(),
      email: "coach@rival.com",
      name: "Rival Coach",
      role: "COACH",
      academyId: academy2Id.toString(),
      coachId: coachOtherAcademyId.toString(),
      sport: "Cricket",
    };

    const crossTenantGet = await getSquadByIdGet(
      new Request(`http://localhost/api/trial-squad/${squadId}`),
      { params: Promise.resolve({ id: squadId }) }
    );
    expect(crossTenantGet.status).toBe(403);

    // 4. Helper service direct verification for player own result
    await expect(
      getPlayerOwnTrialResults({
        academyId: academy1Id.toString(),
        userId: uIds.c1.toString(),
        sessionPlayerId: pIds.c1.toString(),
        requestedPlayerId: pIds.c2.toString(),
      })
    ).rejects.toThrow(/only view their own trial squad result/i);

    const directScout = await getScoutVisibleSquads({
      academyId: academy1Id.toString(),
      role: "SCOUT",
      userId: scoutUserId.toString(),
      scoutSport: "Cricket",
    });
    expect(directScout.squads[0].actualCount).toBe(4);

    // 5. Candidates endpoint: Coach gets ranked Ready pool (with Not Ready count), Scout & Player blocked (403)
    mockCookieSession = {
      userId: coachCricketUserId.toString(),
      email: "coach.cricket@apex.com",
      name: "Cricket Coach",
      role: "COACH",
      academyId: academy1Id.toString(),
      coachId: coachCricketId.toString(),
      sport: "Cricket",
    };
    const coachCandidatesRes = await candidatesGet(
      new Request(
        `http://localhost/api/trial-squad/candidates?sport=Cricket&trialDate=2026-12-05&excludeSquadId=${squadId}`
      )
    );
    expect(coachCandidatesRes.status).toBe(200);
    const coachCandJson = await coachCandidatesRes.json();
    expect(coachCandJson.candidates.length).toBeGreaterThan(0);
    expect(coachCandJson.candidates[0].playerName).toBe("Arjun");
    expect(coachCandJson.notReadyCount).toBe(2);

    mockCookieSession = {
      userId: scoutUserId.toString(),
      email: "scout.cricket@apex.com",
      name: "Cricket Scout",
      role: "SCOUT",
      academyId: academy1Id.toString(),
      coachId: coachCricketId.toString(),
      sport: "Cricket",
    };
    const scoutCandRes = await candidatesGet(
      new Request("http://localhost/api/trial-squad/candidates?sport=Cricket")
    );
    expect(scoutCandRes.status).toBe(403);
  });
});

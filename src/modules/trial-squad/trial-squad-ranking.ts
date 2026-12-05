import { EligibilityStatus } from "@/types";
import { ValidationError } from "@/lib/errors";

export const REQUIRED_SQUAD_SIZE = 5;

export interface SportAverageResult {
  averageScore: number | null;
  hasRecordedScore: boolean;
  scoredMatchesCount: number;
}

export interface TrialSquadCandidate {
  playerId: string;
  playerCode: string;
  playerName: string;
  position: string;
  sport: string;
  eligibilityStatus: EligibilityStatus;
  attendancePercentage: number;
  matchesPlayed: number;
  averageScore: number | null;
  hasRecordedScore: boolean;
}

export interface SquadSelectionOutcome {
  selected: TrialSquadCandidate[];
  actualCount: number;
  requiredCount: number;
  isShort: boolean;
  shortageReason: string;
}

/**
 * Normalizes a YYYY-MM-DD date string to UTC midnight (00:00:00.000Z),
 * matching PracticeSession and Match date conventions.
 */
export function normalizeTrialDate(dateStr: string): Date {
  if (!dateStr || typeof dateStr !== "string") {
    throw new ValidationError("Trial date is required.");
  }
  const trimmed = dateStr.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    throw new ValidationError("Trial date must be in format YYYY-MM-DD.");
  }
  const normalized = new Date(`${trimmed}T00:00:00.000Z`);
  if (isNaN(normalized.getTime()) || !normalized.toISOString().startsWith(trimmed)) {
    throw new ValidationError(`Invalid calendar date: '${dateStr}'.`);
  }
  return normalized;
}

/**
 * Computes a player's average match score for a single sport.
 * Missing/null/non-finite scores are never coerced to zero and are excluded
 * from both numerator and denominator. Valid numeric 0 scores are preserved.
 */
export function computeSportMatchScoreAverage(
  scores: Array<number | null | undefined>
): SportAverageResult {
  const validScores = scores.filter(
    (s): s is number => typeof s === "number" && Number.isFinite(s) && s >= 0
  );

  if (validScores.length === 0) {
    return {
      averageScore: null,
      hasRecordedScore: false,
      scoredMatchesCount: 0,
    };
  }

  const total = validScores.reduce((sum, val) => sum + val, 0);
  return {
    averageScore: Number((total / validScores.length).toFixed(2)),
    hasRecordedScore: true,
    scoredMatchesCount: validScores.length,
  };
}

/**
 * Deterministic sport-specific candidate ranking comparator:
 * 1. Players with recorded sport scores rank strictly ahead of players without scores.
 * 2. Higher averageScore ranks first (descending).
 * 3. Deterministic tie-breakers:
 *    - Higher attendancePercentage
 *    - Higher matchesPlayed
 *    - Ascending playerCode
 *    - Ascending playerId
 */
export function compareTrialCandidates(
  a: TrialSquadCandidate,
  b: TrialSquadCandidate
): number {
  if (a.hasRecordedScore !== b.hasRecordedScore) {
    return a.hasRecordedScore ? -1 : 1;
  }

  if (a.hasRecordedScore && b.hasRecordedScore) {
    const scoreA = a.averageScore ?? 0;
    const scoreB = b.averageScore ?? 0;
    if (scoreB !== scoreA) {
      return scoreB - scoreA;
    }
  }

  if (b.attendancePercentage !== a.attendancePercentage) {
    return b.attendancePercentage - a.attendancePercentage;
  }

  if (b.matchesPlayed !== a.matchesPlayed) {
    return b.matchesPlayed - a.matchesPlayed;
  }

  const codeCmp = a.playerCode.localeCompare(b.playerCode, "en", { sensitivity: "base" });
  if (codeCmp !== 0) {
    return codeCmp;
  }

  return a.playerId.localeCompare(b.playerId);
}

/**
 * Computes short-squad summary metadata for a given player count.
 */
export function buildShortSquadSummary(
  actualCount: number,
  sport: string,
  trialDateIso: string,
  requiredCount: number = REQUIRED_SQUAD_SIZE
): { isShort: boolean; shortageReason: string } {
  const dateLabel = trialDateIso.split("T")[0];
  if (actualCount === 0) {
    return {
      isShort: true,
      shortageReason: `No eligible Trial Ready players available for ${sport} on ${dateLabel} (0 of ${requiredCount} selected).`,
    };
  }
  if (actualCount < requiredCount) {
    return {
      isShort: true,
      shortageReason: `Short squad: ${actualCount} of ${requiredCount} required Trial Ready players available for ${sport} on ${dateLabel}.`,
    };
  }
  return {
    isShort: false,
    shortageReason: "",
  };
}

/**
 * Filters candidates to Ready-only using authoritative status, sorts deterministically,
 * and selects up to maxSize players (never filling short squads with Not Ready players).
 */
export function selectTopTrialCandidates(
  candidates: TrialSquadCandidate[],
  sport: string,
  trialDateIso: string,
  maxSize: number = REQUIRED_SQUAD_SIZE
): SquadSelectionOutcome {
  const uniqueReadyMap = new Map<string, TrialSquadCandidate>();
  for (const candidate of candidates) {
    if (candidate.eligibilityStatus === "READY" && !uniqueReadyMap.has(candidate.playerId)) {
      uniqueReadyMap.set(candidate.playerId, candidate);
    }
  }

  const ranked = Array.from(uniqueReadyMap.values()).sort(compareTrialCandidates);
  const selected = ranked.slice(0, maxSize);
  const actualCount = selected.length;
  const { isShort, shortageReason } = buildShortSquadSummary(
    actualCount,
    sport,
    trialDateIso,
    maxSize
  );

  return {
    selected,
    actualCount,
    requiredCount: maxSize,
    isShort,
    shortageReason,
  };
}

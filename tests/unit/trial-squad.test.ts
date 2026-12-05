import { describe, it, expect } from "vitest";
import { calculatePlayerEligibility } from "@/modules/eligibility/eligibility-engine";
import {
  REQUIRED_SQUAD_SIZE,
  TrialSquadCandidate,
  computeSportMatchScoreAverage,
  normalizeTrialDate,
  selectTopTrialCandidates,
} from "@/modules/trial-squad/trial-squad-ranking";
import { trialSquadCreateSchema, trialSquadUpdateSchema } from "@/lib/validation/schemas";

describe("Trial Squad Ranking & Business Rules Unit Tests", () => {
  const makeCandidate = (
    overrides: Partial<TrialSquadCandidate> & { playerId: string; playerCode: string; playerName: string }
  ): TrialSquadCandidate => ({
    position: "Forward",
    sport: "Football",
    eligibilityStatus: "READY",
    attendancePercentage: 85,
    matchesPlayed: 3,
    averageScore: null,
    hasRecordedScore: false,
    ...overrides,
  });

  describe("Rule 1: Authoritative Ready Eligibility Coupling", () => {
    it("never marks high-scoring player READY if attendance < 75% or matches < 2", () => {
      const highScorerLowAttendance = calculatePlayerEligibility({
        playerId: "p1",
        playerName: "Star Low Attend",
        sport: "Cricket",
        position: "Batsman",
        enrollmentDate: "2026-01-01",
        totalClosedSessions: 10,
        presentSessions: 7, // 70% < 75%
        matchesPlayed: 10,
        totalScore: 950,
      });

      const highScorerOneMatch = calculatePlayerEligibility({
        playerId: "p2",
        playerName: "Star One Match",
        sport: "Cricket",
        position: "Batsman",
        enrollmentDate: "2026-01-01",
        totalClosedSessions: 10,
        presentSessions: 10, // 100%
        matchesPlayed: 1, // < 2
        totalScore: 200,
      });

      const zeroScorerQualified = calculatePlayerEligibility({
        playerId: "p3",
        playerName: "Reliable Defender",
        sport: "Cricket",
        position: "Bowler",
        enrollmentDate: "2026-01-01",
        totalClosedSessions: 4,
        presentSessions: 3, // 75%
        matchesPlayed: 2,
        totalScore: 0,
      });

      expect(highScorerLowAttendance.status).toBe("NOT_READY");
      expect(highScorerOneMatch.status).toBe("NOT_READY");
      expect(zeroScorerQualified.status).toBe("READY");

      const outcome = selectTopTrialCandidates(
        [
          makeCandidate({
            playerId: highScorerLowAttendance.playerId,
            playerCode: "PLCR001",
            playerName: highScorerLowAttendance.playerName,
            sport: "Cricket",
            eligibilityStatus: highScorerLowAttendance.status,
            attendancePercentage: highScorerLowAttendance.attendancePercentage,
            matchesPlayed: highScorerLowAttendance.matchesPlayed,
            averageScore: 95,
            hasRecordedScore: true,
          }),
          makeCandidate({
            playerId: highScorerOneMatch.playerId,
            playerCode: "PLCR002",
            playerName: highScorerOneMatch.playerName,
            sport: "Cricket",
            eligibilityStatus: highScorerOneMatch.status,
            attendancePercentage: highScorerOneMatch.attendancePercentage,
            matchesPlayed: highScorerOneMatch.matchesPlayed,
            averageScore: 200,
            hasRecordedScore: true,
          }),
          makeCandidate({
            playerId: zeroScorerQualified.playerId,
            playerCode: "PLCR003",
            playerName: zeroScorerQualified.playerName,
            sport: "Cricket",
            eligibilityStatus: zeroScorerQualified.status,
            attendancePercentage: zeroScorerQualified.attendancePercentage,
            matchesPlayed: zeroScorerQualified.matchesPlayed,
            averageScore: 0,
            hasRecordedScore: true,
          }),
        ],
        "Cricket",
        "2026-12-05T00:00:00.000Z"
      );

      expect(outcome.selected.map((s) => s.playerId)).toEqual(["p3"]);
      expect(outcome.isShort).toBe(true);
      expect(outcome.actualCount).toBe(1);
      expect(outcome.requiredCount).toBe(5);
    });
  });

  describe("Rule 2: Sport-Specific Match Average & Deterministic Ranking", () => {
    it("distinguishes missing scores from actual zero scores", () => {
      const missingOnly = computeSportMatchScoreAverage([null, undefined, Number.NaN]);
      expect(missingOnly.hasRecordedScore).toBe(false);
      expect(missingOnly.averageScore).toBeNull();
      expect(missingOnly.scoredMatchesCount).toBe(0);

      const zeroScores = computeSportMatchScoreAverage([0, 0]);
      expect(zeroScores.hasRecordedScore).toBe(true);
      expect(zeroScores.averageScore).toBe(0);
      expect(zeroScores.scoredMatchesCount).toBe(2);

      const mixedScores = computeSportMatchScoreAverage([10, null, 20, undefined]);
      expect(mixedScores.hasRecordedScore).toBe(true);
      expect(mixedScores.averageScore).toBe(15); // Not 30/4 = 7.5
      expect(mixedScores.scoredMatchesCount).toBe(2);
    });

    it("ranks top 5 by average descending, placing zero scores strictly ahead of missing scores", () => {
      const pool: TrialSquadCandidate[] = [
        makeCandidate({
          playerId: "p_missing_1",
          playerCode: "PLFO001",
          playerName: "Missing Score Player A",
          attendancePercentage: 100,
          matchesPlayed: 5,
          averageScore: null,
          hasRecordedScore: false,
        }),
        makeCandidate({
          playerId: "p_zero",
          playerCode: "PLFO002",
          playerName: "Zero Score Player",
          attendancePercentage: 75,
          matchesPlayed: 2,
          averageScore: 0,
          hasRecordedScore: true,
        }),
        makeCandidate({
          playerId: "p_high",
          playerCode: "PLFO003",
          playerName: "Top Scorer",
          averageScore: 4.5,
          hasRecordedScore: true,
        }),
        makeCandidate({
          playerId: "p_mid_1",
          playerCode: "PLFO004",
          playerName: "Mid Scorer",
          averageScore: 2.0,
          hasRecordedScore: true,
        }),
        makeCandidate({
          playerId: "p_low",
          playerCode: "PLFO005",
          playerName: "Low Scorer",
          averageScore: 0.5,
          hasRecordedScore: true,
        }),
        makeCandidate({
          playerId: "p_missing_2",
          playerCode: "PLFO006",
          playerName: "Missing Score Player B",
          attendancePercentage: 90,
          matchesPlayed: 2,
          averageScore: null,
          hasRecordedScore: false,
        }),
      ];

      const outcome1 = selectTopTrialCandidates(pool, "Football", "2026-12-05T00:00:00.000Z");
      const outcome2 = selectTopTrialCandidates(
        [...pool].reverse(),
        "Football",
        "2026-12-05T00:00:00.000Z"
      );

      expect(outcome1.actualCount).toBe(REQUIRED_SQUAD_SIZE);
      expect(outcome1.isShort).toBe(false);
      // Zero score MUST precede missing score players; missing players ordered deterministically by attendance/matches/code
      expect(outcome1.selected.map((s) => s.playerId)).toEqual([
        "p_high",
        "p_mid_1",
        "p_low",
        "p_zero",
        "p_missing_1",
      ]);
      // Deterministic regardless of input ordering
      expect(outcome2.selected.map((s) => s.playerId)).toEqual(
        outcome1.selected.map((s) => s.playerId)
      );
    });

    it("applies deterministic tie-breakers when average scores are identical", () => {
      const tied: TrialSquadCandidate[] = [
        makeCandidate({
          playerId: "id_b",
          playerCode: "PLBA002",
          playerName: "Tied Lower Code",
          averageScore: 20,
          hasRecordedScore: true,
          attendancePercentage: 85,
          matchesPlayed: 3,
        }),
        makeCandidate({
          playerId: "id_a",
          playerCode: "PLBA001",
          playerName: "Tied Higher Attendance",
          averageScore: 20,
          hasRecordedScore: true,
          attendancePercentage: 90,
          matchesPlayed: 2,
        }),
        makeCandidate({
          playerId: "id_c",
          playerCode: "PLBA003",
          playerName: "Tied More Matches",
          averageScore: 20,
          hasRecordedScore: true,
          attendancePercentage: 85,
          matchesPlayed: 5,
        }),
      ];

      const outcome = selectTopTrialCandidates(tied, "Basketball", "2026-12-05T00:00:00.000Z");
      expect(outcome.selected.map((p) => p.playerId)).toEqual(["id_a", "id_c", "id_b"]);
    });
  });

  describe("Rule 3: Short & Empty Squad Handling", () => {
    it("marks squad short without adding Not Ready players when < 5 Ready players exist", () => {
      const mixed = [
        makeCandidate({
          playerId: "r1",
          playerCode: "PLCR001",
          playerName: "Ready 1",
          eligibilityStatus: "READY",
          averageScore: 45,
          hasRecordedScore: true,
        }),
        makeCandidate({
          playerId: "r2",
          playerCode: "PLCR002",
          playerName: "Ready 2",
          eligibilityStatus: "READY",
          averageScore: 30,
          hasRecordedScore: true,
        }),
        makeCandidate({
          playerId: "nr1",
          playerCode: "PLCR003",
          playerName: "Not Ready",
          eligibilityStatus: "NOT_READY",
          averageScore: 100,
          hasRecordedScore: true,
        }),
      ];

      const outcome = selectTopTrialCandidates(mixed, "Cricket", "2026-12-05T00:00:00.000Z");
      expect(outcome.selected.map((s) => s.playerId)).toEqual(["r1", "r2"]);
      expect(outcome.actualCount).toBe(2);
      expect(outcome.requiredCount).toBe(5);
      expect(outcome.isShort).toBe(true);
      expect(outcome.shortageReason).toContain("2 of 5");
    });

    it("handles empty eligible pool safely with descriptive message", () => {
      const outcome = selectTopTrialCandidates([], "Cricket", "2026-12-05T00:00:00.000Z");
      expect(outcome.selected).toEqual([]);
      expect(outcome.actualCount).toBe(0);
      expect(outcome.requiredCount).toBe(5);
      expect(outcome.isShort).toBe(true);
      expect(outcome.shortageReason).toContain("No eligible Trial Ready players available");
    });
  });

  describe("Date Normalization & Zod Validation", () => {
    it("normalizes YYYY-MM-DD strictly to UTC midnight and rejects invalid dates", () => {
      const d = normalizeTrialDate("2026-12-05");
      expect(d.toISOString()).toBe("2026-12-05T00:00:00.000Z");

      expect(() => normalizeTrialDate("2026-02-30")).toThrow(/Invalid calendar date/i);
      expect(() => normalizeTrialDate("05-12-2026")).toThrow(/YYYY-MM-DD/i);
    });

    it("enforces max 5 players and required fields in request validation schemas", () => {
      expect(() =>
        trialSquadCreateSchema.parse({
          trialDate: "2026-12-05",
          playerIds: ["1", "2", "3", "4", "5", "6"],
        })
      ).toThrow(/maximum of 5 players/i);

      expect(() =>
        trialSquadUpdateSchema.parse({
          action: "ADD",
        })
      ).toThrow(/playerId is required/i);

      expect(() =>
        trialSquadUpdateSchema.parse({
          action: "REPLACE",
          playerId: "p2",
        })
      ).toThrow(/replacePlayerId/i);
    });
  });
});

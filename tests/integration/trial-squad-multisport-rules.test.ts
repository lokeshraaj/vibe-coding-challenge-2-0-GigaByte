import { describe, it, expect, vi, beforeEach } from "vitest";
import mongoose from "mongoose";
import { AuthSessionPayload } from "@/types";

// ---------------------------------------------------------------------------
// Stateful In-Memory Store Backing Real Mongoose Models (No Eligibility Mock!)
// ---------------------------------------------------------------------------
const store = vi.hoisted(() => ({
  academies: [] as any[],
  users: [] as any[],
  coaches: [] as any[],
  players: [] as any[],
  practiceSessions: [] as any[],
  attendances: [] as any[],
  matches: [] as any[],
  matchParticipants: [] as any[],
  trialSquads: [] as any[],
  auditLogs: [] as any[],
  idCounters: new Map<string, number>(),
  raceBarrier: null as null | { count: number; resolveFirst?: () => void },
}));

function makeId() {
  return new mongoose.Types.ObjectId();
}

function getByPath(obj: any, path: string): any {
  const parts = path.split(".");
  let curr = obj;
  for (const part of parts) {
    if (curr === null || curr === undefined) return undefined;
    curr = curr[part];
  }
  return curr;
}

function matchesSingleCondition(doc: any, key: string, cond: any): boolean {
  if (key === "$or" && Array.isArray(cond)) {
    return cond.some((sub) => matchesFilter(doc, sub));
  }

  if (key === "selectedPlayers.playerId" || key === "selectedPlayers.athleteKey") {
    const field = key.split(".")[1];
    const values = (doc.selectedPlayers || [])
      .map((sp: any) => sp[field]?.toString?.() ?? sp[field])
      .filter(Boolean);
    if (cond && typeof cond === "object" && "$in" in cond) {
      const targets = cond.$in.map((x: any) => x?.toString?.() ?? x);
      return values.some((v: string) => targets.includes(v));
    }
    const target = cond?.toString?.() ?? cond;
    return values.includes(target);
  }

  const docVal = key.includes(".") ? getByPath(doc, key) : doc[key];

  if (cond instanceof RegExp) {
    return typeof docVal === "string" && cond.test(docVal);
  }
  if (cond instanceof Date) {
    return Boolean(docVal) && new Date(docVal).getTime() === cond.getTime();
  }
  if (cond && typeof cond === "object" && !Array.isArray(cond) && !(cond instanceof mongoose.Types.ObjectId)) {
    if ("$in" in cond) {
      const list = cond.$in.map((x: any) => (x instanceof RegExp ? x : x?.toString?.() ?? x));
      return list.some((entry: any) =>
        entry instanceof RegExp ? typeof docVal === "string" && entry.test(docVal) : (docVal?.toString?.() ?? docVal) === entry
      );
    }
    if ("$ne" in cond) {
      return (docVal?.toString?.() ?? docVal) !== (cond.$ne?.toString?.() ?? cond.$ne);
    }
    if ("$lte" in cond) {
      return docVal && new Date(docVal).getTime() <= new Date(cond.$lte).getTime();
    }
    if ("$gte" in cond) {
      return docVal && new Date(docVal).getTime() >= new Date(cond.$gte).getTime();
    }
  }

  if (cond === null) {
    return docVal === null || docVal === undefined;
  }

  const a = docVal instanceof mongoose.Types.ObjectId ? docVal.toString() : docVal;
  const b = cond instanceof mongoose.Types.ObjectId ? cond.toString() : cond;
  return a === b;
}

function matchesFilter(doc: any, query: Record<string, any>): boolean {
  if (!query || Object.keys(query).length === 0) return true;
  for (const [key, cond] of Object.entries(query)) {
    if (!matchesSingleCondition(doc, key, cond)) return false;
  }
  return true;
}

function resolveAthleteKeyMock(player: any): string {
  if (player.athleteGroupId) return player.athleteGroupId.toString();
  if (player.userId) return `user:${player.userId.toString()}`;
  return player._id.toString();
}

function enforceUniqueTrialDateIndexes(
  academyId: any,
  trialDate: Date,
  selectedPlayers: any[],
  excludeId?: string
) {
  if (!selectedPlayers || selectedPlayers.length === 0) return;
  const dateMs = new Date(trialDate).getTime();
  const candidateIds = new Set(selectedPlayers.map((sp) => sp.playerId.toString()));
  const candidateKeys = new Set(
    selectedPlayers.map((sp) => sp.athleteKey).filter(Boolean)
  );

  for (const sq of store.trialSquads) {
    if (excludeId && sq._id.toString() === excludeId) continue;
    if (new Date(sq.trialDate).getTime() !== dateMs) continue;

    for (const sp of sq.selectedPlayers || []) {
      if (candidateIds.has(sp.playerId.toString())) {
        const err: any = new Error(
          "E11000 duplicate key error index: trialDate_1_selectedPlayers.playerId_1"
        );
        err.code = 11000;
        throw err;
      }
      if (
        sq.academyId.toString() === academyId.toString() &&
        sp.athleteKey &&
        candidateKeys.has(sp.athleteKey)
      ) {
        const err: any = new Error(
          "E11000 duplicate key error index: academyId_1_trialDate_1_selectedPlayers.athleteKey_1"
        );
        err.code = 11000;
        throw err;
      }
    }
  }
}

function makeChainableList(getter: () => any[], collectionLookup?: string) {
  let limitVal: number | null = null;
  let sortObj: Record<string, number> | null = null;
  const populatePaths: string[] = [];

  const exec = () => {
    let rows = [...getter()];
    if (sortObj) {
      const entries = Object.entries(sortObj);
      rows.sort((a, b) => {
        for (const [field, dir] of entries) {
          const av = a[field] instanceof Date ? a[field].getTime() : a[field];
          const bv = b[field] instanceof Date ? b[field].getTime() : b[field];
          if (av !== bv) {
            if (av === undefined || av === null) return 1;
            if (bv === undefined || bv === null) return -1;
            return (av < bv ? -1 : 1) * (dir >= 0 ? 1 : -1);
          }
        }
        return 0;
      });
    }
    if (limitVal !== null) {
      rows = rows.slice(0, limitVal);
    }
    if (populatePaths.includes("playerId")) {
      rows = rows.map((r) => {
        const p = store.players.find((pl) => pl._id.toString() === r.playerId?.toString());
        return { ...r, playerId: p || r.playerId };
      });
    }
    if (collectionLookup === "attendances" && populatePaths.includes("sessionId")) {
      rows = rows.map((r) => {
        const s = store.practiceSessions.find((sess) => sess._id.toString() === r.sessionId?.toString());
        return { ...r, sessionId: s || r.sessionId };
      });
    }
    return rows;
  };

  const api: any = {
    select: () => api,
    skip: () => api,
    limit: (n: number) => {
      limitVal = n;
      return api;
    },
    sort: (s: Record<string, number>) => {
      sortObj = s;
      return api;
    },
    populate: (p: string) => {
      populatePaths.push(p);
      return api;
    },
    lean: async () => exec(),
    then: (resolve: any, reject: any) => Promise.resolve(exec()).then(resolve, reject),
  };
  return api;
}

function makeChainableOne(getter: () => any | null, saveFn?: (doc: any) => Promise<void>) {
  const api: any = {
    select: () => api,
    sort: () => api,
    populate: () => api,
    lean: async () => getter(),
    then: (resolve: any, reject: any) =>
      Promise.resolve(
        (() => {
          const doc = getter();
          if (!doc) return null;
          if (saveFn && !doc.save) {
            doc.save = async () => saveFn(doc);
          }
          return doc;
        })()
      ).then(resolve, reject),
  };
  return api;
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

vi.mock("@/lib/email/brevo", () => ({
  sendPlayerNotificationEmail: vi.fn().mockResolvedValue({ success: true }),
}));

vi.mock("@/lib/id-generator", () => ({
  generateAthlixId: vi.fn(async ({ userType, sport }: { userType: string; sport?: string }) => {
    const sPrefix = (sport || "GN").slice(0, 2).toUpperCase();
    const key = `${userType}_${sPrefix}`;
    const next = (store.idCounters.get(key) || 0) + 1;
    store.idCounters.set(key, next);
    return `PL${sPrefix}${String(next).padStart(3, "0")}`;
  }),
}));

vi.mock("@/models", () => ({
  resolveAthleteKey: resolveAthleteKeyMock,
  Academy: {
    findById: (id: any) =>
      makeChainableOne(() => store.academies.find((a) => a._id.toString() === id.toString()) || null),
  },
  User: {
    findOne: (q: any) => makeChainableOne(() => store.users.find((u) => matchesFilter(u, q)) || null),
    findById: (id: any) =>
      makeChainableOne(() => store.users.find((u) => u._id.toString() === id.toString()) || null),
    create: async (doc: any) => {
      if (store.users.some((u) => u.email === doc.email.toLowerCase())) {
        const err: any = new Error("E11000 duplicate email");
        err.code = 11000;
        throw err;
      }
      const created = { _id: doc._id || makeId(), ...doc, email: doc.email.toLowerCase() };
      store.users.push(created);
      return created;
    },
  },
  Coach: {
    findOne: (q: any) =>
      makeChainableOne(() => store.coaches.find((c) => matchesFilter(c, q)) || null),
  },
  Scout: {
    findOne: () => makeChainableOne(() => null),
  },
  Player: {
    find: (q: any) => makeChainableList(() => store.players.filter((p) => matchesFilter(p, q))),
    findOne: (q: any) =>
      makeChainableOne(() => store.players.find((p) => matchesFilter(p, q)) || null),
    countDocuments: async (q: any) => store.players.filter((p) => matchesFilter(p, q)).length,
    create: async (doc: any) => {
      const now = new Date();
      const created = { _id: doc._id || makeId(), ...doc, createdAt: now, updatedAt: now };
      store.players.push(created);
      return created;
    },
    updateOne: async (filter: any, update: any) => {
      const idx = store.players.findIndex((p) => matchesFilter(p, filter));
      if (idx !== -1 && update.$set) {
        store.players[idx] = { ...store.players[idx], ...update.$set };
      }
      return { modifiedCount: idx !== -1 ? 1 : 0 };
    },
  },
  PracticeSession: {
    find: (q: any) =>
      makeChainableList(() => store.practiceSessions.filter((s) => matchesFilter(s, q))),
    findOne: (q: any) =>
      makeChainableOne(
        () => store.practiceSessions.find((s) => matchesFilter(s, q)) || null,
        async (doc) => {
          const idx = store.practiceSessions.findIndex((s) => s._id.toString() === doc._id.toString());
          if (idx !== -1) store.practiceSessions[idx] = { ...doc };
        }
      ),
    create: async (doc: any) => {
      const created = { _id: makeId(), ...doc, createdAt: new Date(), updatedAt: new Date() };
      store.practiceSessions.push(created);
      return created;
    },
  },
  Attendance: {
    find: (q: any) =>
      makeChainableList(
        () => store.attendances.filter((a) => matchesFilter(a, q)),
        "attendances"
      ),
    countDocuments: async (q: any) =>
      store.attendances.filter((a) => matchesFilter(a, q)).length,
    bulkWrite: async (ops: any[]) => {
      for (const op of ops) {
        const { filter, update } = op.updateOne;
        const idx = store.attendances.findIndex((a) => matchesFilter(a, filter));
        if (idx !== -1) {
          store.attendances[idx] = { ...store.attendances[idx], ...update.$set };
        } else {
          store.attendances.push({
            _id: makeId(),
            ...filter,
            ...update.$set,
            createdAt: new Date(),
          });
        }
      }
      return { ok: 1 };
    },
  },
  Match: {
    find: (q: any) => makeChainableList(() => store.matches.filter((m) => matchesFilter(m, q))),
    create: async (doc: any) => {
      const created = { _id: doc._id || makeId(), ...doc, createdAt: new Date() };
      store.matches.push(created);
      return created;
    },
  },
  MatchParticipant: {
    find: (q: any) =>
      makeChainableList(() => store.matchParticipants.filter((mp) => matchesFilter(mp, q))),
    insertMany: async (docs: any[]) => {
      const created = docs.map((d) => ({ _id: makeId(), ...d, createdAt: new Date() }));
      store.matchParticipants.push(...created);
      return created;
    },
  },
  TrialSquad: {
    find: (q: any) => makeChainableList(() => store.trialSquads.filter((sq) => matchesFilter(sq, q))),
    findById: (id: any) =>
      makeChainableOne(() => store.trialSquads.find((sq) => sq._id.toString() === id.toString()) || null),
    create: async (doc: any) => {
      if (store.raceBarrier) {
        store.raceBarrier.count += 1;
        if (store.raceBarrier.count === 1) {
          await new Promise<void>((resolve) => {
            store.raceBarrier!.resolveFirst = resolve;
          });
        } else if (store.raceBarrier.resolveFirst) {
          store.raceBarrier.resolveFirst();
        }
      }
      enforceUniqueTrialDateIndexes(doc.academyId, doc.trialDate, doc.selectedPlayers);
      const now = new Date();
      const created = { _id: makeId(), ...doc, createdAt: now, updatedAt: now };
      store.trialSquads.push(created);
      return created;
    },
    findOneAndUpdate: async (filter: any, update: any) => {
      const idx = store.trialSquads.findIndex((sq) => matchesFilter(sq, filter));
      if (idx === -1) return null;
      const current = store.trialSquads[idx];
      const nextSelected = update.$set?.selectedPlayers ?? current.selectedPlayers;
      enforceUniqueTrialDateIndexes(
        current.academyId,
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
  AuditLog: {
    create: vi.fn(async (doc: any) => {
      store.auditLogs.push(doc);
      return doc;
    }),
  },
}));

// Real production services & route handlers
import { calculatePlayerEligibilityFromDb } from "@/modules/eligibility/eligibility-service";
import { createPlayer, listPlayers, listEnrollableAthletes } from "@/modules/players/player-service";
import {
  createPracticeSession,
  saveAttendance,
  closePracticeSession,
} from "@/modules/sessions/session-service";
import { createMatch } from "@/modules/matches/match-service";
import {
  createTrialSquad,
  updateTrialSquadDraft,
  lockTrialSquad,
  listTrialSquads,
  getTrialSquadById,
  getPlayerOwnTrialResults,
} from "@/modules/trial-squad/trial-squad-service";
import { GET as apiListPlayers, POST as apiCreatePlayer } from "@/app/api/players/route";
import { POST as apiSaveAttendance } from "@/app/api/sessions/[id]/attendance/route";
import { POST as apiCloseSession } from "@/app/api/sessions/[id]/close/route";
import { POST as apiCreateMatch } from "@/app/api/matches/route";
import { GET as apiListSquads, POST as apiCreateSquad } from "@/app/api/trial-squad/route";
import { GET as apiGetSquad, PATCH as apiPatchSquad } from "@/app/api/trial-squad/[id]/route";
import { POST as apiLockSquad } from "@/app/api/trial-squad/[id]/lock/route";
import { GET as apiMyResult } from "@/app/api/trial-squad/my-result/route";

describe("ATHLIX Trial Squad Selection, Multi-Sport, Concurrency & Phase 1 Integration Suite", () => {
  let academyId: mongoose.Types.ObjectId;
  let coachCricketId: mongoose.Types.ObjectId;
  let coachFootballId: mongoose.Types.ObjectId;
  let coachBasketballId: mongoose.Types.ObjectId;
  let coachCricketUserId: mongoose.Types.ObjectId;
  let coachFootballUserId: mongoose.Types.ObjectId;
  let coachBasketballUserId: mongoose.Types.ObjectId;

  function setSession(s: AuthSessionPayload) {
    mockCookieSession = s;
  }

  async function seedReadyMetrics(opts: {
    playerId: string;
    coachId: mongoose.Types.ObjectId;
    sport: string;
    closedSessionIds: mongoose.Types.ObjectId[];
    presentCount: number;
    scores: Array<number | null>;
  }) {
    // Mark presentCount PRESENT and remaining ABSENT on closed sessions
    for (let i = 0; i < opts.closedSessionIds.length; i++) {
      await store.attendances.push({
        _id: makeId(),
        academyId,
        coachId: opts.coachId,
        sessionId: opts.closedSessionIds[i],
        playerId: new mongoose.Types.ObjectId(opts.playerId),
        status: i < opts.presentCount ? "PRESENT" : "ABSENT",
        createdAt: new Date(),
      });
    }

    for (let i = 0; i < opts.scores.length; i++) {
      const mId = makeId();
      store.matches.push({
        _id: mId,
        academyId,
        coachId: opts.coachId,
        sessionId: opts.closedSessionIds[0],
        date: new Date(`2026-11-0${i + 1}T00:00:00.000Z`),
        sport: opts.sport,
        opponentName: `Rivals ${i + 1}`,
        academyTeamScore: 100,
        opponentScore: 90,
        result: "WON",
      });
      store.matchParticipants.push({
        _id: makeId(),
        academyId,
        matchId: mId,
        playerId: new mongoose.Types.ObjectId(opts.playerId),
        score: opts.scores[i],
      });
    }
  }

  function createClosedSessions(coachId: mongoose.Types.ObjectId, sport: string, dates: string[]) {
    return dates.map((d) => {
      const id = makeId();
      store.practiceSessions.push({
        _id: id,
        academyId,
        coachId,
        sport,
        date: new Date(`${d}T00:00:00.000Z`),
        title: `${sport} Session ${d}`,
        status: "CLOSED",
        closedAt: new Date(),
      });
      return id;
    });
  }

  beforeEach(() => {
    vi.clearAllMocks();
    store.academies = [];
    store.users = [];
    store.coaches = [];
    store.players = [];
    store.practiceSessions = [];
    store.attendances = [];
    store.matches = [];
    store.matchParticipants = [];
    store.trialSquads = [];
    store.auditLogs = [];
    store.idCounters.clear();
    store.raceBarrier = null;
    mockCookieSession = null;

    academyId = makeId();
    coachCricketId = makeId();
    coachFootballId = makeId();
    coachBasketballId = makeId();
    coachCricketUserId = makeId();
    coachFootballUserId = makeId();
    coachBasketballUserId = makeId();

    store.academies.push({
      _id: academyId,
      name: "GigaByte Academy",
      academyCode: "GBA001",
      status: "ACTIVE",
    });

    store.coaches.push(
      {
        _id: coachCricketId,
        academyId,
        userId: coachCricketUserId,
        sport: "Cricket",
        status: "ACTIVE",
      },
      {
        _id: coachFootballId,
        academyId,
        userId: coachFootballUserId,
        sport: "Football",
        status: "ACTIVE",
      },
      {
        _id: coachBasketballId,
        academyId,
        userId: coachBasketballUserId,
        sport: "Basketball",
        status: "ACTIVE",
      }
    );
  });

  it("handles automatic top-5, exact-5, short-4, missing-score ranking, manual edits persistence, and lock immutability", async () => {
    const cricketSessions = createClosedSessions(coachCricketId, "Cricket", [
      "2026-11-01",
      "2026-11-02",
      "2026-11-03",
      "2026-11-04",
    ]);

    const mkPlayer = async (name: string, scores: Array<number | null>, present = 4) => {
      const p = await createPlayer({
        academyId: academyId.toString(),
        coachId: coachCricketId.toString(),
        name,
        dateOfBirth: "2008-01-01",
        sport: "Cricket",
        position: "Batsman",
        enrollmentDate: "2026-10-01",
      });
      await seedReadyMetrics({
        playerId: p.id,
        coachId: coachCricketId,
        sport: "Cricket",
        closedSessionIds: cricketSessions,
        presentCount: present,
        scores,
      });
      return p;
    };

    // 6 Ready players (including zero score & no-score)
    const pArjun = await mkPlayer("Arjun", [90, 90]); // avg 90
    const pRahul = await mkPlayer("Rahul", [60, 80]); // avg 70
    const pKabir = await mkPlayer("Kabir", [50, 50]); // avg 50
    const pVikram = await mkPlayer("Vikram", [25, 35]); // avg 30
    const pDev = await mkPlayer("Dev", [0, 0]); // avg 0 (recorded zero ranks ahead of missing)
    const pNoScore = await mkPlayer("NoScore Ready", [null, null]); // unrecorded score -> 6th

    // Not ready (<75% attendance) with huge score & Not ready (<2 matches)
    const pLowAttend = await mkPlayer("Low Attendance", [200, 200], 2); // 50% < 75%
    const pOneMatch = await mkPlayer("One Match", [300], 4); // 1 match < 2

    expect((await calculatePlayerEligibilityFromDb(academyId.toString(), pLowAttend.id)).status).toBe("NOT_READY");
    expect((await calculatePlayerEligibilityFromDb(academyId.toString(), pOneMatch.id)).status).toBe("NOT_READY");

    // Wrong-sport player (Football)
    const footballSessions = createClosedSessions(coachFootballId, "Football", [
      "2026-11-01",
      "2026-11-02",
      "2026-11-03",
      "2026-11-04",
    ]);
    const fLeo = await createPlayer({
      academyId: academyId.toString(),
      coachId: coachFootballId.toString(),
      name: "Leo",
      dateOfBirth: "2008-01-01",
      sport: "Football",
      position: "Forward",
      enrollmentDate: "2026-10-01",
    });
    await seedReadyMetrics({
      playerId: fLeo.id,
      coachId: coachFootballId,
      sport: "Football",
      closedSessionIds: footballSessions,
      presentCount: 4,
      scores: [5, 5],
    });

    // 1) Auto-select with 6 Ready Cricket players -> Top 5, 6th excluded, Dev(0) ahead of NoScore Ready
    setSession({
      userId: coachCricketUserId.toString(),
      email: "c.cricket@gba.com",
      name: "Cricket Coach",
      role: "COACH",
      academyId: academyId.toString(),
      coachId: coachCricketId.toString(),
      sport: "Cricket",
    });

    const resSix = await apiCreateSquad(
      new Request("http://localhost/api/trial-squad", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sport: "Cricket", trialDate: "2026-12-10" }),
      })
    );
    expect(resSix.status).toBe(201);
    const sixJson = await resSix.json();
    expect(sixJson.actualCount).toBe(5);
    expect(sixJson.isShort).toBe(false);
    expect(sixJson.squad.isManuallyModified).toBe(false);
    expect(sixJson.squad.autoSelectedPlayers.map((s: any) => s.playerName)).toEqual([
      "Arjun",
      "Rahul",
      "Kabir",
      "Vikram",
      "Dev",
    ]);
    expect(sixJson.squad.selectedPlayers.map((s: any) => s.playerName)).toEqual([
      "Arjun",
      "Rahul",
      "Kabir",
      "Vikram",
      "Dev",
    ]);

    const squadId = sixJson.squad.id;

    // 2) Manual editing: Remove Dev (#5) and Add NoScore Ready (#6 ranked below top 5)
    const rmRes = await apiPatchSquad(
      new Request(`http://localhost/api/trial-squad/${squadId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "REMOVE", playerId: pDev.id }),
      }),
      { params: Promise.resolve({ id: squadId }) }
    );
    expect(rmRes.status).toBe(200);
    const rmJson = await rmRes.json();
    expect(rmJson.actualCount).toBe(4);
    expect(rmJson.isShort).toBe(true);
    expect(rmJson.squad.isManuallyModified).toBe(true);
    expect(rmJson.squad.autoSelectedPlayers).toHaveLength(5);

    const addBelowTop5Res = await apiPatchSquad(
      new Request(`http://localhost/api/trial-squad/${squadId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "ADD", playerId: pNoScore.id }),
      }),
      { params: Promise.resolve({ id: squadId }) }
    );
    expect(addBelowTop5Res.status).toBe(200);
    const addJson = await addBelowTop5Res.json();
    expect(addJson.actualCount).toBe(5);
    expect(addJson.squad.isManuallyModified).toBe(true);
    expect(addJson.squad.selectedPlayers.some((p: any) => p.playerId === pNoScore.id)).toBe(true);
    // Initial autoSelectedPlayers MUST remain intact
    expect(addJson.squad.autoSelectedPlayers.map((p: any) => p.playerName)).toEqual([
      "Arjun",
      "Rahul",
      "Kabir",
      "Vikram",
      "Dev",
    ]);

    // 3) Reject adding 6th player, Not Ready player, and wrong-sport player
    const sixthRes = await apiPatchSquad(
      new Request(`http://localhost/api/trial-squad/${squadId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "ADD", playerId: pDev.id }),
      }),
      { params: Promise.resolve({ id: squadId }) }
    );
    expect(sixthRes.status).toBe(400);

    const notReadyRes = await apiPatchSquad(
      new Request(`http://localhost/api/trial-squad/${squadId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "REPLACE",
          replacePlayerId: pNoScore.id,
          playerId: pLowAttend.id,
        }),
      }),
      { params: Promise.resolve({ id: squadId }) }
    );
    expect(notReadyRes.status).toBe(400);

    const wrongSportRes = await apiPatchSquad(
      new Request(`http://localhost/api/trial-squad/${squadId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "REPLACE",
          replacePlayerId: pNoScore.id,
          playerId: fLeo.id,
        }),
      }),
      { params: Promise.resolve({ id: squadId }) }
    );
    expect(wrongSportRes.status).toBe(403);

    // 4) Manual changes survive GET /api/trial-squad refresh without silent overwrite
    const getAfterRefresh = await apiGetSquad(
      new Request(`http://localhost/api/trial-squad/${squadId}`),
      { params: Promise.resolve({ id: squadId }) }
    );
    const refreshJson = await getAfterRefresh.json();
    expect(refreshJson.squad.isManuallyModified).toBe(true);
    expect(refreshJson.squad.selectedPlayers.some((p: any) => p.playerId === pNoScore.id)).toBe(true);
    expect(refreshJson.squad.selectedPlayers.some((p: any) => p.playerId === pDev.id)).toBe(false);

    // 5) Lock and reject any change after lock
    const lockRes = await apiLockSquad(
      new Request(`http://localhost/api/trial-squad/${squadId}/lock`, { method: "POST" }),
      { params: Promise.resolve({ id: squadId }) }
    );
    expect(lockRes.status).toBe(200);
    expect((await lockRes.json()).squad.status).toBe("LOCKED");

    const postLockEdit = await apiPatchSquad(
      new Request(`http://localhost/api/trial-squad/${squadId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "REMOVE", playerId: pNoScore.id }),
      }),
      { params: Promise.resolve({ id: squadId }) }
    );
    expect(postLockEdit.status).toBe(403);

    // 6) Exact 5 Ready test: retire NoScore -> remaining 5 Ready in Cricket selected completely on Dec 12
    store.players.find((p) => p._id.toString() === pNoScore.id).status = "DEACTIVATED";
    const exact5 = await createTrialSquad({
      academyId: academyId.toString(),
      coachId: coachCricketId.toString(),
      actorUserId: coachCricketUserId.toString(),
      sport: "Cricket",
      trialDate: "2026-12-12",
    });
    expect(exact5.actualCount).toBe(5);
    expect(exact5.isShort).toBe(false);

    // 7) Four Ready test: retire Dev too -> remaining 4 Ready selected and marked SHORT on Dec 13
    store.players.find((p) => p._id.toString() === pDev.id).status = "DEACTIVATED";
    const short4 = await createTrialSquad({
      academyId: academyId.toString(),
      coachId: coachCricketId.toString(),
      actorUserId: coachCricketUserId.toString(),
      sport: "Cricket",
      trialDate: "2026-12-13",
    });
    expect(short4.actualCount).toBe(4);
    expect(short4.isShort).toBe(true);
    expect(short4.message).toMatch(/4 of 5/i);
  });

  it("supports multi-sport player registration across coaches, separate sport averages, one-sport-per-day, and concurrent race protection", async () => {
    const cricketSessions = createClosedSessions(coachCricketId, "Cricket", [
      "2026-11-01",
      "2026-11-02",
      "2026-11-03",
      "2026-11-04",
    ]);
    const footballSessions = createClosedSessions(coachFootballId, "Football", [
      "2026-11-01",
      "2026-11-02",
      "2026-11-03",
      "2026-11-04",
    ]);
    const basketballSessions = createClosedSessions(coachBasketballId, "Basketball", [
      "2026-11-01",
      "2026-11-02",
      "2026-11-03",
      "2026-11-04",
    ]);

    // Register Rahul for Cricket, Football, and Basketball under 3 different coaches
    setSession({
      userId: coachCricketUserId.toString(),
      email: "c@gba.com",
      name: "C Coach",
      role: "COACH",
      academyId: academyId.toString(),
      coachId: coachCricketId.toString(),
      sport: "Cricket",
    });
    const rCricketRes = await apiCreatePlayer(
      new Request("http://localhost/api/players", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Rahul",
          dateOfBirth: "2008-05-15",
          gender: "MALE",
          sport: "Cricket",
          position: "Batsman",
          coachId: "self",
          enrollmentDate: "2026-10-01",
          contact: { email: "rahul@gba.com" },
        }),
      })
    );
    expect(rCricketRes.status).toBe(201);
    const rCricket = (await rCricketRes.json()).player;

    // Football coach enrolls same Rahul (via email link)
    setSession({
      userId: coachFootballUserId.toString(),
      email: "f@gba.com",
      name: "F Coach",
      role: "COACH",
      academyId: academyId.toString(),
      coachId: coachFootballId.toString(),
      sport: "Football",
    });
    const enrollable = await listEnrollableAthletes(academyId.toString(), "Football");
    expect(enrollable.some((a) => a.name === "Rahul" && a.enrolledSports.includes("Cricket"))).toBe(true);

    const rFootballRes = await apiCreatePlayer(
      new Request("http://localhost/api/players", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Rahul",
          dateOfBirth: "2008-05-15",
          gender: "MALE",
          sport: "Football",
          position: "Midfielder",
          coachId: "self",
          enrollmentDate: "2026-10-01",
          contact: { email: "rahul@gba.com" },
        }),
      })
    );
    expect(rFootballRes.status).toBe(201);
    const rFootball = (await rFootballRes.json()).player;

    // Basketball coach enrolls same Rahul (via existingPlayerId)
    setSession({
      userId: coachBasketballUserId.toString(),
      email: "b@gba.com",
      name: "B Coach",
      role: "COACH",
      academyId: academyId.toString(),
      coachId: coachBasketballId.toString(),
      sport: "Basketball",
    });
    const rBasketballRes = await apiCreatePlayer(
      new Request("http://localhost/api/players", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Rahul",
          dateOfBirth: "2008-05-15",
          gender: "MALE",
          sport: "Basketball",
          position: "Guard",
          coachId: "self",
          enrollmentDate: "2026-10-01",
          existingPlayerId: rCricket.id,
        }),
      })
    );
    expect(rBasketballRes.status).toBe(201);
    const rBasketball = (await rBasketballRes.json()).player;

    expect(rCricket.athleteKey).toBe(rFootball.athleteKey);
    expect(rCricket.athleteKey).toBe(rBasketball.athleteKey);

    // Coach sport isolation check on GET /api/players
    const bList = await apiListPlayers(new Request("http://localhost/api/players?sport=Cricket"));
    expect(bList.status).toBe(403);

    // Seed distinct sport averages for Rahul: Cricket=75, Football=2, Basketball=20
    await seedReadyMetrics({
      playerId: rCricket.id,
      coachId: coachCricketId,
      sport: "Cricket",
      closedSessionIds: cricketSessions,
      presentCount: 4,
      scores: [60, 90], // avg 75
    });
    await seedReadyMetrics({
      playerId: rFootball.id,
      coachId: coachFootballId,
      sport: "Football",
      closedSessionIds: footballSessions,
      presentCount: 3,
      scores: [1, 3], // avg 2
    });
    await seedReadyMetrics({
      playerId: rBasketball.id,
      coachId: coachBasketballId,
      sport: "Basketball",
      closedSessionIds: basketballSessions,
      presentCount: 4,
      scores: [15, 25], // avg 20
    });

    // Cricket coach creates Cricket squad on 2026-12-10 -> picks Rahul for Cricket
    setSession({
      userId: coachCricketUserId.toString(),
      email: "c@gba.com",
      name: "C Coach",
      role: "COACH",
      academyId: academyId.toString(),
      coachId: coachCricketId.toString(),
      sport: "Cricket",
    });
    const cricketDec10 = await apiCreateSquad(
      new Request("http://localhost/api/trial-squad", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sport: "Cricket", trialDate: "2026-12-10" }),
      })
    );
    expect(cricketDec10.status).toBe(201);

    // Football coach tries to explicitly add Rahul (his OWN Football profile rFootball.id!) on 2026-12-10 -> REFUSED (409)!
    setSession({
      userId: coachFootballUserId.toString(),
      email: "f@gba.com",
      name: "F Coach",
      role: "COACH",
      academyId: academyId.toString(),
      coachId: coachFootballId.toString(),
      sport: "Football",
    });
    const footballSameDay = await apiCreateSquad(
      new Request("http://localhost/api/trial-squad", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sport: "Football",
          trialDate: "2026-12-10",
          playerIds: [rFootball.id],
        }),
      })
    );
    expect(footballSameDay.status).toBe(409);
    const conflictJson = await footballSameDay.json();
    expect(conflictJson.error).toMatch(/already participating in Cricket on 2026-12-10/i);

    // Football coach creates Football squad on NEXT day (2026-12-11) -> ALLOWED!
    const footballNextDay = await apiCreateSquad(
      new Request("http://localhost/api/trial-squad", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sport: "Football",
          trialDate: "2026-12-11",
          playerIds: [rFootball.id],
        }),
      })
    );
    expect(footballNextDay.status).toBe(201);

    // Verify Rahul's player portal returns ALL enrolled sports with separate non-mixed averages!
    const rahulUser = store.users.find((u) => u.email === "rahul@gba.com")!;
    setSession({
      userId: rahulUser._id.toString(),
      email: "rahul@gba.com",
      name: "Rahul",
      role: "PLAYER",
      academyId: academyId.toString(),
      playerId: rCricket.id,
      sport: "Cricket",
    });
    const myResultRes = await apiMyResult(new Request("http://localhost/api/trial-squad/my-result"));
    expect(myResultRes.status).toBe(200);
    const myResultJson = await myResultRes.json();
    expect(myResultJson.sportProfiles).toHaveLength(3);
    expect(myResultJson.sportProfiles.find((s: any) => s.sport === "Cricket")?.averageScore).toBe(75);
    expect(myResultJson.sportProfiles.find((s: any) => s.sport === "Football")?.averageScore).toBe(2);
    expect(myResultJson.sportProfiles.find((s: any) => s.sport === "Basketball")?.averageScore).toBe(20);

    // Concurrent race condition test on 2026-12-15:
    // Football Coach & Basketball Coach simultaneously try to add Rahul (different playerIds, same athleteKey)
    store.raceBarrier = { count: 0 };
    const [raceFootball, raceBasketball] = await Promise.allSettled([
      createTrialSquad({
        academyId: academyId.toString(),
        coachId: coachFootballId.toString(),
        actorUserId: coachFootballUserId.toString(),
        sport: "Football",
        trialDate: "2026-12-15",
        playerIds: [rFootball.id],
      }),
      createTrialSquad({
        academyId: academyId.toString(),
        coachId: coachBasketballId.toString(),
        actorUserId: coachBasketballUserId.toString(),
        sport: "Basketball",
        trialDate: "2026-12-15",
        playerIds: [rBasketball.id],
      }),
    ]);
    store.raceBarrier = null;

    const fulfilled = [raceFootball, raceBasketball].filter((r) => r.status === "fulfilled");
    const rejected = [raceFootball, raceBasketball].filter((r) => r.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason.message).toMatch(
      /simultaneously assigned|already participating/i
    );
  });

  it("allows Ready player absent on trial date into Trial Squad while strictly preserving Phase 1 session-close & match-absence refusal", async () => {
    // Seed 4 prior closed Cricket sessions (100% present) + 2 matches for Rahul and Arjun
    const priorSessions = createClosedSessions(coachCricketId, "Cricket", [
      "2026-12-01",
      "2026-12-02",
      "2026-12-03",
      "2026-12-04",
    ]);

    const rahul = await createPlayer({
      academyId: academyId.toString(),
      coachId: coachCricketId.toString(),
      name: "Rahul",
      dateOfBirth: "2008-05-15",
      sport: "Cricket",
      position: "All-Rounder",
      enrollmentDate: "2026-11-01",
    });
    const arjun = await createPlayer({
      academyId: academyId.toString(),
      coachId: coachCricketId.toString(),
      name: "Arjun",
      dateOfBirth: "2008-05-15",
      sport: "Cricket",
      position: "Bowler",
      enrollmentDate: "2026-11-01",
    });

    await seedReadyMetrics({
      playerId: rahul.id,
      coachId: coachCricketId,
      sport: "Cricket",
      closedSessionIds: priorSessions,
      presentCount: 4,
      scores: [80, 90],
    });
    await seedReadyMetrics({
      playerId: arjun.id,
      coachId: coachCricketId,
      sport: "Cricket",
      closedSessionIds: priorSessions,
      presentCount: 4,
      scores: [50, 60],
    });

    // Phase 1 workflow on trial date 2026-12-10:
    // Open session -> mark Rahul ABSENT and Arjun PRESENT -> Close session
    setSession({
      userId: coachCricketUserId.toString(),
      email: "c@gba.com",
      name: "Cricket Coach",
      role: "COACH",
      academyId: academyId.toString(),
      coachId: coachCricketId.toString(),
      sport: "Cricket",
    });

    const dec10Session = await createPracticeSession(
      {
        academyId: academyId.toString(),
        coachId: coachCricketId.toString(),
        sport: "Cricket",
        date: "2026-12-10",
        title: "Morning Nets Dec 10",
      },
      "Cricket"
    );
    const dec10SessionId = dec10Session._id.toString();

    const attSaveRes = await apiSaveAttendance(
      new Request(`http://localhost/api/sessions/${dec10SessionId}/attendance`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          records: [
            { playerId: rahul.id, status: "ABSENT" },
            { playerId: arjun.id, status: "PRESENT" },
          ],
        }),
      }),
      { params: Promise.resolve({ id: dec10SessionId }) }
    );
    expect(attSaveRes.status).toBe(200);

    const closeRes = await apiCloseSession(
      new Request(`http://localhost/api/sessions/${dec10SessionId}/close`, { method: "POST" }),
      { params: Promise.resolve({ id: dec10SessionId }) }
    );
    expect(closeRes.status).toBe(200);
    expect((await closeRes.json()).session.status).toBe("CLOSED");

    // Closed session stays closed: attendance edits MUST be rejected (403) & re-closing rejected (409)
    const editClosedRes = await apiSaveAttendance(
      new Request(`http://localhost/api/sessions/${dec10SessionId}/attendance`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          records: [{ playerId: rahul.id, status: "PRESENT" }],
        }),
      }),
      { params: Promise.resolve({ id: dec10SessionId }) }
    );
    expect(editClosedRes.status).toBe(403);

    const reCloseRes = await apiCloseSession(
      new Request(`http://localhost/api/sessions/${dec10SessionId}/close`, { method: "POST" }),
      { params: Promise.resolve({ id: dec10SessionId }) }
    );
    expect(reCloseRes.status).toBe(409);

    // Phase 1 Match rule: Rahul (ABSENT in Dec 10 session) MUST be refused on match linked to Dec 10 session!
    const absentMatchRes = await apiCreateMatch(
      new Request("http://localhost/api/matches", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          coachId: coachCricketId.toString(),
          sessionId: dec10SessionId,
          date: "2026-12-10",
          sport: "Cricket",
          opponentName: "City XI",
          academyTeamScore: 180,
          opponentScore: 150,
          result: "WON",
          participants: [
            { playerId: rahul.id, score: 50 },
            { playerId: arjun.id, score: 30 },
          ],
        }),
      })
    );
    expect(absentMatchRes.status).toBe(400);
    expect((await absentMatchRes.json()).error).toMatch(/marked ABSENT.*strictly forbidden/i);

    // Present player (Arjun) IS allowed on the match
    const presentMatchRes = await apiCreateMatch(
      new Request("http://localhost/api/matches", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          coachId: coachCricketId.toString(),
          sessionId: dec10SessionId,
          date: "2026-12-10",
          sport: "Cricket",
          opponentName: "City XI",
          academyTeamScore: 180,
          opponentScore: 150,
          result: "WON",
          participants: [{ playerId: arjun.id, score: 30 }],
        }),
      })
    );
    expect(presentMatchRes.status).toBe(201);

    // Trial Squad rule: Rahul has 4/5 = 80% attendance + 2 matches -> READY despite Dec 10 absence!
    // Must still be selectable for the 2026-12-10 Cricket trial squad!
    const squadOnAbsentDay = await apiCreateSquad(
      new Request("http://localhost/api/trial-squad", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sport: "Cricket", trialDate: "2026-12-10" }),
      })
    );
    expect(squadOnAbsentDay.status).toBe(201);
    const squadJson = await squadOnAbsentDay.json();
    expect(squadJson.squad.selectedPlayers.some((p: any) => p.playerId === rahul.id)).toBe(true);
    expect(squadJson.squad.selectedPlayers[0].playerId).toBe(rahul.id); // Higher avg (85 vs 48.33)
  });
});

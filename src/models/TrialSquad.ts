import mongoose, { Schema, Document, Model } from "mongoose";
import { TrialSquadStatus } from "@/types";

export interface ITrialSquadPlayerSubdoc {
  playerId: mongoose.Types.ObjectId;
  athleteKey?: string;
  playerCode: string;
  playerName: string;
  position: string;
  attendancePercentage: number;
  matchesPlayed: number;
  averageScore: number | null;
  hasRecordedScore: boolean;
  rank: number;
  selectedManually: boolean;
  selectedAt: Date;
}

export interface ITrialSquadDocument extends Document {
  academyId: mongoose.Types.ObjectId;
  coachId: mongoose.Types.ObjectId;
  sport: string;
  trialDate: Date; // Normalized to UTC 00:00:00.000Z (YYYY-MM-DD)
  title?: string;
  autoSelectedPlayers: ITrialSquadPlayerSubdoc[];
  selectedPlayers: ITrialSquadPlayerSubdoc[];
  isManuallyModified: boolean;
  status: TrialSquadStatus;
  requiredCount: number;
  actualCount: number;
  isShort: boolean;
  shortageReason?: string;
  lockedAt?: Date | null;
  lockedBy?: mongoose.Types.ObjectId | null;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}

const TrialSquadPlayerSchema = new Schema<ITrialSquadPlayerSubdoc>(
  {
    playerId: { type: Schema.Types.ObjectId, ref: "Player", required: true },
    athleteKey: { type: String, trim: true },
    playerCode: { type: String, required: true, trim: true, uppercase: true },
    playerName: { type: String, required: true, trim: true },
    position: { type: String, required: true, trim: true },
    attendancePercentage: { type: Number, required: true, min: 0, max: 100 },
    matchesPlayed: { type: Number, required: true, min: 0 },
    averageScore: { type: Number, default: null },
    hasRecordedScore: { type: Boolean, required: true, default: false },
    rank: { type: Number, required: true, min: 1 },
    selectedManually: { type: Boolean, required: true, default: false },
    selectedAt: { type: Date, required: true, default: Date.now },
  },
  { _id: false }
);

const TrialSquadSchema = new Schema<ITrialSquadDocument>(
  {
    academyId: { type: Schema.Types.ObjectId, ref: "Academy", required: true },
    coachId: { type: Schema.Types.ObjectId, ref: "Coach", required: true },
    sport: { type: String, required: true, trim: true },
    trialDate: { type: Date, required: true },
    title: { type: String, default: "", trim: true },
    autoSelectedPlayers: {
      type: [TrialSquadPlayerSchema],
      default: [],
      validate: {
        validator: function (arr: ITrialSquadPlayerSubdoc[]) {
          return arr.length <= 5;
        },
        message: "Auto-selected trial squad cannot have more than 5 players.",
      },
    },
    selectedPlayers: {
      type: [TrialSquadPlayerSchema],
      default: [],
      validate: {
        validator: function (arr: ITrialSquadPlayerSubdoc[]) {
          return arr.length <= 5;
        },
        message: "A trial squad cannot have more than 5 players.",
      },
    },
    isManuallyModified: { type: Boolean, required: true, default: false },
    status: {
      type: String,
      enum: ["DRAFT", "LOCKED"],
      default: "DRAFT",
      required: true,
    },
    requiredCount: { type: Number, required: true, default: 5, min: 1, max: 5 },
    actualCount: { type: Number, required: true, default: 0, min: 0, max: 5 },
    isShort: { type: Boolean, required: true, default: false },
    shortageReason: { type: String, default: "" },
    lockedAt: { type: Date, default: null },
    lockedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
    version: { type: Number, required: true, default: 0 },
  },
  {
    timestamps: true,
  }
);

/**
 * DB-level enforcement of Business Rule 4:
 * A player may belong to only one TrialSquad on a particular date, regardless of sport.
 * Partial filter ensures empty short squads (selectedPlayers: []) never collide on undefined keys.
 */
TrialSquadSchema.index(
  { trialDate: 1, "selectedPlayers.playerId": 1 },
  {
    unique: true,
    partialFilterExpression: { "selectedPlayers.playerId": { $exists: true } },
  }
);

/**
 * DB-level concurrency-safe enforcement across multi-sport player profiles:
 * An athlete (identified by canonical athleteKey across all sport profiles) may participate in only
 * one TrialSquad on a particular date across the entire academy.
 */
TrialSquadSchema.index(
  { academyId: 1, trialDate: 1, "selectedPlayers.athleteKey": 1 },
  {
    unique: true,
    partialFilterExpression: { "selectedPlayers.athleteKey": { $exists: true } },
  }
);

TrialSquadSchema.index({ academyId: 1, sport: 1, trialDate: -1 });
TrialSquadSchema.index({ academyId: 1, coachId: 1, trialDate: -1 });
TrialSquadSchema.index({ academyId: 1, status: 1 });

export const TrialSquad: Model<ITrialSquadDocument> =
  mongoose.models.TrialSquad ||
  mongoose.model<ITrialSquadDocument>("TrialSquad", TrialSquadSchema);

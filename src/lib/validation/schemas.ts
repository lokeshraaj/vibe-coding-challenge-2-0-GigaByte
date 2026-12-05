import { z } from "zod";
import { validateAndNormalizePhone } from "./phone";

export const locationSchema = z.object({
  address: z.string().optional(),
  city: z.string().min(2, "City is required"),
  state: z.string().min(2, "State is required"),
  country: z.string().min(2, "Country is required"),
  postalCode: z.string().optional(),
});

/**
 * Validates and transforms a required contact phone number into normalized E.164 format.
 * Rejects arbitrary text, alphabetic letters, and numbers with invalid digit counts.
 */
export const contactPhoneSchema = z
  .string({ required_error: "Contact phone number is required" })
  .min(1, "Contact phone number is required")
  .transform((val) => val.trim())
  .superRefine((val, ctx) => {
    const res = validateAndNormalizePhone(val);
    if (!res.isValid) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: res.error || "Invalid contact phone number.",
      });
    }
  })
  .transform((val) => {
    const res = validateAndNormalizePhone(val);
    return res.e164 || val;
  });

/**
 * Validates an optional phone number. Allows empty strings/undefined,
 * but if provided, must be a valid phone number and transforms to E.164.
 */
export const optionalPhoneSchema = z
  .string()
  .optional()
  .or(z.literal(""))
  .transform((val) => {
    if (!val) return undefined;
    const trimmed = val.trim();
    return trimmed ? trimmed : undefined;
  })
  .superRefine((val, ctx) => {
    if (!val) return;
    const res = validateAndNormalizePhone(val);
    if (!res.isValid) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: res.error || "Invalid phone number.",
      });
    }
  })
  .transform((val) => {
    if (!val) return undefined;
    const res = validateAndNormalizePhone(val);
    return res.e164 || val;
  });

export const academyRegisterSchema = z.object({
  academyName: z.string().min(2, "Academy name must be at least 2 characters").max(100),
  description: z.string().max(1000).optional(),
  city: z.string().min(2, "City is required"),
  state: z.string().min(2, "State is required"),
  country: z.string().min(2, "Country is required"),
  address: z.string().optional(),
  contactEmail: z.string().email("Invalid academy contact email"),
  contactPhone: contactPhoneSchema,
  ownerName: z.string().min(2, "Owner name must be at least 2 characters"),
  ownerEmail: z.string().email("Invalid owner email address"),
  password: z
    .string()
    .min(8, "Password must be at least 8 characters")
    .regex(/[A-Z]/, "Password must contain at least one uppercase letter")
    .regex(/[a-z]/, "Password must contain at least one lowercase letter")
    .regex(/[0-9]/, "Password must contain at least one number"),
});

export const loginSchema = z
  .object({
    academyCode: z.string().optional(),
    email: z.string().optional(),
    identifier: z.string().optional(),
    password: z.string().min(1, "Password is required"),
  })
  .refine(
    (data) => Boolean((data.email && data.email.trim()) || (data.identifier && data.identifier.trim())),
    {
      message: "Email or ATHLIX ID is required",
      path: ["email"],
    }
  );

export const coachInviteSchema = z.object({
  name: z.string().min(2, "Coach name must be at least 2 characters"),
  email: z.string().email("Valid email required"),
  phone: optionalPhoneSchema,
  sport: z.string().min(2, "Sport is required"),
  specialization: z.string().optional(),
  experienceYears: z.coerce.number().min(0).default(0),
  bio: z.string().optional(),
});

export const verifyAcademyCodeSchema = z.object({
  academyCode: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{2}\d{4}$/, "Academy Code must follow format SSNNNN (e.g. JH0001)"),
});

export const verifyIdSchema = z.object({
  academyCode: z.string().trim().toUpperCase().optional(),
  athlixId: z.string().min(5, "Valid ATHLIX ID is required").trim().toUpperCase(),
  role: z.enum(["COACH", "PLAYER", "SCOUT"]),
});

export const verifyOtpSchema = z.object({
  academyCode: z.string().optional(),
  athlixId: z.string().min(5).trim().toUpperCase(),
  otp: z
    .string()
    .length(6, "OTP must be exactly 6 digits")
    .regex(/^\d+$/, "OTP must contain only numbers"),
});

export const resendOtpSchema = z.object({
  academyCode: z.string().optional(),
  athlixId: z.string().min(5).trim().toUpperCase(),
});

export const setPasswordSchema = z
  .object({
    activationToken: z.string().min(1, "Activation token is required"),
    password: z
      .string()
      .min(8, "Password must be at least 8 characters")
      .regex(/[A-Z]/, "Password must contain at least one uppercase letter")
      .regex(/[a-z]/, "Password must contain at least one lowercase letter")
      .regex(/[0-9]/, "Password must contain at least one number"),
    confirmPassword: z.string().min(1, "Please confirm your password"),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: "Passwords do not match",
    path: ["confirmPassword"],
  });

export const forgotPasswordInitiateSchema = z.object({
  academyCode: z.string().trim().toUpperCase().optional(),
  identifier: z.string().min(3, "Identifier (ID or Email) is required").trim(),
});

export const forgotPasswordVerifySchema = z.object({
  challengeId: z.string().min(1, "Challenge ID is required"),
  otp: z
    .string()
    .length(6, "OTP must be exactly 6 digits")
    .regex(/^\d+$/, "OTP must contain only numbers"),
});

export const forgotPasswordResetSchema = z
  .object({
    resetToken: z.string().min(1, "Reset token is required"),
    password: z
      .string()
      .min(8, "Password must be at least 8 characters")
      .regex(/[A-Z]/, "Password must contain at least one uppercase letter")
      .regex(/[a-z]/, "Password must contain at least one lowercase letter")
      .regex(/[0-9]/, "Password must contain at least one number"),
    confirmPassword: z.string().min(1, "Please confirm your password"),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: "Passwords do not match",
    path: ["confirmPassword"],
  });

export const scoutInviteSchema = z.object({
  name: z.string().min(2, "Scout name must be at least 2 characters"),
  email: z.string().email("Valid email required"),
  assignedCoachId: z.string().min(1, "Assigned coach is required"),
  organization: z.string().optional(),
  experienceYears: z.coerce.number().min(0).default(0),
});

export const playerSchema = z.object({
  name: z.string().min(2, "Player name must be at least 2 characters"),
  dateOfBirth: z.string().refine((val) => !isNaN(Date.parse(val)), "Invalid date of birth"),
  gender: z.enum(["MALE", "FEMALE", "OTHER"]).default("MALE"),
  sport: z.string().min(2, "Sport is required"),
  position: z.string().min(2, "Position is required"),
  coachId: z.string().min(1, "Coach is required"),
  enrollmentDate: z.string().refine((val) => !isNaN(Date.parse(val)), "Invalid enrollment date"),
  existingPlayerId: z.string().min(1).optional(),
  existingPlayerCode: z.string().min(1).optional(),
  photoUrl: z.string().url().optional().or(z.literal("")),
  contact: z
    .object({
      phone: optionalPhoneSchema,
      email: z.string().email().optional().or(z.literal("")),
      emergencyContactName: z.string().optional(),
      emergencyContactPhone: optionalPhoneSchema,
    })
    .optional(),
  createLoginAccount: z.boolean().default(false),
  accountPassword: z.string().min(8).optional(),
});

export const sessionCreateSchema = z.object({
  coachId: z.string().min(1, "Coach ID is required"),
  sport: z.string().min(2, "Sport is required"),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Date must be YYYY-MM-DD"),
  title: z.string().optional(),
  timeSlot: z
    .object({
      startTime: z.string(),
      endTime: z.string(),
    })
    .optional(),
});

export const attendanceRecordItemSchema = z.object({
  playerId: z.string().min(1, "Player ID is required"),
  status: z.enum(["PRESENT", "ABSENT"]),
  notes: z.string().max(200).optional(),
});

export const attendanceBatchSchema = z.object({
  sessionId: z.string().min(1, "Session ID is required"),
  records: z.array(attendanceRecordItemSchema).min(1, "At least one attendance record is required"),
});

export const sessionCloseSchema = z.object({
  sessionId: z.string().min(1, "Session ID is required"),
});

export const matchParticipantSchema = z.object({
  playerId: z.string().min(1, "Player ID is required"),
  score: z.coerce.number().min(0, "Score cannot be negative"),
  minutesPlayed: z.coerce.number().min(0).optional(),
  performanceNotes: z.string().max(500).optional(),
});

export const matchCreateSchema = z.object({
  coachId: z.string().min(1, "Coach ID is required"),
  sessionId: z.string().min(1, "Linked practice session ID is required"),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Date must be in format YYYY-MM-DD"),
  sport: z.string().min(2, "Sport is required"),
  opponentName: z.string().min(2, "Opponent name must be at least 2 characters"),
  venue: z.string().optional(),
  scoreLabel: z.string().default("Score"),
  academyTeamScore: z.coerce.number().min(0),
  opponentScore: z.coerce.number().min(0),
  result: z.enum(["WON", "LOST", "DRAW", "ABANDONED"]).default("WON"),
  notes: z.string().optional(),
  participants: z.array(matchParticipantSchema).min(1, "Match must have at least one participating player"),
});

// Semantic & backward-compatibility aliases
export const matchSchema = matchCreateSchema;
export const sessionSchema = sessionCreateSchema;
export const batchAttendanceSchema = attendanceBatchSchema;
export const attendanceItemSchema = attendanceRecordItemSchema;

export const trialSquadDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Trial date must be in format YYYY-MM-DD")
  .refine((val) => {
    const d = new Date(`${val}T00:00:00.000Z`);
    return !isNaN(d.getTime()) && d.toISOString().startsWith(val);
  }, "Trial date is not a valid calendar date");

export const trialSquadCreateSchema = z.object({
  sport: z.string().min(2, "Sport is required").max(60).optional(),
  trialDate: trialSquadDateSchema,
  title: z.string().max(120).optional(),
  playerIds: z
    .array(z.string().min(1))
    .max(5, "A trial squad can contain a maximum of 5 players")
    .optional(),
});

export const trialSquadUpdateSchema = z
  .object({
    action: z.enum(["SET", "ADD", "REMOVE", "REPLACE", "AUTO_SELECT"]).default("SET"),
    title: z.string().max(120).optional(),
    playerIds: z
      .array(z.string().min(1))
      .max(5, "A trial squad can contain a maximum of 5 players")
      .optional(),
    playerId: z.string().min(1).optional(),
    replacePlayerId: z.string().min(1).optional(),
    expectedVersion: z.number().int().min(0).optional(),
  })
  .superRefine((data, ctx) => {
    if (data.action === "SET" && data.playerIds === undefined && data.title === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Provide playerIds or title to update the draft trial squad",
      });
    }
    if ((data.action === "ADD" || data.action === "REMOVE") && !data.playerId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `playerId is required for ${data.action} action`,
      });
    }
    if (data.action === "REPLACE" && (!data.playerId || !data.replacePlayerId)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Both replacePlayerId and playerId are required for REPLACE action",
      });
    }
  });

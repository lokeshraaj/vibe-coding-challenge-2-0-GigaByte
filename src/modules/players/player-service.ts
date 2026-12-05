import mongoose from "mongoose";
import { Player, Coach, User, Academy, AuditLog, resolveAthleteKey } from "@/models";
import { calculateAge } from "@/lib/utils";
import { generateAthlixId } from "@/lib/id-generator";
import { sendPlayerNotificationEmail } from "@/lib/email/brevo";
import { ConflictError, NotFoundError, ForbiddenError, BadRequestError } from "@/lib/errors";
import { validateAndNormalizePhone } from "@/lib/validation/phone";

export interface CreatePlayerInput {
  academyId: string;
  coachId: string;
  name: string;
  dateOfBirth: string;
  gender?: "MALE" | "FEMALE" | "OTHER";
  sport: string;
  position: string;
  photoUrl?: string;
  enrollmentDate: string;
  existingPlayerId?: string;
  existingPlayerCode?: string;
  contact?: {
    phone?: string;
    email?: string;
    emergencyContactName?: string;
    emergencyContactPhone?: string;
  };
  createLoginAccount?: boolean;
  accountPassword?: string;
}

export interface PlayerFilterQuery {
  academyId: string;
  coachId?: string;
  sport?: string;
  minAge?: number;
  maxAge?: number;
  search?: string;
  page?: number;
  limit?: number;
  status?: string;
}

export async function createPlayer(input: CreatePlayerInput, actorId?: string) {
  // Verify coach belongs to the same academy
  const coach = await Coach.findOne({
    _id: new mongoose.Types.ObjectId(input.coachId),
    academyId: new mongoose.Types.ObjectId(input.academyId),
  });

  if (!coach) {
    throw new NotFoundError("Assigned coach does not exist in this academy.");
  }

  // Strictly enforce sport-level access control: coach can only enroll players for assigned sport
  if (coach.sport && input.sport.trim().toLowerCase() !== coach.sport.trim().toLowerCase()) {
    throw new ForbiddenError(
      `Coach is assigned to ${coach.sport}. Cannot enroll players in ${input.sport}.`
    );
  }

  const effectiveSport = coach.sport ? coach.sport.trim() : input.sport.trim();

  const academy = await Academy.findById(new mongoose.Types.ObjectId(input.academyId));
  if (!academy) {
    throw new NotFoundError("Academy not found");
  }

  // Generate atomic, collision-free Player ID (e.g. PLCR0001 or PLCR001)
  const playerCode = await generateAthlixId({
    academyId: input.academyId,
    userType: "PLAYER",
    sport: effectiveSport,
  });

  const academyObjId = new mongoose.Types.ObjectId(input.academyId);
  const playerId = new mongoose.Types.ObjectId();
  let userId: mongoose.Types.ObjectId | undefined = undefined;
  let existingUserStatus: string | undefined = undefined;
  let existingSibling: any = null;

  // Support enrolling an existing academy athlete into another sport by ID/Code
  if (input.existingPlayerId) {
    if (!mongoose.Types.ObjectId.isValid(input.existingPlayerId)) {
      throw new BadRequestError("Invalid existingPlayerId.");
    }
    existingSibling = await Player.findOne({
      _id: new mongoose.Types.ObjectId(input.existingPlayerId),
      academyId: academyObjId,
    });
    if (!existingSibling) {
      throw new NotFoundError("Existing athlete record not found in this academy.");
    }
  } else if (input.existingPlayerCode && input.existingPlayerCode.trim()) {
    existingSibling = await Player.findOne({
      academyId: academyObjId,
      playerCode: input.existingPlayerCode.trim().toUpperCase(),
    });
    if (!existingSibling) {
      throw new NotFoundError(
        `Existing athlete code '${input.existingPlayerCode.trim().toUpperCase()}' not found in this academy.`
      );
    }
  }

  const rawEmail =
    input.contact?.email?.trim() || existingSibling?.contact?.email?.trim() || "";
  const hasEmail = Boolean(rawEmail);
  const normalizedEmail = hasEmail ? rawEmail.toLowerCase() : undefined;

  // Validate and normalize contact phone numbers
  let normalizedPhone = "";
  const rawPhone = input.contact?.phone?.trim() || existingSibling?.contact?.phone?.trim() || "";
  if (rawPhone) {
    const phoneCheck = validateAndNormalizePhone(rawPhone);
    if (!phoneCheck.isValid) {
      throw new BadRequestError(phoneCheck.error || "Invalid player contact phone number.");
    }
    normalizedPhone = phoneCheck.e164 || rawPhone;
  }

  let normalizedEmergencyPhone = "";
  const rawEmergencyPhone =
    input.contact?.emergencyContactPhone?.trim() ||
    existingSibling?.contact?.emergencyContactPhone?.trim() ||
    "";
  if (rawEmergencyPhone) {
    const emCheck = validateAndNormalizePhone(rawEmergencyPhone);
    if (!emCheck.isValid) {
      throw new BadRequestError(emCheck.error || "Invalid emergency contact phone number.");
    }
    normalizedEmergencyPhone = emCheck.e164 || rawEmergencyPhone;
  }

  const normalizedContact = {
    ...(existingSibling?.contact || {}),
    ...(input.contact || {}),
    email: normalizedEmail || "",
    phone: normalizedPhone,
    emergencyContactPhone: normalizedEmergencyPhone,
  };

  // Determine canonical athlete identity and support multi-sport participation for the same player
  let athleteGroupId: mongoose.Types.ObjectId = playerId;

  if (hasEmail && normalizedEmail) {
    const existingUser = await User.findOne({ email: normalizedEmail });
    if (existingUser) {
      const sameAcademy =
        existingUser.academyId && existingUser.academyId.toString() === input.academyId;
      if (existingUser.role !== "PLAYER" || !sameAcademy) {
        throw new ConflictError("A user account with this player email already exists.");
      }

      userId = existingUser._id as mongoose.Types.ObjectId;
      existingUserStatus = existingUser.status;

      if (!existingSibling) {
        existingSibling = await Player.findOne({
          academyId: academyObjId,
          userId: existingUser._id,
        }).sort({ createdAt: 1 });
      }
    } else if (!existingSibling) {
      // Also check unactivated player profiles sharing this email in the same academy
      existingSibling = await Player.findOne({
        academyId: academyObjId,
        "contact.email": new RegExp(
          `^${normalizedEmail.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`,
          "i"
        ),
      }).sort({ createdAt: 1 });
    }

    if (!userId && existingSibling?.userId) {
      userId = existingSibling.userId;
      const linkedUser = await User.findById(userId).select("status");
      existingUserStatus = linkedUser?.status;
    }

    if (!userId) {
      userId = new mongoose.Types.ObjectId();
      await User.create({
        _id: userId,
        academyId: academyObjId,
        role: "PLAYER",
        name: (input.name || existingSibling?.name || "Athlete").trim(),
        email: normalizedEmail,
        playerId: existingSibling?._id || playerId,
        status: "PENDING",
        metadata: {
          phone: normalizedPhone,
        },
      });
    }
  } else if (existingSibling?.userId) {
    userId = existingSibling.userId;
    const linkedUser = await User.findById(userId).select("status");
    existingUserStatus = linkedUser?.status;
  }

  if (existingSibling) {
    athleteGroupId = existingSibling.athleteGroupId
      ? (existingSibling.athleteGroupId as mongoose.Types.ObjectId)
      : (existingSibling._id as mongoose.Types.ObjectId);

    // Backfill athleteGroupId on existing sibling profile(s) if missing
    if (!existingSibling.athleteGroupId) {
      await Player.updateOne(
        { _id: existingSibling._id, athleteGroupId: null },
        { $set: { athleteGroupId } }
      );
    }
  }

  // Prevent duplicate enrollment in the SAME sport for the same athlete
  const duplicateConditions: Record<string, unknown>[] = [{ athleteGroupId }];
  if (userId) duplicateConditions.push({ userId });
  if (existingSibling) duplicateConditions.push({ _id: existingSibling._id });

  const sameSportExisting = await Player.findOne({
    academyId: academyObjId,
    sport: new RegExp(`^${effectiveSport.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i"),
    $or: duplicateConditions,
  }).select("playerCode sport");

  if (sameSportExisting) {
    throw new ConflictError(
      `Athlete is already enrolled in ${effectiveSport} (${sameSportExisting.playerCode}).`
    );
  }

  const resolvedAccountStatus = userId
    ? existingUserStatus === "ACTIVE" || existingSibling?.accountStatus === "ACTIVE"
      ? "ACTIVE"
      : "PENDING"
    : "ACTIVE";

  const player = await Player.create({
    _id: playerId,
    academyId: academyObjId,
    coachId: new mongoose.Types.ObjectId(input.coachId),
    userId: userId || null,
    athleteGroupId,
    playerCode: playerCode,
    name: (input.name || existingSibling?.name || "Athlete").trim(),
    dateOfBirth: input.dateOfBirth
      ? new Date(input.dateOfBirth)
      : existingSibling?.dateOfBirth || new Date("2008-01-01"),
    gender: input.gender || existingSibling?.gender || "MALE",
    sport: effectiveSport,
    position: input.position.trim(),
    photoUrl: input.photoUrl || existingSibling?.photoUrl || "",
    enrollmentDate: new Date(input.enrollmentDate),
    contact: normalizedContact,
    accountStatus: resolvedAccountStatus,
    status: "ACTIVE",
    activatedAt: resolvedAccountStatus === "ACTIVE" ? new Date() : null,
  });

  // Ensure atomic athlete ID code is always generated before multi-sport link
  // Record audit log
  try {
    if (actorId) {
      await AuditLog.create({
        academyId: academyObjId,
        actorId: new mongoose.Types.ObjectId(actorId),
        action: "PLAYER_ENROLLED",
        resourceType: "PLAYER",
        resourceId: playerCode,
        details: {
          name: player.name,
          playerCode,
          coachId: input.coachId,
          sport: effectiveSport,
          athleteGroupId: athleteGroupId.toString(),
          isMultiSportLink: Boolean(existingSibling),
        },
      });
    }
  } catch (err) {
    console.error("[AuditLog Error]", err);
  }

  // Send informational notification email via Brevo if email was provided
  if (hasEmail && normalizedEmail) {
    try {
      await sendPlayerNotificationEmail({
        toEmail: normalizedEmail,
        playerName: player.name,
        playerId: playerCode,
        academyName: academy.name,
        academyCode: academy.academyCode || "",
        sport: player.sport,
      });
    } catch (emailErr) {
      console.error("[Brevo Notification Warning] Email delivery failed, ID preserved:", emailErr);
    }
  }

  return {
    id: player._id.toString(),
    playerCode: player.playerCode,
    athleteKey: resolveAthleteKey(player),
    name: player.name,
    sport: player.sport,
    position: player.position,
    age: calculateAge(player.dateOfBirth),
    coachId: player.coachId.toString(),
    status: player.status,
    accountStatus: player.accountStatus,
    hasLoginAccount: Boolean(userId),
  };
}

export async function resendPlayerNotification(academyId: string, playerId: string) {
  const player = await Player.findOne({
    _id: new mongoose.Types.ObjectId(playerId),
    academyId: new mongoose.Types.ObjectId(academyId),
  });

  if (!player || !player.contact?.email) {
    throw new NotFoundError("Player record or email not found");
  }

  const academy = await Academy.findById(new mongoose.Types.ObjectId(academyId));
  if (!academy) {
    throw new NotFoundError("Academy not found");
  }

  await sendPlayerNotificationEmail({
    toEmail: player.contact.email,
    playerName: player.name,
    playerId: player.playerCode,
    academyName: academy.name,
    academyCode: academy.academyCode || "",
    sport: player.sport,
  });

  return { success: true, message: `Notification re-sent to ${player.contact.email}` };
}

export async function listPlayers(filter: PlayerFilterQuery) {
  const query: Record<string, unknown> = {
    academyId: new mongoose.Types.ObjectId(filter.academyId),
  };

  if (filter.coachId) {
    query.coachId = new mongoose.Types.ObjectId(filter.coachId);
  }

  if (filter.sport && filter.sport !== "ALL") {
    query.sport = new RegExp(`^${filter.sport.trim()}$`, "i");
  }

  if (filter.status) {
    query.status = filter.status;
  }

  if (filter.search) {
    query.$or = [
      { name: { $regex: filter.search, $options: "i" } },
      { playerCode: { $regex: filter.search, $options: "i" } },
      { "contact.email": { $regex: filter.search, $options: "i" } },
    ];
  }

  const page = Math.max(1, filter.page || 1);
  const limit = Math.min(100, Math.max(1, filter.limit || 20));
  const skip = (page - 1) * limit;

  const [items, totalCount] = await Promise.all([
    Player.find(query)
      .populate("coachId", "sport specialization userId")
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    Player.countDocuments(query),
  ]);

  // Resolve all enrolled sports per athlete across the academy for multi-sport awareness
  const groupIds = items.map((p) => p.athleteGroupId).filter(Boolean);
  const userIds = items.map((p) => p.userId).filter(Boolean);
  const siblingSportsMap = new Map<string, Set<string>>();

  if (groupIds.length > 0 || userIds.length > 0) {
    const siblingConditions: Record<string, unknown>[] = [];
    if (groupIds.length > 0) siblingConditions.push({ athleteGroupId: { $in: groupIds } });
    if (userIds.length > 0) siblingConditions.push({ userId: { $in: userIds } });

    const siblings = await Player.find({
      academyId: new mongoose.Types.ObjectId(filter.academyId),
      status: "ACTIVE",
      $or: siblingConditions,
    })
      .select("_id athleteGroupId userId sport")
      .lean();

    for (const s of siblings) {
      const key = resolveAthleteKey(s as any);
      if (!siblingSportsMap.has(key)) {
        siblingSportsMap.set(key, new Set<string>());
      }
      siblingSportsMap.get(key)!.add(s.sport);
    }
  }

  const mappedItems = items.map((p) => {
    const athleteKey = resolveAthleteKey(p as any);
    const sportsSet = siblingSportsMap.get(athleteKey);
    const enrolledSports = sportsSet ? Array.from(sportsSet) : [p.sport];

    return {
      id: p._id.toString(),
      playerCode: p.playerCode,
      athleteKey,
      enrolledSports,
      name: p.name,
      dateOfBirth: p.dateOfBirth.toISOString().split("T")[0],
      age: calculateAge(p.dateOfBirth),
      gender: p.gender,
      sport: p.sport,
      position: p.position,
      photoUrl: p.photoUrl,
      enrollmentDate: p.enrollmentDate.toISOString().split("T")[0],
      coachId: p.coachId ? (p.coachId as any)._id?.toString() || p.coachId.toString() : "",
      contact: p.contact,
      status: p.status,
      accountStatus: p.accountStatus || "ACTIVE",
      hasLoginAccount: Boolean(p.userId),
      createdAt: p.createdAt.toISOString(),
    };
  });

  return {
    items: mappedItems,
    pagination: {
      page,
      limit,
      totalCount,
      totalPages: Math.ceil(totalCount / limit),
      hasNextPage: page * limit < totalCount,
      hasPrevPage: page > 1,
    },
  };
}

/**
 * Lists distinct academy athletes not yet enrolled in targetSport so a coach can enroll
 * an existing multi-sport athlete without browsing private performance/attendance metrics.
 */
export async function listEnrollableAthletes(academyId: string, targetSport: string) {
  const academyObjId = new mongoose.Types.ObjectId(academyId);
  const allActive = await Player.find({
    academyId: academyObjId,
    status: "ACTIVE",
  })
    .select("_id athleteGroupId userId playerCode name sport dateOfBirth gender contact.email")
    .sort({ name: 1 })
    .lean();

  const byKey = new Map<
    string,
    {
      id: string;
      playerCode: string;
      athleteKey: string;
      name: string;
      dateOfBirth: string;
      gender: string;
      email: string;
      enrolledSports: string[];
    }
  >();

  for (const p of allActive) {
    const key = resolveAthleteKey(p as any);
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, {
        id: p._id.toString(),
        playerCode: p.playerCode,
        athleteKey: key,
        name: p.name,
        dateOfBirth: p.dateOfBirth.toISOString().split("T")[0],
        gender: p.gender,
        email: p.contact?.email || "",
        enrolledSports: [p.sport],
      });
    } else if (!existing.enrolledSports.includes(p.sport)) {
      existing.enrolledSports.push(p.sport);
      if (!existing.email && p.contact?.email) {
        existing.email = p.contact.email;
      }
    }
  }

  const normalizedTarget = targetSport.trim().toLowerCase();
  return Array.from(byKey.values()).filter(
    (a) => !a.enrolledSports.some((s) => s.trim().toLowerCase() === normalizedTarget)
  );
}

export async function getPlayerById(academyId: string, playerId: string) {
  if (!mongoose.Types.ObjectId.isValid(playerId)) {
    throw new BadRequestError("Invalid player ID.");
  }

  const player = await Player.findOne({
    _id: new mongoose.Types.ObjectId(playerId),
    academyId: new mongoose.Types.ObjectId(academyId),
  }).populate("coachId", "sport specialization userId");

  if (!player) {
    throw new NotFoundError("Athlete not found in this academy");
  }

  return player;
}

export async function updatePlayer(
  academyId: string,
  playerId: string,
  updates: Partial<CreatePlayerInput>,
  coachId?: string,
  coachSport?: string | null
) {
  const query: Record<string, unknown> = {
    _id: new mongoose.Types.ObjectId(playerId),
    academyId: new mongoose.Types.ObjectId(academyId),
  };

  if (coachId) {
    query.coachId = new mongoose.Types.ObjectId(coachId);
  }

  if (coachSport) {
    query.sport = new RegExp(`^${coachSport.trim()}$`, "i");
  }

  const player = await Player.findOne(query);

  if (!player) {
    const existing = await Player.findOne({
      _id: new mongoose.Types.ObjectId(playerId),
      academyId: new mongoose.Types.ObjectId(academyId),
    });
    if (existing) {
      throw new ForbiddenError("Access denied: Athlete belongs to another coach or sport.");
    }
    throw new NotFoundError("Athlete not found in this academy");
  }

  // Sport discipline cannot be modified
  if (updates.sport && updates.sport.trim().toLowerCase() !== player.sport.trim().toLowerCase()) {
    throw new ForbiddenError("Athlete sport discipline is permanent and cannot be modified.");
  }

  if (updates.name) player.name = updates.name.trim();
  if (updates.position) player.position = updates.position.trim();
  if (updates.gender) player.gender = updates.gender;
  if (updates.dateOfBirth) player.dateOfBirth = new Date(updates.dateOfBirth);
  if (updates.contact) {
    player.contact = {
      ...player.contact,
      ...updates.contact,
    };
  }

  await player.save();
  return player;
}

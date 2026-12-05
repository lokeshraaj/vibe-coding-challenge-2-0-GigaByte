import { NextResponse } from "next/server";
import { connectToDatabase } from "@/lib/db/mongodb";
import { requireRole, requireSportAccess, resolveUserSport } from "@/lib/permissions/auth-guard";
import { trialSquadCreateSchema } from "@/lib/validation/schemas";
import {
  createTrialSquad,
  getScoutVisibleSquads,
  listTrialSquads,
} from "@/modules/trial-squad/trial-squad-service";
import { handleApiError, ForbiddenError, ValidationError } from "@/lib/errors";
import { TrialSquadStatus } from "@/types";

export async function GET(req: Request) {
  try {
    const session = await requireRole(
      ["COACH", "ACADEMY_OWNER", "PLATFORM_ADMIN", "SCOUT"],
      req
    );
    await connectToDatabase();

    const { searchParams } = new URL(req.url);
    const requestedSport = searchParams.get("sport") || undefined;
    const trialDate = searchParams.get("trialDate") || undefined;
    const statusParam = searchParams.get("status") || undefined;
    const isPlatformAdmin =
      session.role === "PLATFORM_ADMIN" || session.role === "SUPER_ADMIN";

    let statusFilter: TrialSquadStatus | undefined;
    if (statusParam) {
      if (statusParam !== "DRAFT" && statusParam !== "LOCKED") {
        throw new ValidationError("Status filter must be DRAFT or LOCKED.");
      }
      statusFilter = statusParam;
    }

    const academyId = isPlatformAdmin
      ? searchParams.get("academyId") || session.academyId
      : session.academyId;

    if (!academyId) {
      if (isPlatformAdmin) {
        const squads = await listTrialSquads({
          sport: requestedSport,
          trialDate,
          status: statusFilter,
        });
        return NextResponse.json({ success: true, squads });
      }
      return NextResponse.json({ success: true, squads: [] });
    }

    // Scout authorization & READY-only enforcement
    if (session.role === "SCOUT") {
      const scoutSport = await resolveUserSport(session);
      const scoutResult = await getScoutVisibleSquads({
        academyId,
        role: session.role,
        userId: session.userId,
        requestedSport,
        trialDate,
        status: statusFilter,
        scoutSport,
      });

      return NextResponse.json({
        success: true,
        sport: scoutResult.sport,
        assignedCoachId: scoutResult.assignedCoachId,
        squads: scoutResult.squads,
      });
    }

    // Coach sport & ownership isolation
    let coachId = searchParams.get("coachId") || undefined;
    let effectiveSport = requestedSport;

    if (session.role === "COACH") {
      if (!session.coachId) {
        throw new ForbiddenError("No coach profile associated with this account.");
      }
      coachId = session.coachId;
      const verifiedSport = await requireSportAccess(session, requestedSport);
      effectiveSport = verifiedSport || undefined;
    }

    const squads = await listTrialSquads({
      academyId,
      coachId,
      sport: effectiveSport,
      trialDate,
      status: statusFilter,
    });

    return NextResponse.json({ success: true, squads });
  } catch (error) {
    const { status, body } = handleApiError(error);
    return NextResponse.json(body, { status });
  }
}

export async function POST(req: Request) {
  try {
    const session = await requireRole(["COACH"], req);
    await connectToDatabase();

    const academyId = session.academyId;
    const coachId = session.coachId;

    if (!academyId || !coachId) {
      throw new ForbiddenError("Coach and academy identity required.");
    }

    const coachSport = await resolveUserSport(session);
    const body = await req.json();

    if (
      body.sport &&
      coachSport &&
      String(body.sport).trim().toLowerCase() !== coachSport.trim().toLowerCase()
    ) {
      throw new ForbiddenError(
        `Access denied: You are assigned to ${coachSport} and cannot create a trial squad for ${body.sport}.`
      );
    }

    const validated = trialSquadCreateSchema.parse({
      ...body,
      sport: coachSport || body.sport,
    });

    const result = await createTrialSquad({
      academyId,
      coachId,
      actorUserId: session.userId,
      sport: validated.sport || coachSport || "",
      trialDate: validated.trialDate,
      title: validated.title,
      playerIds: validated.playerIds,
      coachSport,
    });

    return NextResponse.json(
      {
        success: true,
        ...result,
      },
      { status: 201 }
    );
  } catch (error) {
    const { status, body } = handleApiError(error);
    return NextResponse.json(body, { status });
  }
}

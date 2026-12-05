import { NextResponse } from "next/server";
import { connectToDatabase } from "@/lib/db/mongodb";
import { requireRole, resolveUserSport } from "@/lib/permissions/auth-guard";
import { trialSquadUpdateSchema } from "@/lib/validation/schemas";
import {
  getTrialSquadById,
  updateTrialSquadDraft,
} from "@/modules/trial-squad/trial-squad-service";
import { handleApiError, ForbiddenError } from "@/lib/errors";

export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await requireRole(
      ["COACH", "ACADEMY_OWNER", "PLATFORM_ADMIN", "SCOUT"],
      req
    );
    const { id: squadId } = await params;
    await connectToDatabase();

    const userSport = await resolveUserSport(session);

    const squad = await getTrialSquadById({
      squadId,
      academyId: session.academyId,
      role: session.role,
      userId: session.userId,
      coachId: session.coachId,
      sport: userSport,
    });

    return NextResponse.json({ success: true, squad });
  } catch (error) {
    const { status, body } = handleApiError(error);
    return NextResponse.json(body, { status });
  }
}

async function handleDraftUpdate(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await requireRole(["COACH"], req);
    const { id: squadId } = await params;
    await connectToDatabase();

    const academyId = session.academyId;
    const coachId = session.coachId;

    if (!academyId || !coachId) {
      throw new ForbiddenError("Coach and academy identity required.");
    }

    const coachSport = await resolveUserSport(session);
    const body = await req.json();
    const validated = trialSquadUpdateSchema.parse(body);

    const result = await updateTrialSquadDraft({
      squadId,
      academyId,
      coachId,
      actorUserId: session.userId,
      coachSport,
      action: validated.action,
      title: validated.title,
      playerIds: validated.playerIds,
      playerId: validated.playerId,
      replacePlayerId: validated.replacePlayerId,
      expectedVersion: validated.expectedVersion,
    });

    return NextResponse.json({
      success: true,
      ...result,
    });
  } catch (error) {
    const { status, body } = handleApiError(error);
    return NextResponse.json(body, { status });
  }
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  return handleDraftUpdate(req, context);
}

export async function PUT(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  return handleDraftUpdate(req, context);
}

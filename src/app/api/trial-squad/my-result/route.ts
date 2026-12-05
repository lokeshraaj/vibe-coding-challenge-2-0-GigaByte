import { NextResponse } from "next/server";
import { connectToDatabase } from "@/lib/db/mongodb";
import { requireRole } from "@/lib/permissions/auth-guard";
import { getPlayerOwnTrialResults } from "@/modules/trial-squad/trial-squad-service";
import { handleApiError, ForbiddenError } from "@/lib/errors";

export async function GET(req: Request) {
  try {
    const session = await requireRole(["PLAYER"], req);
    await connectToDatabase();

    const academyId = session.academyId;
    if (!academyId) {
      throw new ForbiddenError("Academy context missing for player account.");
    }

    const { searchParams } = new URL(req.url);
    const trialDate = searchParams.get("trialDate") || undefined;
    const requestedPlayerId = searchParams.get("playerId");

    const data = await getPlayerOwnTrialResults({
      academyId,
      userId: session.userId,
      sessionPlayerId: session.playerId,
      requestedPlayerId,
      trialDate,
    });

    return NextResponse.json({
      success: true,
      ...data,
    });
  } catch (error) {
    const { status, body } = handleApiError(error);
    return NextResponse.json(body, { status });
  }
}

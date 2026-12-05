import { NextResponse } from "next/server";
import { connectToDatabase } from "@/lib/db/mongodb";
import { requireRole, requireSportAccess } from "@/lib/permissions/auth-guard";
import { getTrialSquadCandidates } from "@/modules/trial-squad/trial-squad-service";
import { handleApiError, ForbiddenError, ValidationError } from "@/lib/errors";

export async function GET(req: Request) {
  try {
    const session = await requireRole(["COACH", "ACADEMY_OWNER", "PLATFORM_ADMIN"], req);
    await connectToDatabase();

    const academyId = session.academyId;
    if (!academyId) {
      throw new ForbiddenError("Academy context required.");
    }

    const { searchParams } = new URL(req.url);
    const requestedSport = searchParams.get("sport") || undefined;
    const trialDate = searchParams.get("trialDate") || undefined;
    const excludeSquadId = searchParams.get("excludeSquadId") || undefined;

    const effectiveSport = await requireSportAccess(session, requestedSport);
    const sportToQuery = effectiveSport || requestedSport;

    if (!sportToQuery) {
      throw new ValidationError("Sport query parameter is required.");
    }

    const result = await getTrialSquadCandidates({
      academyId,
      sport: sportToQuery,
      trialDate,
      excludeSquadId,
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

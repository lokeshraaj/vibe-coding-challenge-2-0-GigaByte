import { NextResponse } from "next/server";
import { connectToDatabase } from "@/lib/db/mongodb";
import { requireRole, resolveUserSport } from "@/lib/permissions/auth-guard";
import { getScoutVisibleSquads } from "@/modules/trial-squad/trial-squad-service";
import { handleApiError, ValidationError } from "@/lib/errors";
import { TrialSquadStatus } from "@/types";

export async function GET(req: Request) {
  try {
    const session = await requireRole(
      ["SCOUT", "ACADEMY_OWNER", "PLATFORM_ADMIN"],
      req
    );
    await connectToDatabase();

    const { searchParams } = new URL(req.url);
    const isPlatformAdmin =
      session.role === "PLATFORM_ADMIN" || session.role === "SUPER_ADMIN";
    const academyId = isPlatformAdmin
      ? searchParams.get("academyId") || session.academyId
      : session.academyId;

    if (!academyId) {
      return NextResponse.json({ success: true, squads: [] });
    }

    const requestedSport = searchParams.get("sport") || undefined;
    const trialDate = searchParams.get("trialDate") || undefined;
    const statusParam = searchParams.get("status") || undefined;
    const coachId = searchParams.get("coachId") || undefined;

    let statusFilter: TrialSquadStatus | undefined;
    if (statusParam) {
      if (statusParam !== "DRAFT" && statusParam !== "LOCKED") {
        throw new ValidationError("Status filter must be DRAFT or LOCKED.");
      }
      statusFilter = statusParam;
    }

    const scoutSport =
      session.role === "SCOUT" ? await resolveUserSport(session) : null;

    const result = await getScoutVisibleSquads({
      academyId,
      role: session.role,
      userId: session.userId,
      requestedSport,
      trialDate,
      status: statusFilter,
      coachId,
      scoutSport,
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

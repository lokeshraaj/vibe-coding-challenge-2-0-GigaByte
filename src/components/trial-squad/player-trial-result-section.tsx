"use client";

import { useEffect, useState } from "react";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { StatusBadge } from "@/components/shared/status-badge";
import { RestrictionInfo } from "@/components/ui/feature-lock-info";
import { IPlayerTrialResult } from "@/types";
import { Award, Calendar, Lock, AlertTriangle, Trophy } from "lucide-react";

interface PlayerTrialApiPayload {
  player: {
    id: string;
    playerCode: string;
    name: string;
    sport: string;
    eligibilityStatus: "READY" | "NOT_READY";
    averageScore: number | null;
    hasRecordedScore: boolean;
  };
  sportProfiles?: Array<{
    id: string;
    playerCode: string;
    sport: string;
    eligibilityStatus: "READY" | "NOT_READY";
    averageScore: number | null;
    hasRecordedScore: boolean;
  }>;
  results: IPlayerTrialResult[];
}

export function PlayerTrialResultSection() {
  const [data, setData] = useState<PlayerTrialApiPayload | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    async function loadMyResult() {
      try {
        setLoading(true);
        setErrorMsg(null);
        const res = await fetch("/api/trial-squad/my-result");
        const json = await res.json();
        if (!res.ok) {
          throw new Error(json.error || "Failed to load trial results");
        }
        setData({
          player: json.player,
          sportProfiles: json.sportProfiles || [],
          results: json.results || [],
        });
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : "Failed to load trial results");
      } finally {
        setLoading(false);
      }
    }
    loadMyResult();
  }, []);

  return (
    <Card className="border-[#DCE1E3] bg-white shadow-sm">
      <CardHeader className="pb-3 border-b border-[#DCE1E3]">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <CardTitle className="text-base flex items-center gap-2 text-[#101820]">
            <Award className="h-5 w-5 text-[#101820]" />
            <span>Trial Result</span>
          </CardTitle>
          <RestrictionInfo
            category="ROLE"
            title="Private Athlete Result View"
            reason="To protect athlete privacy, you can view strictly your own Trial Squad IN/OUT selection status and your personal match average."
            whoCanChange="Assigned Squad Coach"
            suggestedAction="Maintain >= 75% attendance, >= 2 matches, and strong match performance to earn selection."
            size="xs"
          />
        </div>
      </CardHeader>

      <CardContent className="pt-4 space-y-4">
        {errorMsg && (
          <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* Personal Average Summary Banner (Separate Per Sport) */}
        {data?.sportProfiles && data.sportProfiles.length > 1 ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {data.sportProfiles.map((sp) => (
              <div
                key={sp.id}
                className="p-4 rounded-xl bg-[#F4F3EE] border border-[#DCE1E3] flex flex-col justify-between gap-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-extrabold uppercase tracking-wider text-[#101820]">
                    {sp.sport} ({sp.playerCode})
                  </span>
                  <StatusBadge status={sp.eligibilityStatus} type="eligibility" />
                </div>
                <div className="flex items-center gap-2 mt-1">
                  <Trophy className="h-4 w-4 text-[#101820]" />
                  {sp.hasRecordedScore && sp.averageScore !== null ? (
                    <span className="text-xl font-extrabold font-mono text-[#101820]">
                      {sp.averageScore}
                    </span>
                  ) : (
                    <Badge variant="outline" className="text-xs text-[#8B969E]">
                      No Recorded Score Yet
                    </Badge>
                  )}
                </div>
              </div>
            ))}
          </div>
        ) : (
          data?.player && (
            <div className="p-4 rounded-xl bg-[#F4F3EE] border border-[#DCE1E3] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <span className="text-[10px] font-bold uppercase tracking-wider text-[#8B969E] block">
                  Your {data.player.sport} Match Average
                </span>
                <div className="flex items-center gap-2 mt-0.5">
                  <Trophy className="h-4 w-4 text-[#101820]" />
                  {data.player.hasRecordedScore && data.player.averageScore !== null ? (
                    <span className="text-xl font-extrabold font-mono text-[#101820]">
                      {data.player.averageScore}
                    </span>
                  ) : (
                    <Badge variant="outline" className="text-xs text-[#8B969E]">
                      No Recorded Score Yet
                    </Badge>
                  )}
                </div>
              </div>
              <div className="text-xs text-[#8B969E]">
                <span className="font-bold text-[#101820] uppercase block">
                  Trial Eligibility
                </span>
                <StatusBadge status={data.player.eligibilityStatus} type="eligibility" />
              </div>
            </div>
          )
        )}

        {loading ? (
          <div className="py-8 text-center text-xs text-[#8B969E]">
            Loading your trial results...
          </div>
        ) : data?.results && data.results.length > 0 ? (
          <div className="overflow-x-auto border border-[#DCE1E3] rounded-xl">
            <table className="w-full min-w-[540px] text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#DCE1E3] bg-[#F4F3EE] text-[10px] uppercase font-bold tracking-wider text-[#8B969E]">
                  <th className="p-3.5">Trial Date</th>
                  <th className="p-3.5">Sport</th>
                  <th className="p-3.5">My Result</th>
                  <th className="p-3.5">My Avg Score</th>
                  <th className="p-3.5">Squad Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DCE1E3]">
                {data.results.map((r) => (
                  <tr key={r.squadId} className="hover:bg-[#F4F3EE]/50 transition-colors">
                    <td className="p-3.5 font-bold text-[#101820]">
                      <span className="inline-flex items-center gap-1.5">
                        <Calendar className="h-3.5 w-3.5 text-[#8B969E]" />
                        {r.trialDate.split("T")[0]}
                      </span>
                    </td>
                    <td className="p-3.5 font-semibold text-[#101820]">{r.sport}</td>
                    <td className="p-3.5">
                      <StatusBadge status={r.result} type="trial" />
                    </td>
                    <td className="p-3.5">
                      {r.hasRecordedScore && r.playerAverageScore !== null ? (
                        <span className="font-mono font-extrabold text-sm text-[#101820]">
                          {r.playerAverageScore}
                        </span>
                      ) : (
                        <Badge variant="outline" className="text-[10px] text-[#8B969E]">
                          No Recorded Score
                        </Badge>
                      )}
                    </td>
                    <td className="p-3.5">
                      <div className="flex items-center gap-2 flex-wrap">
                        <StatusBadge status={r.squadStatus} type="trial" />
                        {r.squadStatus === "LOCKED" && r.lockedAt && (
                          <span className="text-[10px] text-[#8B969E] inline-flex items-center gap-1">
                            <Lock className="h-3 w-3" />
                            {new Date(r.lockedAt).toLocaleDateString()}
                          </span>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="py-8 text-center text-xs text-[#8B969E] border border-dashed border-[#DCE1E3] rounded-xl">
            No {data?.player?.sport || ""} trial squads have been scheduled yet.
          </div>
        )}
      </CardContent>
    </Card>
  );
}

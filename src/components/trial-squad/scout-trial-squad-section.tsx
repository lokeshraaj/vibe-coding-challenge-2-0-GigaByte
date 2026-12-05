"use client";

import { useEffect, useState, useCallback } from "react";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { StatusBadge } from "@/components/shared/status-badge";
import { RestrictionInfo } from "@/components/ui/feature-lock-info";
import { ITrialSquad } from "@/types";
import { Award, Calendar, Lock, Shield, AlertTriangle, CheckCircle2, RefreshCw } from "lucide-react";

interface ScoutTrialSquadSectionProps {
  assignedSport?: string;
}

export function ScoutTrialSquadSection({ assignedSport }: ScoutTrialSquadSectionProps) {
  const [squads, setSquads] = useState<ITrialSquad[]>([]);
  const [sportFilter, setSportFilter] = useState<string>(assignedSport || "");
  const [dateFilter, setDateFilter] = useState<string>("");
  const [statusFilter, setStatusFilter] = useState<string>("ALL");
  const [loading, setLoading] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (assignedSport) {
      setSportFilter(assignedSport);
    }
  }, [assignedSport]);

  const fetchScoutSquads = useCallback(async () => {
    try {
      setLoading(true);
      setErrorMsg(null);
      const params = new URLSearchParams();
      if (sportFilter) params.set("sport", sportFilter);
      if (dateFilter) params.set("trialDate", dateFilter);
      if (statusFilter && statusFilter !== "ALL") params.set("status", statusFilter);

      const res = await fetch(`/api/trial-squad/scout?${params.toString()}`);
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.error || "Failed to load scout trial squads");
      }

      setSquads(json.squads || []);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to load trial squads");
    } finally {
      setLoading(false);
    }
  }, [sportFilter, dateFilter, statusFilter]);

  useEffect(() => {
    fetchScoutSquads();
  }, [fetchScoutSquads]);

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-2 flex-wrap">
          <h3 className="text-sm font-bold uppercase text-[#101820] flex items-center gap-2">
            <Award className="h-4 w-4 text-[#101820]" />
            <span>Trial Squads ({squads.length})</span>
          </h3>
          <RestrictionInfo
            category="ROLE"
            title="Ready-Only Trial Squad View"
            reason="Scouts strictly view selected Trial Ready athletes under their assigned coach and sport. Not Ready players and unselected rosters are excluded."
            whoCanChange="Assigned Squad Coach"
            suggestedAction="Filter by trial date or lock status to inspect finalized squads."
            size="xs"
          />
        </div>

        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={fetchScoutSquads}
          disabled={loading}
          className="gap-1.5 self-start sm:self-auto"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          <span>Refresh</span>
        </Button>
      </div>

      {/* Filters: Sport, Date, Lock Status */}
      <Card className="border-[#DCE1E3] bg-white shadow-sm">
        <CardContent className="p-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-4 gap-3 items-end">
            <div className="space-y-1">
              <label className="block text-[10px] font-bold uppercase tracking-wider text-[#8B969E]">
                Sport Discipline
              </label>
              <select
                aria-label="Filter trial squads by sport"
                value={sportFilter}
                onChange={(e) => setSportFilter(e.target.value)}
                disabled={Boolean(assignedSport)}
                className="flex h-10 w-full rounded-md border border-[#DCE1E3] bg-[#F4F3EE] px-3 text-xs font-bold text-[#101820] disabled:opacity-90"
              >
                <option value={assignedSport || ""}>
                  {assignedSport || "Assigned Sport"}
                </option>
              </select>
            </div>

            <div className="space-y-1">
              <label
                htmlFor="scout-trial-date"
                className="block text-[10px] font-bold uppercase tracking-wider text-[#8B969E]"
              >
                Trial Date
              </label>
              <Input
                id="scout-trial-date"
                type="date"
                value={dateFilter}
                onChange={(e) => setDateFilter(e.target.value)}
                className="h-10 text-xs font-semibold"
              />
            </div>

            <div className="space-y-1">
              <label
                htmlFor="scout-squad-status"
                className="block text-[10px] font-bold uppercase tracking-wider text-[#8B969E]"
              >
                Squad Status
              </label>
              <select
                id="scout-squad-status"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="flex h-10 w-full rounded-md border border-[#DCE1E3] bg-white px-3 text-xs font-semibold text-[#101820]"
              >
                <option value="ALL">All Statuses</option>
                <option value="LOCKED">Locked Only</option>
                <option value="DRAFT">Draft Only</option>
              </select>
            </div>

            {dateFilter && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setDateFilter("")}
                className="h-10 border-[#DCE1E3] text-[#101820] hover:bg-[#F4F3EE]"
              >
                Clear Date Filter
              </Button>
            )}
          </div>
        </CardContent>
      </Card>

      {errorMsg && (
        <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold flex items-center gap-2">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {loading ? (
        <div className="py-12 text-center text-xs text-[#8B969E]">
          Loading authorized trial squads...
        </div>
      ) : squads.length > 0 ? (
        <div className="space-y-5">
          {squads.map((sq) => (
            <Card key={sq.id} className="border-[#DCE1E3] bg-white shadow-sm overflow-hidden">
              <CardHeader className="pb-3 border-b border-[#DCE1E3] bg-[#F4F3EE]/60">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <CardTitle className="text-base font-extrabold text-[#101820]">
                        {sq.title || `${sq.sport} Trial Squad`}
                      </CardTitle>
                      <StatusBadge status={sq.status} type="trial" />
                      <Badge variant={sq.isShort ? "warning" : "success"}>
                        {sq.isShort
                          ? `Short (${sq.actualCount}/${sq.requiredCount})`
                          : `Complete (${sq.actualCount}/${sq.requiredCount})`}
                      </Badge>
                    </div>
                    <div className="flex items-center gap-3 text-[11px] font-semibold text-[#8B969E] flex-wrap">
                      <span className="inline-flex items-center gap-1 text-[#101820]">
                        <Shield className="h-3.5 w-3.5" /> {sq.sport}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Calendar className="h-3.5 w-3.5" /> {sq.trialDate.split("T")[0]}
                      </span>
                      {sq.status === "LOCKED" && sq.lockedAt && (
                        <span className="inline-flex items-center gap-1">
                          <Lock className="h-3 w-3" /> Locked {new Date(sq.lockedAt).toLocaleString()}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {sq.isShort ? (
                  <div className="mt-2.5 p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-xs font-bold flex items-center gap-2">
                    <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700" />
                    <span>
                      Squad Short – Only {sq.actualCount} of {sq.requiredCount} Ready players available.
                    </span>
                  </div>
                ) : (
                  <div className="mt-2.5 text-[11px] font-bold text-emerald-700 flex items-center gap-1.5">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    <span>Complete 5-Player Trial Ready Squad</span>
                  </div>
                )}
              </CardHeader>

              <CardContent className="p-0">
                {sq.selectedPlayers.length > 0 ? (
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[600px] text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-[#DCE1E3] bg-[#F4F3EE] text-[10px] uppercase font-bold tracking-wider text-[#8B969E]">
                          <th className="p-3.5">Slot</th>
                          <th className="p-3.5">Selected Ready Athlete</th>
                          <th className="p-3.5">Position</th>
                          <th className="p-3.5">Attendance &amp; Matches</th>
                          <th className="p-3.5">Avg Match Score</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#DCE1E3]">
                        {sq.selectedPlayers.map((p) => (
                          <tr key={p.playerId} className="hover:bg-[#F4F3EE]/50 transition-colors">
                            <td className="p-3.5 font-mono font-extrabold text-[#101820]">
                              #{p.rank}
                            </td>
                            <td className="p-3.5">
                              <div className="font-bold text-[#101820] text-sm">{p.playerName}</div>
                              <div className="text-[11px] text-[#8B969E] font-mono">
                                {p.playerCode}
                              </div>
                            </td>
                            <td className="p-3.5 font-semibold text-[#101820]">{p.position}</td>
                            <td className="p-3.5">
                              <span className="font-bold text-emerald-700">
                                {p.attendancePercentage}%
                              </span>
                              <span className="text-[#8B969E] ml-1.5">
                                ({p.matchesPlayed} matches)
                              </span>
                            </td>
                            <td className="p-3.5">
                              {p.hasRecordedScore && p.averageScore !== null ? (
                                <span className="font-mono font-extrabold text-sm text-[#101820]">
                                  {p.averageScore}
                                </span>
                              ) : (
                                <Badge variant="outline" className="text-[10px] text-[#8B969E]">
                                  No Recorded Score
                                </Badge>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <div className="py-8 text-center text-xs text-[#8B969E]">
                    No Trial Ready athletes were available for selection on this date.
                  </div>
                )}
              </CardContent>
            </Card>
          ))}
        </div>
      ) : (
        <Card className="p-10 text-center text-xs text-[#8B969E] border-dashed border-[#DCE1E3] bg-white shadow-sm">
          <Award className="h-10 w-10 mx-auto text-[#101820]/30 mb-2" />
          <h4 className="text-sm font-bold text-[#101820] uppercase">
            No Trial Squads Found
          </h4>
          <p className="mt-1 max-w-md mx-auto">
            No {assignedSport || ""} trial squads match your current filters.
          </p>
        </Card>
      )}
    </div>
  );
}

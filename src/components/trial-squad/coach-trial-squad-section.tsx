"use client";

import { useEffect, useState, useCallback, useMemo } from "react";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { StatusBadge } from "@/components/shared/status-badge";
import { FeatureLockInfo } from "@/components/ui/feature-lock-info";
import { ITrialSquad } from "@/types";
import { toast } from "sonner";
import {
  Award,
  Lock,
  Shield,
  Users,
  RefreshCw,
  ArrowLeftRight,
  Save,
  CheckCircle2,
  AlertTriangle,
  Plus,
  Trash2,
  X,
  Calendar,
} from "lucide-react";

interface RankedCandidate {
  playerId: string;
  playerCode: string;
  playerName: string;
  position: string;
  sport: string;
  eligibilityStatus: "READY" | "NOT_READY";
  attendancePercentage: number;
  matchesPlayed: number;
  averageScore: number | null;
  hasRecordedScore: boolean;
  rank: number;
  assignedElsewhereOnDate: boolean;
  assignedSportOnDate?: string;
}

interface CoachTrialSquadSectionProps {
  assignedSport?: string;
}

export function CoachTrialSquadSection({ assignedSport }: CoachTrialSquadSectionProps) {
  const todayStr = new Date().toISOString().split("T")[0];

  const [selectedSport, setSelectedSport] = useState<string>(assignedSport || "");
  const [trialDate, setTrialDate] = useState<string>(todayStr);

  const [squads, setSquads] = useState<ITrialSquad[]>([]);
  const [activeSquadId, setActiveSquadId] = useState<string | null>(null);
  const [candidates, setCandidates] = useState<RankedCandidate[]>([]);
  const [notReadyCount, setNotReadyCount] = useState<number>(0);

  // Draft editing state
  const [draftPlayerIds, setDraftPlayerIds] = useState<string[]>([]);
  const [replacingPlayerId, setReplacingPlayerId] = useState<string | null>(null);

  // UI states
  const [loadingSquads, setLoadingSquads] = useState<boolean>(true);
  const [loadingCandidates, setLoadingCandidates] = useState<boolean>(false);
  const [creating, setCreating] = useState<boolean>(false);
  const [savingDraft, setSavingDraft] = useState<boolean>(false);
  const [locking, setLocking] = useState<boolean>(false);
  const [isLockConfirmOpen, setIsLockConfirmOpen] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (assignedSport) {
      setSelectedSport(assignedSport);
    }
  }, [assignedSport]);

  const activeSquad = useMemo(
    () => squads.find((s) => s.id === activeSquadId) || null,
    [squads, activeSquadId]
  );

  // Sync draft player IDs whenever activeSquad changes
  useEffect(() => {
    if (activeSquad) {
      setDraftPlayerIds(activeSquad.selectedPlayers.map((p) => p.playerId));
      setReplacingPlayerId(null);
    } else {
      setDraftPlayerIds([]);
      setReplacingPlayerId(null);
    }
  }, [activeSquad?.id, activeSquad?.version]);

  const fetchSquads = useCallback(async (dateFilter?: string, sportFilter?: string) => {
    try {
      setLoadingSquads(true);
      setErrorMsg(null);
      const params = new URLSearchParams();
      if (dateFilter) params.set("trialDate", dateFilter);
      if (sportFilter) params.set("sport", sportFilter);

      const res = await fetch(`/api/trial-squad?${params.toString()}`);
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.error || "Failed to load trial squads");
      }

      const list: ITrialSquad[] = json.squads || [];
      setSquads(list);
      setActiveSquadId((prev) => {
        if (prev && list.some((sq) => sq.id === prev)) return prev;
        return list.length > 0 ? list[0].id : null;
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to load trial squads";
      setErrorMsg(msg);
    } finally {
      setLoadingSquads(false);
    }
  }, []);

  const fetchCandidates = useCallback(
    async (sport: string, date: string, excludeSquadId?: string) => {
      if (!sport) return;
      try {
        setLoadingCandidates(true);
        const params = new URLSearchParams({ sport });
        if (date) params.set("trialDate", date);
        if (excludeSquadId) params.set("excludeSquadId", excludeSquadId);

        const res = await fetch(`/api/trial-squad/candidates?${params.toString()}`);
        const json = await res.json();
        if (!res.ok) {
          throw new Error(json.error || "Failed to load eligible Ready players");
        }
        setCandidates(json.candidates || []);
        setNotReadyCount(json.notReadyCount ?? 0);
      } catch (err) {
        toast.error(
          err instanceof Error ? err.message : "Failed to load eligible Ready players"
        );
      } finally {
        setLoadingCandidates(false);
      }
    },
    []
  );

  useEffect(() => {
    if (selectedSport) {
      fetchSquads(trialDate, selectedSport);
    }
  }, [trialDate, selectedSport, fetchSquads]);

  useEffect(() => {
    if (selectedSport) {
      const targetDate = activeSquad
        ? activeSquad.trialDate.split("T")[0]
        : trialDate;
      fetchCandidates(selectedSport, targetDate, activeSquad?.id);
    }
  }, [selectedSport, trialDate, activeSquad?.id, activeSquad?.version, fetchCandidates]);

  const handleGenerateSquad = async () => {
    if (creating) return;
    if (!selectedSport || !trialDate) {
      toast.error("Please select both a sport and a trial date");
      return;
    }

    setCreating(true);
    setErrorMsg(null);
    try {
      const res = await fetch("/api/trial-squad", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sport: selectedSport,
          trialDate,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.error || "Failed to generate trial squad");
      }

      toast.success(json.message || "Trial squad generated");
      await fetchSquads(trialDate, selectedSport);
      if (json.squad?.id) {
        setActiveSquadId(json.squad.id);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to generate trial squad";
      setErrorMsg(msg);
      toast.error(msg);
    } finally {
      setCreating(false);
    }
  };

  const savedPlayerIds = useMemo(
    () => (activeSquad ? activeSquad.selectedPlayers.map((p) => p.playerId) : []),
    [activeSquad]
  );

  const hasUnsavedChanges = useMemo(() => {
    if (!activeSquad || activeSquad.status !== "DRAFT") return false;
    if (draftPlayerIds.length !== savedPlayerIds.length) return true;
    return draftPlayerIds.some((id, idx) => savedPlayerIds[idx] !== id);
  }, [activeSquad, draftPlayerIds, savedPlayerIds]);

  const draftSelectedSet = useMemo(() => new Set(draftPlayerIds), [draftPlayerIds]);

  const autoSelectedSet = useMemo(
    () =>
      new Set((activeSquad?.autoSelectedPlayers || []).map((p) => p.playerId)),
    [activeSquad]
  );

  const isDraftOrSavedModified = useMemo(() => {
    if (!activeSquad) return false;
    if (activeSquad.status === "LOCKED") {
      return Boolean(activeSquad.isManuallyModified);
    }
    const autoList = activeSquad.autoSelectedPlayers || [];
    if (autoList.length === 0) return Boolean(activeSquad.isManuallyModified);
    if (draftPlayerIds.length !== autoList.length) return true;
    return !autoList.every((p) => draftSelectedSet.has(p.playerId));
  }, [activeSquad, draftPlayerIds.length, draftSelectedSet]);

  const candidateMap = useMemo(
    () => new Map(candidates.map((c) => [c.playerId, c])),
    [candidates]
  );

  const selectedPlayerRows = useMemo(() => {
    if (!activeSquad) return [];
    const snapshotMap = new Map(
      activeSquad.selectedPlayers.map((sp) => [sp.playerId, sp])
    );

    return draftPlayerIds.map((id, idx) => {
      const cand = candidateMap.get(id);
      const snap = snapshotMap.get(id);
      return {
        playerId: id,
        playerCode: cand?.playerCode || snap?.playerCode || "N/A",
        playerName: cand?.playerName || snap?.playerName || "Player",
        position: cand?.position || snap?.position || "Player",
        sport: cand?.sport || activeSquad.sport,
        attendancePercentage:
          cand?.attendancePercentage ?? snap?.attendancePercentage ?? 0,
        matchesPlayed: cand?.matchesPlayed ?? snap?.matchesPlayed ?? 0,
        averageScore: cand !== undefined ? cand.averageScore : snap?.averageScore ?? null,
        hasRecordedScore:
          cand !== undefined ? cand.hasRecordedScore : Boolean(snap?.hasRecordedScore),
        rank: cand?.rank ?? snap?.rank ?? idx + 1,
        squadSlot: idx + 1,
        wasAutoSelected:
          autoSelectedSet.size > 0
            ? autoSelectedSet.has(id)
            : !Boolean(snap?.selectedManually),
      };
    });
  }, [activeSquad, draftPlayerIds, candidateMap, autoSelectedSet]);

  const unselectedCandidates = useMemo(
    () => candidates.filter((c) => !draftSelectedSet.has(c.playerId)),
    [candidates, draftSelectedSet]
  );

  const handleRemoveFromDraft = (playerId: string) => {
    if (!activeSquad || activeSquad.status === "LOCKED") return;
    setDraftPlayerIds((prev) => prev.filter((id) => id !== playerId));
    if (replacingPlayerId === playerId) setReplacingPlayerId(null);
  };

  const handleAddToDraft = (playerId: string) => {
    if (!activeSquad || activeSquad.status === "LOCKED") return;
    if (draftPlayerIds.includes(playerId)) return;
    if (draftPlayerIds.length >= 5) {
      toast.error("Squad already has 5 players. Choose Replace on a selected player first.");
      return;
    }
    setDraftPlayerIds((prev) => [...prev, playerId]);
  };

  const handleConfirmReplacement = (newPlayerId: string) => {
    if (!activeSquad || activeSquad.status === "LOCKED" || !replacingPlayerId) return;
    setDraftPlayerIds((prev) =>
      prev.map((id) => (id === replacingPlayerId ? newPlayerId : id))
    );
    setReplacingPlayerId(null);
  };

  const handleSaveDraft = async () => {
    if (!activeSquad || activeSquad.status !== "DRAFT" || savingDraft) return;
    setSavingDraft(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/trial-squad/${activeSquad.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "SET",
          playerIds: draftPlayerIds,
          expectedVersion: activeSquad.version,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.error || "Failed to save draft squad");
      }

      toast.success(json.message || "Draft squad saved");
      setSquads((prev) => prev.map((s) => (s.id === activeSquad.id ? json.squad : s)));
      setReplacingPlayerId(null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to save draft squad";
      setErrorMsg(msg);
      toast.error(msg);
    } finally {
      setSavingDraft(false);
    }
  };

  const handleResetAutoSelect = async () => {
    if (!activeSquad || activeSquad.status !== "DRAFT" || savingDraft) return;
    setSavingDraft(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/trial-squad/${activeSquad.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "AUTO_SELECT",
          expectedVersion: activeSquad.version,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.error || "Failed to auto-rank top 5 players");
      }
      toast.success(json.message || "Squad re-ranked to top 5 Ready players");
      setSquads((prev) => prev.map((s) => (s.id === activeSquad.id ? json.squad : s)));
      setReplacingPlayerId(null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to auto-rank squad";
      setErrorMsg(msg);
      toast.error(msg);
    } finally {
      setSavingDraft(false);
    }
  };

  const handleLockSquad = async () => {
    if (!activeSquad || activeSquad.status !== "DRAFT" || locking) return;
    setLocking(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/trial-squad/${activeSquad.id}/lock`, {
        method: "POST",
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.error || "Failed to lock trial squad");
      }

      toast.success(json.message || "Trial squad locked permanently");
      setSquads((prev) => prev.map((s) => (s.id === activeSquad.id ? json.squad : s)));
      setIsLockConfirmOpen(false);
      setReplacingPlayerId(null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to lock squad";
      setErrorMsg(msg);
      toast.error(msg);
    } finally {
      setLocking(false);
    }
  };

  return (
    <Card className="border-[#DCE1E3] bg-white shadow-sm">
      <CardHeader className="border-b border-[#DCE1E3] pb-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2.5 flex-wrap">
              <Award className="h-5 w-5 text-[#101820]" />
              <CardTitle className="text-base sm:text-lg font-extrabold uppercase tracking-tight text-[#101820]">
                Trial Squad Selection (Top 5 Ready Players)
              </CardTitle>
              <FeatureLockInfo
                category="PREREQUISITE"
                title="Trial Squad Rules"
                reason="Only Trial Ready players (>= 75% overall attendance and >= 2 matches) qualify, ranked by sport average. Absence on the trial date does NOT disqualify a Ready player, and an athlete may join only one sport squad per date."
                whoCanChange="Assigned Squad Coach (while DRAFT)"
                suggestedAction="Generate an initial top-5 squad, optionally edit in Draft mode (manual edits stay preserved), then Lock to finalize."
                size="xs"
              />
            </div>
            <p className="text-xs text-[#8B969E]">
              Auto-ranks Ready athletes by {selectedSport || "assigned sport"} match average.
              Missing scores rank after recorded zeros.
            </p>
          </div>

          {/* Controls: Sport, Trial Date, Generate Button */}
          <div className="flex flex-col sm:flex-row sm:items-end gap-3 w-full lg:w-auto">
            <div className="w-full sm:w-44 space-y-1">
              <label className="block text-[10px] font-bold uppercase tracking-wider text-[#8B969E]">
                Sport Discipline
              </label>
              <div className="relative">
                <select
                  aria-label="Trial Squad Sport"
                  value={selectedSport}
                  onChange={(e) => setSelectedSport(e.target.value)}
                  disabled={Boolean(assignedSport)}
                  className="flex h-10 w-full rounded-md border border-[#DCE1E3] bg-[#F4F3EE] px-3 text-xs font-bold text-[#101820] focus-visible:outline-none focus-visible:border-[#101820] disabled:opacity-90"
                >
                  {selectedSport ? (
                    <option value={selectedSport}>{selectedSport}</option>
                  ) : (
                    <option value="">Loading sport...</option>
                  )}
                </select>
              </div>
            </div>

            <div className="w-full sm:w-44 space-y-1">
              <label
                htmlFor="trial-date-input"
                className="block text-[10px] font-bold uppercase tracking-wider text-[#8B969E]"
              >
                Trial Date
              </label>
              <Input
                id="trial-date-input"
                type="date"
                value={trialDate}
                onChange={(e) => setTrialDate(e.target.value)}
                className="h-10 text-xs font-semibold"
              />
            </div>

            <Button
              type="button"
              variant="athletic"
              size="sm"
              onClick={handleGenerateSquad}
              isLoading={creating}
              disabled={!selectedSport || !trialDate || creating}
              className="h-10 px-4 gap-2 shrink-0 min-h-[40px]"
            >
              <Plus className="h-4 w-4" />
              <span>Generate Squad</span>
            </Button>
          </div>
        </div>
      </CardHeader>

      <CardContent className="pt-5 space-y-6">
        {errorMsg && (
          <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* Squad selector tabs if multiple squads exist on selected date */}
        {squads.length > 0 && (
          <div className="flex items-center gap-2 flex-wrap">
            {squads.map((sq) => {
              const isCurrent = sq.id === activeSquadId;
              return (
                <button
                  key={sq.id}
                  type="button"
                  onClick={() => setActiveSquadId(sq.id)}
                  className={`px-3 py-2 rounded-lg border text-xs font-bold transition-all flex items-center gap-2 ${
                    isCurrent
                      ? "bg-[#101820] text-[#C6F432] border-[#101820]"
                      : "bg-[#F4F3EE] text-[#101820] border-[#DCE1E3] hover:border-[#101820]/40"
                  }`}
                >
                  <Calendar className="h-3.5 w-3.5" />
                  <span>{sq.title || `${sq.sport} Squad`}</span>
                  <span
                    className={`px-1.5 py-0.5 rounded text-[10px] uppercase ${
                      sq.status === "LOCKED"
                        ? "bg-white/15 text-current"
                        : "bg-[#C6F432] text-[#101820]"
                    }`}
                  >
                    {sq.status} ({sq.actualCount}/{sq.requiredCount})
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {/* Active Squad Panel */}
        {loadingSquads ? (
          <div className="py-10 text-center text-xs text-[#8B969E]">
            Loading trial squads for {trialDate}...
          </div>
        ) : activeSquad ? (
          <div className="space-y-5">
            {/* Active Squad Summary Header & Draft/Lock Actions */}
            <div className="p-4 rounded-xl bg-[#F4F3EE] border border-[#DCE1E3] flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="space-y-1.5">
                <div className="flex items-center gap-2.5 flex-wrap">
                  <span className="text-sm font-extrabold uppercase text-[#101820]">
                    {activeSquad.title || `${activeSquad.sport} Trial Squad`}
                  </span>
                  <StatusBadge status={activeSquad.status} type="trial" />
                  <Badge variant="outline" className="bg-white text-[#101820]">
                    {activeSquad.sport} • {activeSquad.trialDate.split("T")[0]}
                  </Badge>
                  <Badge
                    variant={
                      draftPlayerIds.length < activeSquad.requiredCount ? "warning" : "success"
                    }
                  >
                    {draftPlayerIds.length} / {activeSquad.requiredCount} Selected
                  </Badge>
                  <Badge variant={isDraftOrSavedModified ? "warning" : "outline"} className="bg-white">
                    {isDraftOrSavedModified
                      ? "Manually Modified Squad"
                      : "Initial Auto-Selection"}
                  </Badge>
                </div>

                {activeSquad.status === "LOCKED" && activeSquad.lockedAt && (
                  <p className="text-[11px] font-semibold text-[#8B969E] flex items-center gap-1.5">
                    <Lock className="h-3.5 w-3.5 text-[#101820]" />
                    <span>
                      Locked on {new Date(activeSquad.lockedAt).toLocaleString()} — Editing permanently disabled.
                    </span>
                  </p>
                )}

                {activeSquad.status === "DRAFT" && hasUnsavedChanges && (
                  <p className="text-[11px] font-bold text-amber-800">
                    Unsaved draft edits — click Save Draft to apply changes.
                  </p>
                )}
              </div>

              {/* Action Controls */}
              <div className="flex items-center gap-2.5 flex-wrap">
                {activeSquad.status === "DRAFT" ? (
                  <>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={handleResetAutoSelect}
                      disabled={savingDraft || locking}
                      className="gap-1.5 min-h-[38px]"
                      title="Re-run automatic Top 5 Ready ranking"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      <span>Auto-Rank Top 5</span>
                    </Button>

                    <Button
                      type="button"
                      variant="primary"
                      size="sm"
                      onClick={handleSaveDraft}
                      isLoading={savingDraft}
                      disabled={!hasUnsavedChanges || savingDraft || locking}
                      className="gap-1.5 min-h-[38px]"
                    >
                      <Save className="h-3.5 w-3.5" />
                      <span>Save Draft</span>
                    </Button>

                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setIsLockConfirmOpen(true)}
                      disabled={hasUnsavedChanges || savingDraft || locking}
                      title={
                        hasUnsavedChanges
                          ? "Save draft changes before locking"
                          : "Lock squad permanently"
                      }
                      className="gap-1.5 min-h-[38px]"
                    >
                      <Lock className="h-3.5 w-3.5" />
                      <span>Lock Squad</span>
                    </Button>
                  </>
                ) : (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled
                    className="gap-1.5 opacity-80"
                  >
                    <Lock className="h-3.5 w-3.5" />
                    <span>Squad Locked</span>
                  </Button>
                )}
              </div>
            </div>

            {/* Short Squad Alert */}
            {draftPlayerIds.length < activeSquad.requiredCount && (
              <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs font-bold flex items-start gap-2.5">
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-amber-700" />
                <div>
                  <div>
                    Squad Short – Only {draftPlayerIds.length} of {activeSquad.requiredCount} Ready players available.
                  </div>
                  <p className="text-[11px] font-medium text-amber-800 mt-0.5">
                    Not Ready athletes ({notReadyCount} currently ineligible in {activeSquad.sport}) are excluded and never used to fill remaining slots.
                  </p>
                </div>
              </div>
            )}

            {/* Initial Auto-Selection vs Current Selection Comparison */}
            {activeSquad.autoSelectedPlayers && activeSquad.autoSelectedPlayers.length > 0 && (
              <div className="p-3.5 rounded-xl bg-[#F4F3EE]/80 border border-[#DCE1E3] space-y-2">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <span className="text-[11px] font-extrabold uppercase tracking-wider text-[#101820]">
                    Initial Auto-Generated Top {activeSquad.autoSelectedPlayers.length} Reference
                  </span>
                  <span className="text-[11px] font-semibold text-[#8B969E]">
                    {isDraftOrSavedModified
                      ? "Manual edits applied — preserved across refresh until you click Reset / Auto-Rank Top 5"
                      : "Matches initial automatic ranking"}
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {activeSquad.autoSelectedPlayers.map((ap, i) => {
                    const stillInCurrent = draftSelectedSet.has(ap.playerId);
                    return (
                      <span
                        key={ap.playerId}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-bold border ${
                          stillInCurrent
                            ? "bg-white border-[#DCE1E3] text-[#101820]"
                            : "bg-rose-50 border-rose-200 text-rose-800 line-through"
                        }`}
                      >
                        <span className="font-mono text-[10px]">#{i + 1}</span>
                        <span>{ap.playerName}</span>
                        <span className="text-[10px] font-mono text-[#8B969E]">
                          ({ap.hasRecordedScore && ap.averageScore !== null ? ap.averageScore : "No Score"})
                        </span>
                        {!stillInCurrent && (
                          <span className="no-underline text-[9px] uppercase font-extrabold">
                            Removed
                          </span>
                        )}
                      </span>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Replacement Mode Banner */}
            {replacingPlayerId && activeSquad.status === "DRAFT" && (
              <div className="p-3.5 rounded-xl bg-[#C6F432]/25 border border-[#101820] text-[#101820] text-xs font-bold flex items-center justify-between gap-3 flex-wrap">
                <div className="flex items-center gap-2">
                  <ArrowLeftRight className="h-4 w-4" />
                  <span>
                    Replacing{" "}
                    {selectedPlayerRows.find((r) => r.playerId === replacingPlayerId)?.playerName} — click{" "}
                    &quot;Select Replacement&quot; on an eligible Ready player below.
                  </span>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setReplacingPlayerId(null)}
                  className="h-7 px-2 text-xs text-[#101820]"
                >
                  Cancel Replace
                </Button>
              </div>
            )}

            {/* 1. Selected Trial Squad Table */}
            <div className="space-y-2">
              <h4 className="text-xs font-extrabold uppercase tracking-wider text-[#101820] flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 text-emerald-700" />
                <span>
                  Selected Trial Squad ({selectedPlayerRows.length} / {activeSquad.requiredCount})
                </span>
              </h4>

              {selectedPlayerRows.length > 0 ? (
                <div className="overflow-x-auto border border-[#DCE1E3] rounded-xl">
                  <table className="w-full min-w-[700px] text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-[#DCE1E3] bg-[#F4F3EE] text-[10px] uppercase font-bold tracking-wider text-[#8B969E]">
                        <th className="p-3.5">Rank</th>
                        <th className="p-3.5">Athlete Profile</th>
                        <th className="p-3.5">Sport</th>
                        <th className="p-3.5">Attendance & Matches</th>
                        <th className="p-3.5">Avg Match Score</th>
                        <th className="p-3.5">Selection Status</th>
                        <th className="p-3.5 text-right">Draft Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#DCE1E3] bg-white">
                      {selectedPlayerRows.map((p) => {
                        const isBeingReplaced = replacingPlayerId === p.playerId;
                        return (
                          <tr
                            key={p.playerId}
                            className={`transition-colors ${
                              isBeingReplaced ? "bg-[#C6F432]/20" : "hover:bg-[#F4F3EE]/60"
                            }`}
                          >
                            <td className="p-3.5 font-mono font-extrabold text-[#101820]">
                              #{p.rank}
                            </td>
                            <td className="p-3.5">
                              <div className="font-bold text-[#101820] text-sm">{p.playerName}</div>
                              <div className="text-[11px] text-[#8B969E] font-mono">
                                {p.playerCode} • {p.position}
                              </div>
                            </td>
                            <td className="p-3.5 font-semibold text-[#101820]">{p.sport}</td>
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
                            <td className="p-3.5">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <Badge variant="neon" className="text-[10px]">
                                  Selected (#{p.squadSlot})
                                </Badge>
                                <Badge
                                  variant={p.wasAutoSelected ? "outline" : "warning"}
                                  className="text-[10px]"
                                >
                                  {p.wasAutoSelected ? "Auto-Pick" : "Manual Add"}
                                </Badge>
                              </div>
                            </td>
                            <td className="p-3.5 text-right">
                              {activeSquad.status === "DRAFT" ? (
                                <div className="flex items-center justify-end gap-2">
                                  <Button
                                    type="button"
                                    variant={isBeingReplaced ? "primary" : "secondary"}
                                    size="sm"
                                    onClick={() =>
                                      setReplacingPlayerId(isBeingReplaced ? null : p.playerId)
                                    }
                                    disabled={savingDraft || locking}
                                    className="h-8 px-2.5 text-[11px] gap-1"
                                  >
                                    <ArrowLeftRight className="h-3 w-3" />
                                    <span>{isBeingReplaced ? "Cancel" : "Replace"}</span>
                                  </Button>
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="sm"
                                    onClick={() => handleRemoveFromDraft(p.playerId)}
                                    disabled={savingDraft || locking}
                                    className="h-8 px-2 text-rose-700 hover:bg-rose-50 hover:text-rose-800"
                                    title="Remove from draft squad"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </Button>
                                </div>
                              ) : (
                                <span className="text-[11px] font-semibold text-[#8B969E] inline-flex items-center gap-1">
                                  <Lock className="h-3 w-3" /> Locked
                                </span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="py-8 text-center text-xs text-[#8B969E] border border-dashed border-[#DCE1E3] rounded-xl bg-[#F4F3EE]/40">
                  No players currently selected in this trial squad.
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="py-10 text-center text-xs text-[#8B969E] border border-dashed border-[#DCE1E3] rounded-xl bg-[#F4F3EE]/40 space-y-2">
            <Award className="h-8 w-8 mx-auto text-[#101820]/40" />
            <p className="font-bold text-[#101820] uppercase">
              No Trial Squad Created for {trialDate}
            </p>
            <p>
              Select a sport and trial date above, then click <strong>Generate Squad</strong> to auto-select up to 5 Trial Ready players.
            </p>
          </div>
        )}

        {/* 2. Eligible Ready Pool (Unselected Players & Complete Ranking View) */}
        <div className="space-y-3 pt-2 border-t border-[#DCE1E3]">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <h4 className="text-xs font-extrabold uppercase tracking-wider text-[#101820] flex items-center gap-2">
              <Users className="h-4 w-4 text-[#101820]" />
              <span>
                Eligible Trial Ready Pool ({candidates.length} Ready
                {notReadyCount > 0 ? ` • ${notReadyCount} Not Ready Excluded` : ""})
              </span>
            </h4>
            {activeSquad && activeSquad.status === "DRAFT" && (
              <span className="text-[11px] font-semibold text-[#8B969E]">
                Unselected Ready players: {unselectedCandidates.length}
              </span>
            )}
          </div>

          {loadingCandidates ? (
            <div className="py-8 text-center text-xs text-[#8B969E]">
              Evaluating Ready athletes and single-sport match averages...
            </div>
          ) : candidates.length > 0 ? (
            <div className="overflow-x-auto border border-[#DCE1E3] rounded-xl">
              <table className="w-full min-w-[700px] text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[#DCE1E3] bg-[#F4F3EE] text-[10px] uppercase font-bold tracking-wider text-[#8B969E]">
                    <th className="p-3.5">Rank</th>
                    <th className="p-3.5">Athlete Profile</th>
                    <th className="p-3.5">Sport</th>
                    <th className="p-3.5">Attendance & Matches</th>
                    <th className="p-3.5">Avg Match Score</th>
                    <th className="p-3.5">Status</th>
                    <th className="p-3.5 text-right">Squad Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#DCE1E3] bg-white">
                  {candidates.map((cand) => {
                    const isSelected = draftSelectedSet.has(cand.playerId);
                    const canReplace =
                      activeSquad?.status === "DRAFT" &&
                      Boolean(replacingPlayerId) &&
                      !isSelected &&
                      !cand.assignedElsewhereOnDate;
                    const canAdd =
                      activeSquad?.status === "DRAFT" &&
                      !replacingPlayerId &&
                      !isSelected &&
                      !cand.assignedElsewhereOnDate &&
                      draftPlayerIds.length < 5;

                    return (
                      <tr key={cand.playerId} className="hover:bg-[#F4F3EE]/60 transition-colors">
                        <td className="p-3.5 font-mono font-bold text-[#101820]">
                          #{cand.rank}
                        </td>
                        <td className="p-3.5">
                          <div className="font-bold text-[#101820]">{cand.playerName}</div>
                          <div className="text-[11px] text-[#8B969E] font-mono">
                            {cand.playerCode} • {cand.position}
                          </div>
                        </td>
                        <td className="p-3.5 font-semibold text-[#101820]">{cand.sport}</td>
                        <td className="p-3.5">
                          <span className="font-bold text-emerald-700">
                            {cand.attendancePercentage}%
                          </span>
                          <span className="text-[#8B969E] ml-1.5">
                            ({cand.matchesPlayed} matches)
                          </span>
                        </td>
                        <td className="p-3.5">
                          {cand.hasRecordedScore && cand.averageScore !== null ? (
                            <span className="font-mono font-extrabold text-sm text-[#101820]">
                              {cand.averageScore}
                            </span>
                          ) : (
                            <Badge variant="outline" className="text-[10px] text-[#8B969E]">
                              No Recorded Score
                            </Badge>
                          )}
                        </td>
                        <td className="p-3.5">
                          {isSelected ? (
                            <Badge variant="neon" className="text-[10px]">
                              Selected
                            </Badge>
                          ) : cand.assignedElsewhereOnDate ? (
                            <Badge variant="warning" className="text-[10px]">
                              In {cand.assignedSportOnDate} Squad on Date
                            </Badge>
                          ) : autoSelectedSet.has(cand.playerId) ? (
                            <Badge variant="outline" className="text-[10px] border-rose-200 bg-rose-50 text-rose-800">
                              Removed from Auto-Pick
                            </Badge>
                          ) : (
                            <Badge variant="outline" className="text-[10px] text-[#8B969E]">
                              Not Selected
                            </Badge>
                          )}
                        </td>
                        <td className="p-3.5 text-right">
                          {!activeSquad ? (
                            <span className="text-[11px] text-[#8B969E]">
                              Generate squad first
                            </span>
                          ) : activeSquad.status === "LOCKED" ? (
                            <span className="text-[11px] text-[#8B969E]">Locked</span>
                          ) : isSelected ? (
                            <span className="text-[11px] font-bold text-emerald-700">
                              In Draft
                            </span>
                          ) : cand.assignedElsewhereOnDate ? (
                            <span className="text-[11px] text-amber-800 font-semibold">
                              Unavailable on Date
                            </span>
                          ) : canReplace ? (
                            <Button
                              type="button"
                              variant="athletic"
                              size="sm"
                              onClick={() => handleConfirmReplacement(cand.playerId)}
                              className="h-8 px-3 text-[11px]"
                            >
                              Select Replacement
                            </Button>
                          ) : canAdd ? (
                            <Button
                              type="button"
                              variant="secondary"
                              size="sm"
                              onClick={() => handleAddToDraft(cand.playerId)}
                              className="h-8 px-3 text-[11px] gap-1"
                            >
                              <Plus className="h-3 w-3" />
                              <span>Add</span>
                            </Button>
                          ) : (
                            <span className="text-[11px] text-[#8B969E]">
                              Squad Full (5/5)
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="py-8 text-center text-xs text-[#8B969E] border border-dashed border-[#DCE1E3] rounded-xl">
              <Shield className="h-8 w-8 mx-auto text-[#101820]/30 mb-2" />
              No Trial Ready players currently qualify in {selectedSport || "this sport"}.
              Players require &ge; 75% attendance and &ge; 2 matches.
            </div>
          )}
        </div>
      </CardContent>

      {/* Lock Confirmation Modal */}
      {isLockConfirmOpen && activeSquad && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-3 sm:p-4 overflow-y-auto">
          <Card className="w-full max-w-md max-h-[90vh] overflow-y-auto border-[#DCE1E3] bg-white shadow-xl my-4 sm:my-8">
            <div className="flex items-center justify-between p-5 border-b border-[#DCE1E3]">
              <div className="flex items-center gap-2">
                <Lock className="h-5 w-5 text-[#101820]" />
                <h3 className="text-base font-extrabold uppercase text-[#101820]">
                  Confirm Squad Lock
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setIsLockConfirmOpen(false)}
                className="text-[#8B969E] hover:text-[#101820]"
                aria-label="Close confirmation dialog"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="p-5 space-y-4 text-xs text-[#202A32]">
              <p className="leading-relaxed">
                Are you sure you want to permanently lock{" "}
                <strong>{activeSquad.title || `${activeSquad.sport} Trial Squad`}</strong> (
                {activeSquad.actualCount} / {activeSquad.requiredCount} Ready players)?
              </p>
              <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 font-semibold">
                Once locked, no players can be added, removed, or replaced. All backend modification endpoints will enforce immutability.
              </div>
              <div className="flex items-center justify-end gap-2.5 pt-2">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setIsLockConfirmOpen(false)}
                  disabled={locking}
                >
                  Cancel
                </Button>
                <Button
                  type="button"
                  variant="athletic"
                  size="sm"
                  onClick={handleLockSquad}
                  isLoading={locking}
                  disabled={locking}
                  className="gap-1.5"
                >
                  <Lock className="h-3.5 w-3.5" />
                  <span>Confirm &amp; Lock</span>
                </Button>
              </div>
            </div>
          </Card>
        </div>
      )}
    </Card>
  );
}

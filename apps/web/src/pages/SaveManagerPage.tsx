import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  ChevronDown,
  ChevronUp,
  Download,
  FolderOpen,
  LogOut,
  Play,
  PlusCircle,
  Trash2,
  Upload,
  Users,
} from 'lucide-react';
import { apiClient, type PlayableClubSummary, type WorldClubsResponse } from '../api/client.js';
import { useGameStore } from '../store/gameStore.js';
import {
  formatSeasonLabel,
  formatTimestamp,
  formatUsd,
  formatWeeklyWageUsd,
} from '../utils/format.js';
import { ClubBadge } from '../components/common/ClubBadge.js';
import { StatusBanner } from '../components/common/StatusBanner.js';
import { PackManagerPanel } from '../components/saves/PackManagerPanel.js';
import { SaveCheckpointsPanel } from '../components/saves/SaveCheckpointsPanel.js';

const DataGuidePage = lazy(() =>
  import('./DataGuidePage.js').then((m) => ({ default: m.DataGuidePage })),
);

/**
 * Career Save Manager, Database Pack Manager, and New Career Launch workflow.
 */
export function SaveManagerPage() {
  const auth = useGameStore((s) => s.auth);
  const saves = useGameStore((s) => s.saves);
  const packs = useGameStore((s) => s.packs);
  const activeSaveId = useGameStore((s) => s.activeSaveId);
  const statusBanner = useGameStore((s) => s.statusBanner);

  const selectSave = useGameStore((s) => s.selectSave);
  const createSave = useGameStore((s) => s.createSave);
  const deleteSave = useGameStore((s) => s.deleteSave);
  const importSave = useGameStore((s) => s.importSave);
  const closeSaveManager = useGameStore((s) => s.closeSaveManager);
  const clearStatusBanner = useGameStore((s) => s.clearStatusBanner);
  const logout = useGameStore((s) => s.logout);

  const importFileInputRef = useRef<HTMLInputElement | null>(null);
  const [importingSave, setImportingSave] = useState(false);

  const [hubView, setHubView] = useState<'hub' | 'guide'>('hub');
  const [expandedCheckpointsSaveId, setExpandedCheckpointsSaveId] = useState<string | null>(null);
  const [confirmDeleteSaveId, setConfirmDeleteSaveId] = useState<string | null>(null);

  const [selectedPackId, setSelectedPackId] = useState<string | null>(null);
  const [worldPreview, setWorldPreview] = useState<WorldClubsResponse | null>(null);
  const [worldLoading, setWorldLoading] = useState(false);
  const [worldError, setWorldError] = useState<string | null>(null);

  const [selectedNationId, setSelectedNationId] = useState<string>('');
  const [selectedTier, setSelectedTier] = useState<number>(1);
  const [selectedClubSlotKey, setSelectedClubSlotKey] = useState<string>('');

  const [managerName, setManagerName] = useState<string>(auth.username || 'Manager');
  const [saveName, setSaveName] = useState<string>('');
  const [saveNameDirty, setSaveNameDirty] = useState(false);
  const [revealAttributes, setRevealAttributes] = useState(false);
  const [creatingSave, setCreatingSave] = useState(false);

  useEffect(() => {
    if (selectedPackId && !packs.some((p) => p.id === selectedPackId)) {
      setSelectedPackId(null);
    }
  }, [packs, selectedPackId]);

  useEffect(() => {
    let cancelled = false;
    const loadClubs = async () => {
      setWorldLoading(true);
      setWorldError(null);
      try {
        const res = await apiClient.getWorldClubs(selectedPackId);
        if (cancelled) return;
        setWorldPreview(res);

        const defaultNation =
          res.nations.find((n) => n.id === selectedNationId)?.id ?? res.nations[0]?.id ?? '';
        setSelectedNationId(defaultNation);
      } catch (err) {
        if (cancelled) return;
        setWorldError(err instanceof Error ? err.message : 'Failed to load clubs preview.');
      } finally {
        if (!cancelled) setWorldLoading(false);
      }
    };
    void loadClubs();
    return () => {
      cancelled = true;
    };
  }, [selectedPackId]);

  const activeLeague = useMemo(() => {
    if (!worldPreview) return null;
    return (
      worldPreview.leagues.find(
        (l) => l.nationId === selectedNationId && l.tier === selectedTier,
      ) ??
      worldPreview.leagues.find((l) => l.nationId === selectedNationId) ??
      worldPreview.leagues[0] ??
      null
    );
  }, [worldPreview, selectedNationId, selectedTier]);

  const filteredClubs = useMemo(() => {
    if (!worldPreview || !activeLeague) return [];
    return worldPreview.clubs.filter((c) => c.leagueId === activeLeague.id);
  }, [worldPreview, activeLeague]);

  useEffect(() => {
    if (filteredClubs.length === 0) {
      setSelectedClubSlotKey('');
      return;
    }
    if (!filteredClubs.some((c) => c.slotKey === selectedClubSlotKey)) {
      setSelectedClubSlotKey(filteredClubs[0].slotKey);
    }
  }, [filteredClubs, selectedClubSlotKey]);

  const selectedClub: PlayableClubSummary | null = useMemo(
    () => filteredClubs.find((c) => c.slotKey === selectedClubSlotKey) ?? null,
    [filteredClubs, selectedClubSlotKey],
  );

  useEffect(() => {
    if (!saveNameDirty && selectedClub && worldPreview) {
      setSaveName(`${selectedClub.name} (${formatSeasonLabel(worldPreview.seasonYear)})`);
    }
  }, [saveNameDirty, selectedClub, worldPreview]);

  const handlePickClub = (club: PlayableClubSummary) => {
    setSelectedClubSlotKey(club.slotKey);
  };

  const handleLaunchCareer = async () => {
    if (!selectedClub || !managerName.trim() || !saveName.trim()) return;
    setCreatingSave(true);
    try {
      await createSave({
        name: saveName.trim(),
        managerName: managerName.trim(),
        clubSlotKey: selectedClub.slotKey,
        packId: selectedPackId,
        seasonYear: worldPreview?.seasonYear,
        ...(revealAttributes ? { revealAttributes: true } : {}),
      });
    } finally {
      setCreatingSave(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#090c12] text-[#e7edf7]">
      <header className="border-b border-[#243045] bg-[#0f141e]">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            {activeSaveId ? (
              <button
                type="button"
                onClick={closeSaveManager}
                className="inline-flex items-center gap-1.5 rounded-md border border-[#2d3c56] bg-[#151c28] px-2.5 py-1.5 text-xs font-semibold text-slate-200 hover:bg-[#1d2638]"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span>Back to Career</span>
              </button>
            ) : null}
            <div>
              <div className="fm-display text-[11px] font-bold uppercase tracking-widest text-emerald-400">
                FM-Web · {auth.language} · {auth.currency}
              </div>
              <h1 className="text-base sm:text-lg font-bold text-white">
                Career Saves & Real-World Database Hub
              </h1>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setHubView((v) => (v === 'guide' ? 'hub' : 'guide'))}
              className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                hubView === 'guide'
                  ? 'border-emerald-500/50 bg-emerald-600/20 text-emerald-200'
                  : 'border-[#2d3c56] bg-[#151c28] text-slate-200 hover:bg-[#1d2638]'
              }`}
            >
              <BookOpen className="h-3.5 w-3.5" />
              <span>{hubView === 'guide' ? 'Back to Saves & Packs' : 'Data Packs Guide'}</span>
            </button>
            {auth.username ? (
              <span className="rounded border border-[#243045] bg-[#151c28] px-2.5 py-1 text-xs text-slate-300">
                Signed in as <strong className="text-white">{auth.username}</strong>
              </span>
            ) : null}
            <button
              type="button"
              onClick={() => void logout()}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#2b3952] bg-[#151c28] px-2.5 py-1.5 text-xs font-medium text-slate-300 hover:bg-rose-950/40 hover:text-rose-200"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>Logout</span>
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-6">
        {statusBanner ? (
          <StatusBanner
            kind={statusBanner.kind}
            text={statusBanner.text}
            onDismiss={clearStatusBanner}
          />
        ) : null}

        {hubView === 'guide' ? (
          <Suspense
            fallback={
              <div className="fm-panel rounded-lg p-8 text-center text-xs text-slate-400">
                Loading Data Packs Guide...
              </div>
            }
          >
            <DataGuidePage onOpenPackManager={() => setHubView('hub')} />
          </Suspense>
        ) : (
        <>
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Existing Career Saves */}
          <section className="lg:col-span-6 fm-panel rounded-lg p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <FolderOpen className="h-4 w-4 text-emerald-400" />
                <h2 className="text-sm font-bold uppercase tracking-wider text-white">
                  Career Saves ({saves.length})
                </h2>
              </div>
              <div className="flex items-center gap-2">
                <input
                  ref={importFileInputRef}
                  type="file"
                  accept=".db,.sqlite,.sqlite3,application/x-sqlite3,application/octet-stream"
                  aria-label="Import save database file"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.currentTarget.value = '';
                    if (!file) return;
                    setImportingSave(true);
                    void importSave(file).finally(() => setImportingSave(false));
                  }}
                />
                <button
                  type="button"
                  disabled={importingSave}
                  onClick={() => importFileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded border border-emerald-500/45 bg-emerald-500/15 px-2.5 py-1 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/25 disabled:opacity-50 transition-colors"
                >
                  <Upload className="h-3.5 w-3.5" />
                  <span>{importingSave ? 'Importing...' : 'Import Save (.db)'}</span>
                </button>
              </div>
            </div>

            {saves.length === 0 ? (
              <div className="rounded-md border border-dashed border-[#293750] bg-[#0b0f17] p-6 text-center text-xs text-slate-400">
                No career saves yet. Select a club in <strong className="text-slate-200">Start New Career</strong> below to begin.
              </div>
            ) : (
              <ul className="space-y-3">
                {saves.map((save) => {
                  const isExpanded = expandedCheckpointsSaveId === save.id;
                  const isConfirmingDelete = confirmDeleteSaveId === save.id;
                  const isActive = activeSaveId === save.id;
                  return (
                    <li
                      key={save.id}
                      className={`rounded-md border p-3 transition-colors ${
                        isActive
                          ? 'border-emerald-500/50 bg-[#141d2b]'
                          : 'border-[#25324a] bg-[#0e131d]'
                      }`}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-bold text-sm text-white truncate">
                              {save.name}
                            </span>
                            {isActive ? (
                              <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-bold uppercase text-emerald-300 border border-emerald-500/30">
                                Active
                              </span>
                            ) : null}
                            <span className="rounded bg-[#1a2436] px-1.5 py-0.5 text-[10px] text-slate-300">
                              {save.packName || 'Starter World'}
                            </span>
                          </div>
                          <div className="text-xs text-slate-300">
                            <strong className="text-slate-100">{save.clubName}</strong> · Mgr.{' '}
                            {save.managerName}
                          </div>
                          <div className="fm-tabular flex flex-wrap items-center gap-3 text-[11px] text-slate-400">
                            <span>Season {formatSeasonLabel(save.seasonYear)}</span>
                            <span>Date: {save.currentDate}</span>
                            <span>Played: {formatTimestamp(save.lastPlayedAt)}</span>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => void selectSave(save.id)}
                            className="inline-flex items-center gap-1 rounded bg-emerald-600 px-2.5 py-1.5 text-xs font-bold text-white hover:bg-emerald-500"
                          >
                            <Play className="h-3.5 w-3.5 fill-current" />
                            <span>Resume</span>
                          </button>

                          <button
                            type="button"
                            onClick={() =>
                              setExpandedCheckpointsSaveId(isExpanded ? null : save.id)
                            }
                            className="inline-flex items-center gap-1 rounded border border-[#2d3c56] bg-[#151c28] px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-[#1c2638]"
                          >
                            <span>Checkpoints</span>
                            {isExpanded ? (
                              <ChevronUp className="h-3.5 w-3.5" />
                            ) : (
                              <ChevronDown className="h-3.5 w-3.5" />
                            )}
                          </button>

                          <a
                            href={`/api/saves/${encodeURIComponent(save.id)}/download`}
                            download={`${save.id}.db`}
                            title="Download SQLite .db file"
                            className="inline-flex items-center gap-1 rounded border border-[#2d3c56] bg-[#151c28] px-2 py-1.5 text-xs font-medium text-slate-300 hover:bg-[#1c2638] hover:text-white"
                          >
                            <Download className="h-3.5 w-3.5" />
                            <span>.db</span>
                          </a>

                          {isConfirmingDelete ? (
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => {
                                  setConfirmDeleteSaveId(null);
                                  void deleteSave(save.id);
                                }}
                                className="rounded bg-rose-600 px-2 py-1.5 text-[11px] font-bold text-white hover:bg-rose-500"
                              >
                                Confirm
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteSaveId(null)}
                                className="rounded border border-[#2d3c56] px-2 py-1.5 text-[11px] text-slate-300 hover:text-white"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteSaveId(save.id)}
                              aria-label={`Delete save ${save.name}`}
                              className="rounded border border-transparent p-1.5 text-slate-400 hover:border-rose-500/30 hover:bg-rose-950/35 hover:text-rose-300"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </div>

                      {isExpanded ? (
                        <SaveCheckpointsPanel saveId={save.id} saveDate={save.currentDate} />
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {/* Database Pack Manager */}
          <div className="lg:col-span-6">
            <PackManagerPanel
              packs={packs}
              selectedPackId={selectedPackId}
              onSelectPackForNewCareer={(packId) => setSelectedPackId(packId)}
              onPackDeleted={(packId) => {
                if (selectedPackId === packId) {
                  setSelectedPackId(null);
                }
              }}
            />
          </div>
        </div>

        {/* New Career Flow */}
        <section className="fm-panel rounded-lg p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1f293d] pb-3">
            <div className="flex items-center gap-2">
              <PlusCircle className="h-4 w-4 text-emerald-400" />
              <h2 className="text-sm font-bold uppercase tracking-wider text-white">
                Start New Career
              </h2>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <label
                htmlFor="fm-world-source"
                className="text-xs font-medium text-slate-400"
              >
                Database:
              </label>
              <select
                id="fm-world-source"
                value={selectedPackId ?? ''}
                onChange={(e) => setSelectedPackId(e.target.value || null)}
                className="rounded border border-[#2d3c56] bg-[#0b0f17] px-2.5 py-1.5 text-xs text-white focus:border-emerald-500 focus:outline-none"
              >
                <option value="">Starter World (2025/26)</option>
                {packs.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.seasonYear})
                  </option>
                ))}
              </select>
            </div>
          </div>

          {worldError ? (
            <div className="rounded border border-rose-500/40 bg-rose-950/35 p-3 text-xs text-rose-200">
              {worldError}
            </div>
          ) : null}

          {worldPreview ? (
            <div className="space-y-4">
              {/* Nation & Division Filter Bar */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Nations">
                  {worldPreview.nations.map((nation) => {
                    const active = nation.id === selectedNationId;
                    return (
                      <button
                        key={nation.id}
                        type="button"
                        onClick={() => setSelectedNationId(nation.id)}
                        className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                          active
                            ? 'bg-emerald-600 text-white'
                            : 'border border-[#26334a] bg-[#0d121c] text-slate-300 hover:bg-[#161e2e]'
                        }`}
                      >
                        {nation.name}
                      </button>
                    );
                  })}
                </div>

                <div className="inline-flex flex-wrap rounded-md border border-[#26334a] bg-[#0d121c] p-0.5">
                  {(worldPreview?.leagues ?? [])
                    .filter((l) => l.nationId === selectedNationId)
                    .sort((a, b) => a.tier - b.tier)
                    .map((lg) => (
                      <button
                        key={lg.id}
                        type="button"
                        onClick={() => setSelectedTier(lg.tier)}
                        className={`rounded px-3 py-1 text-xs font-semibold transition-colors ${
                          (activeLeague?.tier ?? selectedTier) === lg.tier
                            ? 'bg-[#1f2c42] text-white'
                            : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {lg.tier === 1
                          ? '1st Division'
                          : lg.tier === 2
                            ? '2nd Division'
                            : lg.tier === 3
                              ? '3rd Division'
                              : `${lg.tier}th Division`}
                      </button>
                    ))}
                </div>
              </div>

              {activeLeague ? (
                <div className="flex items-center justify-between text-xs text-slate-400">
                  <span>
                    Division: <strong className="text-slate-200">{activeLeague.name}</strong>
                  </span>
                  <span className="fm-tabular">{filteredClubs.length} clubs</span>
                </div>
              ) : null}

              {/* Club Grid */}
              {worldLoading ? (
                <div className="py-8 text-center text-xs text-slate-400">Loading clubs...</div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 max-h-80 overflow-y-auto pr-1">
                  {filteredClubs.map((club) => {
                    const isSelected = club.slotKey === selectedClubSlotKey;
                    return (
                      <button
                        key={club.id}
                        type="button"
                        onClick={() => handlePickClub(club)}
                        className={`text-left rounded-md border p-3 transition-all ${
                          isSelected
                            ? 'border-emerald-500 bg-[#152030] ring-1 ring-emerald-500/40'
                            : 'border-[#243045] bg-[#0d121c] hover:border-[#374a6b] hover:bg-[#131a27]'
                        }`}
                      >
                        <div className="flex items-center gap-2.5">
                          <ClubBadge
                            name={club.name}
                            shortName={club.shortName}
                            primaryColor={club.primaryColor}
                            secondaryColor={club.secondaryColor}
                            size="sm"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-xs font-bold text-white">
                              {club.name}
                            </div>
                            <div className="truncate text-[11px] text-slate-400">
                              {club.stadiumName} ({club.stadiumCapacity.toLocaleString('en-US')})
                            </div>
                          </div>
                        </div>

                        <div className="mt-2.5 grid grid-cols-3 gap-1 border-t border-[#1e283a] pt-2 text-[11px]">
                          <div>
                            <div className="text-[10px] text-slate-500">Transfer</div>
                            <div className="fm-tabular font-semibold text-emerald-300">
                              {formatUsd(club.transferBudgetUsd)}
                            </div>
                          </div>
                          <div>
                            <div className="text-[10px] text-slate-500">Wage</div>
                            <div className="fm-tabular font-semibold text-slate-200">
                              {formatWeeklyWageUsd(club.wageBudgetWeeklyUsd)}
                            </div>
                          </div>
                          <div className="text-right">
                            <div className="text-[10px] text-slate-500">Rep / Squad</div>
                            <div className="fm-tabular font-semibold text-amber-300">
                              {club.reputation} · {club.squadSize}
                            </div>
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Selected Club & Launch Form */}
              {selectedClub ? (
                <div className="rounded-md border border-[#2c3b55] bg-[#0c111b] p-4 flex flex-col lg:flex-row lg:items-end justify-between gap-4">
                  <div className="flex items-center gap-3 min-w-0">
                    <ClubBadge
                      name={selectedClub.name}
                      shortName={selectedClub.shortName}
                      primaryColor={selectedClub.primaryColor}
                      secondaryColor={selectedClub.secondaryColor}
                      size="lg"
                    />
                    <div className="min-w-0 space-y-0.5">
                      <div className="text-sm font-bold text-white truncate">
                        {selectedClub.name}
                      </div>
                      <div className="text-xs text-slate-400">
                        {activeLeague?.name} · {selectedClub.stadiumName}
                      </div>
                      <div className="fm-tabular flex flex-wrap items-center gap-3 text-[11px] text-slate-300">
                        <span>Transfer: {formatUsd(selectedClub.transferBudgetUsd)}</span>
                        <span>Wage: {formatWeeklyWageUsd(selectedClub.wageBudgetWeeklyUsd)}</span>
                        <span className="inline-flex items-center gap-1">
                          <Users className="h-3 w-3 text-slate-400" />
                          {selectedClub.squadSize} players
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 lg:w-[540px]">
                    <div>
                      <label
                        htmlFor="fm-new-manager"
                        className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-slate-400"
                      >
                        Manager Name
                      </label>
                      <input
                        id="fm-new-manager"
                        type="text"
                        value={managerName}
                        onChange={(e) => setManagerName(e.target.value)}
                        className="w-full rounded border border-[#2b3952] bg-[#111621] px-2.5 py-1.5 text-xs text-white focus:border-emerald-500 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="fm-new-save-name"
                        className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-slate-400"
                      >
                        Save Name
                      </label>
                      <input
                        id="fm-new-save-name"
                        type="text"
                        value={saveName}
                        onChange={(e) => {
                          setSaveNameDirty(true);
                          setSaveName(e.target.value);
                        }}
                        className="w-full rounded border border-[#2b3952] bg-[#111621] px-2.5 py-1.5 text-xs text-white focus:border-emerald-500 focus:outline-none"
                      />
                    </div>
                    <div className="flex items-end">
                      <button
                        type="button"
                        onClick={() => void handleLaunchCareer()}
                        disabled={creatingSave || !managerName.trim() || !saveName.trim()}
                        className="w-full rounded bg-emerald-600 px-4 py-1.5 text-xs font-bold uppercase tracking-wide text-white hover:bg-emerald-500 disabled:opacity-50"
                      >
                        {creatingSave ? 'Creating Save...' : 'Launch Career'}
                      </button>
                    </div>
                  </div>
                  <label className="mt-2.5 inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={revealAttributes}
                      onChange={(e) => setRevealAttributes(e.target.checked)}
                      className="rounded border-[#2b3952] bg-[#111621] text-emerald-500 focus:ring-emerald-500"
                    />
                    <span>Reveal All Attributes (Disable Scouting Fog-of-War)</span>
                  </label>
                </div>
              ) : null}
            </div>
          ) : null}
        </section>
        </>
        )}
      </main>
    </div>
  );
}

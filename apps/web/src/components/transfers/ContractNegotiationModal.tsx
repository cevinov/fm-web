import { useEffect, useMemo, useRef, useState } from 'react';
import type {
  AgreedPlayingTime,
  ContractNegotiation,
  ContractNegotiationType,
  PendingTransfer,
  Player,
} from '@fm-web/engine';
import {
  AlertTriangle,
  CheckCircle2,
  FileSignature,
  ShieldAlert,
  Sparkles,
  X,
  XCircle,
} from 'lucide-react';
import { apiClient } from '../../api/client.js';
import { useGameStore } from '../../store/gameStore.js';
import { formatUsd, formatWeeklyWageUsd } from '../../utils/format.js';
import { formatPlayingTime, getPositionBadgeClass } from '../../utils/playerStyles.js';

const PLAYING_TIME_OPTIONS: readonly AgreedPlayingTime[] = [
  'STAR_PLAYER',
  'IMPORTANT_PLAYER',
  'REGULAR_STARTER',
  'SQUAD_PLAYER',
  'IMPACT_SUB',
  'FRINGE_PLAYER',
  'YOUTH_PROSPECT',
];

const CONTRACT_TYPE_LABELS: Record<ContractNegotiationType, string> = {
  TRANSFER: 'Transfer Signing',
  FREE_AGENT: 'Free Agent Signing',
  BOSMAN: 'Bosman Pre-Contract',
  RENEWAL: 'Contract Renewal',
};

function getPatienceBarClass(patience: number): string {
  if (patience >= 60) return 'bg-emerald-500';
  if (patience >= 30) return 'bg-amber-500';
  return 'bg-rose-500';
}

function parseNonNegative(value: string): number {
  const n = Number.parseFloat(value);
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : 0;
}

/**
 * Live Player Agent Contract Negotiation Room modal.
 * Starts or resumes contract talks (`TRANSFER`, `FREE_AGENT`, `BOSMAN`, `RENEWAL`, or loan buyout),
 * shows agent opening/counter demands, agent patience bar, wage-cap & FFP alerts,
 * live round-by-round transcript, and completion banner on signature.
 */
export function ContractNegotiationModal() {
  const activeSaveId = useGameStore((s) => s.activeSaveId);
  const dashboard = useGameStore((s) => s.dashboard);
  const transfersHub = useGameStore((s) => s.transfersHub);
  const transfersHubLoading = useGameStore((s) => s.transfersHubLoading);
  const squadPlayers = useGameStore((s) => s.squadPlayers);
  const contractModalTarget = useGameStore((s) => s.contractModalTarget);
  const transferActionLoading = useGameStore((s) => s.transferActionLoading);

  const loadTransfersHub = useGameStore((s) => s.loadTransfersHub);
  const closeContractModal = useGameStore((s) => s.closeContractModal);
  const startContractNegotiation = useGameStore((s) => s.startContractNegotiation);
  const submitContractOffer = useGameStore((s) => s.submitContractOffer);
  const withdrawContractNegotiation = useGameStore((s) => s.withdrawContractNegotiation);

  const [negotiation, setNegotiation] = useState<ContractNegotiation | null>(null);
  const [fetchedPlayer, setFetchedPlayer] = useState<Player | null>(null);
  const [initializing, setInitializing] = useState(false);
  const [initError, setInitError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [signedPendingTransfer, setSignedPendingTransfer] = useState<PendingTransfer | null>(null);
  const [isSigned, setIsSigned] = useState(false);

  // Contract offer form controls
  const [wageWeeklyStr, setWageWeeklyStr] = useState('50000');
  const [contractYears, setContractYears] = useState(3);
  const [agreedPlayingTime, setAgreedPlayingTime] =
    useState<AgreedPlayingTime>('REGULAR_STARTER');
  const [signingBonusStr, setSigningBonusStr] = useState('0');
  const [appearanceBonusStr, setAppearanceBonusStr] = useState('0');
  const [goalBonusStr, setGoalBonusStr] = useState('0');
  const [cleanSheetBonusStr, setCleanSheetBonusStr] = useState('0');
  const [releaseClauseStr, setReleaseClauseStr] = useState('');

  const startedKeyRef = useRef<string | null>(null);
  const hubHydrateKeyRef = useRef<string | null>(null);

  const hubNegotiation = useMemo(() => {
    if (!contractModalTarget?.negotiationId || !transfersHub) return null;
    return (
      transfersHub.contractNegotiations.find((n) => n.id === contractModalTarget.negotiationId) ??
      null
    );
  }, [contractModalTarget?.negotiationId, transfersHub]);

  const resolvedPlayer: Player | null = useMemo(() => {
    if (!contractModalTarget) return null;
    if (contractModalTarget.player) return contractModalTarget.player;
    if (fetchedPlayer && fetchedPlayer.id === contractModalTarget.playerId) return fetchedPlayer;
    return squadPlayers.find((p) => p.id === contractModalTarget.playerId) ?? null;
  }, [contractModalTarget, fetchedPlayer, squadPlayers]);

  const syncFormFromDemand = (neg: ContractNegotiation) => {
    const d = neg.currentDemand;
    setWageWeeklyStr(String(Math.round(d.wageWeeklyUsd)));
    setContractYears(Math.min(5, Math.max(1, Math.round(d.contractYears))));
    setAgreedPlayingTime(d.agreedPlayingTime);
    setSigningBonusStr(String(Math.round(d.signingBonusUsd)));
    setAppearanceBonusStr(String(Math.round(d.appearanceBonusUsd)));
    setGoalBonusStr(String(Math.round(d.goalBonusUsd)));
    setCleanSheetBonusStr(String(Math.round(d.cleanSheetBonusUsd)));
    setReleaseClauseStr(d.releaseClauseUsd ? String(Math.round(d.releaseClauseUsd)) : '');
  };

  // Start or hydrate contract negotiation once per opened target
  useEffect(() => {
    if (!contractModalTarget || !activeSaveId) {
      startedKeyRef.current = null;
      hubHydrateKeyRef.current = null;
      return;
    }

    if (transfersHub) {
      hubHydrateKeyRef.current = null;
    }

    const existing = hubNegotiation ?? contractModalTarget.negotiation;
    if (existing) {
      const existingKey = `existing:${activeSaveId}:${existing.id}`;
      if (startedKeyRef.current === existingKey) return;
      startedKeyRef.current = existingKey;
      setNegotiation(existing);
      setIsSigned(existing.status === 'ACCEPTED' || existing.status === 'COMPLETED');
      setInitError(null);
      setSubmitError(null);
      syncFormFromDemand(existing);
      return;
    }

    if (contractModalTarget.negotiationId && !transfersHub) {
      const hydrateKey = `${activeSaveId}:${contractModalTarget.negotiationId}`;
      if (!transfersHubLoading && hubHydrateKeyRef.current !== hydrateKey) {
        hubHydrateKeyRef.current = hydrateKey;
        void loadTransfersHub({ silent: true });
      }
      return;
    }

    const key = [
      activeSaveId,
      contractModalTarget.playerId,
      contractModalTarget.negotiationType,
      contractModalTarget.linkedOfferId ?? '',
      contractModalTarget.linkedLoanId ?? '',
    ].join(':');

    if (startedKeyRef.current === key) return;
    startedKeyRef.current = key;

    setInitializing(true);
    setInitError(null);
    setSubmitError(null);
    setIsSigned(false);
    setSignedPendingTransfer(null);
    setNegotiation(null);

    void startContractNegotiation({
      playerId: contractModalTarget.playerId,
      negotiationType: contractModalTarget.negotiationType,
      linkedOfferId: contractModalTarget.linkedOfferId ?? undefined,
      linkedLoanId: contractModalTarget.linkedLoanId ?? undefined,
    }).then((created) => {
      setInitializing(false);
      if (created) {
        setNegotiation(created);
        syncFormFromDemand(created);
      } else {
        const latestBanner = useGameStore.getState().statusBanner;
        setInitError(latestBanner?.text ?? 'Unable to open contract negotiations with the agent.');
      }
    });
  }, [
    contractModalTarget,
    activeSaveId,
    hubNegotiation,
    transfersHub,
    transfersHubLoading,
    loadTransfersHub,
    startContractNegotiation,
  ]);

  // Fetch player profile if name/position not available yet
  useEffect(() => {
    if (!activeSaveId || !contractModalTarget?.playerId || resolvedPlayer) return;
    let cancelled = false;
    void apiClient
      .getPlayerProfile(activeSaveId, contractModalTarget.playerId)
      .then((res) => {
        if (!cancelled) setFetchedPlayer(res.player);
      })
      .catch(() => {
        // Ignore if lookup unavailable
      });
    return () => {
      cancelled = true;
    };
  }, [activeSaveId, contractModalTarget?.playerId, resolvedPlayer]);

  if (!contractModalTarget) return null;

  const ffp = transfersHub?.ffp ?? dashboard?.ffpStatus ?? null;
  const availableWageBudgetUsd =
    transfersHub?.finances.availableWeeklyWagesUsd ?? dashboard?.club.wageBudgetWeeklyUsd ?? 0;
  const availableTransferBudgetUsd =
    transfersHub?.finances.availableTransferBudgetUsd ?? dashboard?.club.transferBudgetUsd ?? 0;

  const offeredWageUsd = parseNonNegative(wageWeeklyStr);
  const signingBonusUsd = parseNonNegative(signingBonusStr);
  const appearanceBonusUsd = parseNonNegative(appearanceBonusStr);
  const goalBonusUsd = parseNonNegative(goalBonusStr);
  const cleanSheetBonusUsd = parseNonNegative(cleanSheetBonusStr);
  const releaseClauseUsd = releaseClauseStr.trim() ? parseNonNegative(releaseClauseStr) : null;

  // For renewals, only incremental wage increase counts against available weekly wages
  const effectiveWageDelta =
    contractModalTarget.negotiationType === 'RENEWAL' && resolvedPlayer
      ? Math.max(0, offeredWageUsd - resolvedPlayer.wageWeeklyUsd)
      : offeredWageUsd;

  const exceedsWageCap = effectiveWageDelta > availableWageBudgetUsd;
  const exceedsSigningBudget = signingBonusUsd > availableTransferBudgetUsd;

  const playerName = resolvedPlayer?.name ?? hubNegotiation?.playerName ?? 'Player';
  const playerPosition = resolvedPlayer?.primaryPosition ?? hubNegotiation?.playerPosition ?? 'MC';
  const patience = negotiation?.patience ?? 100;
  const round = negotiation?.round ?? 1;

  const canSubmit =
    negotiation !== null &&
    !isSigned &&
    (negotiation.status === 'OPEN' || negotiation.status === 'COUNTERED');

  const isBrokenDown =
    negotiation !== null &&
    (negotiation.status === 'WALKED_AWAY' ||
      negotiation.status === 'WITHDRAWN' ||
      negotiation.status === 'EXPIRED');

  const handleSubmitOffer = async () => {
    if (!negotiation) return;
    setSubmitError(null);
    const res = await submitContractOffer(negotiation.id, {
      wageWeeklyUsd: Math.max(500, offeredWageUsd),
      contractYears,
      agreedPlayingTime,
      appearanceBonusUsd,
      goalBonusUsd,
      cleanSheetBonusUsd,
      releaseClauseUsd: releaseClauseUsd && releaseClauseUsd > 0 ? releaseClauseUsd : null,
      signingBonusUsd,
    });
    if (res) {
      setNegotiation(res.negotiation);
      if (res.signed) {
        setIsSigned(true);
        setSignedPendingTransfer(res.pendingTransfer);
      } else if (res.negotiation.status === 'COUNTERED') {
        syncFormFromDemand(res.negotiation);
      }
    } else {
      const latestBanner = useGameStore.getState().statusBanner;
      if (latestBanner?.kind === 'error') {
        setSubmitError(latestBanner.text);
      }
    }
  };

  const handleWalkAway = async () => {
    if (!negotiation) {
      closeContractModal();
      return;
    }
    const res = await withdrawContractNegotiation(negotiation.id);
    if (res) {
      setNegotiation(res.negotiation);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Contract Negotiation"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs"
    >
      <div className="fm-panel w-full max-w-3xl max-h-[90vh] overflow-y-auto rounded-lg border border-[#2d3d59] bg-[#0e131e] shadow-2xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-[#243045] bg-[#0b0f17] px-5 py-3.5">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <FileSignature className="h-4 w-4 text-emerald-400" />
              <h2 className="text-sm font-bold uppercase tracking-wider text-white">
                Agent Contract Negotiation Room
              </h2>
              <span className="rounded border border-sky-500/40 bg-sky-500/15 px-2 py-0.5 text-[10px] font-bold uppercase text-sky-300">
                {contractModalTarget.linkedLoanId
                  ? 'Loan Buyout'
                  : CONTRACT_TYPE_LABELS[contractModalTarget.negotiationType]}
              </span>
              {negotiation ? (
                <span className="rounded border border-[#2d3d59] bg-[#141b29] px-2 py-0.5 text-[10px] font-bold uppercase text-slate-200">
                  {negotiation.status.replace(/_/g, ' ')}
                </span>
              ) : null}
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="text-sm font-bold text-white">{playerName}</span>
              <span
                className={`rounded border px-1.5 py-0.5 text-[10px] font-bold uppercase ${getPositionBadgeClass(playerPosition)}`}
              >
                {playerPosition}
              </span>
              {resolvedPlayer ? (
                <span className="fm-tabular text-slate-400">
                  Age {resolvedPlayer.age} · Current Wage{' '}
                  {formatWeeklyWageUsd(resolvedPlayer.wageWeeklyUsd)}
                </span>
              ) : null}
            </div>
          </div>

          <button
            type="button"
            aria-label="Close contract negotiation"
            onClick={closeContractModal}
            className="rounded-md border border-[#2a3852] bg-[#141b29] p-1.5 text-slate-400 hover:bg-[#1d2738] hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {initializing ? (
            <div className="rounded-md border border-[#1f293d] bg-[#0b0f17] p-8 text-center text-xs text-slate-300">
              Opening talks with the player&apos;s agent...
            </div>
          ) : initError ? (
            <div
              role="alert"
              className="rounded-md border border-rose-500/50 bg-rose-950/45 p-4 text-xs text-rose-200 space-y-2"
            >
              <div className="font-bold">Could not start contract talks</div>
              <div>{initError}</div>
            </div>
          ) : negotiation ? (
            <>
              {/* Telemetry Bar: Agent Patience, Round Badge, Wage Cap */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 rounded-md border border-[#1f293d] bg-[#0b0f17] p-3 text-xs">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-semibold uppercase tracking-wide text-slate-400">
                      Agent Patience
                    </span>
                    <span className="fm-tabular font-bold text-white">{patience}%</span>
                  </div>
                  <div
                    role="progressbar"
                    aria-label="Agent patience"
                    aria-valuenow={patience}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    className="h-2 w-full overflow-hidden rounded-full bg-[#1a2233]"
                  >
                    <div
                      className={`h-full transition-all ${getPatienceBarClass(patience)}`}
                      style={{ width: `${Math.max(0, Math.min(100, patience))}%` }}
                    />
                  </div>
                </div>

                <div className="flex flex-col justify-center">
                  <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                    Negotiation Round
                  </span>
                  <span className="fm-tabular mt-0.5 text-sm font-bold text-sky-300">
                    Round {round} / 5
                  </span>
                </div>

                <div className="flex flex-col justify-center">
                  <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                    Available Weekly Wages
                  </span>
                  <span
                    className={`fm-tabular mt-0.5 text-sm font-bold ${
                      availableWageBudgetUsd < 0 ? 'text-rose-300' : 'text-emerald-300'
                    }`}
                  >
                    {formatWeeklyWageUsd(availableWageBudgetUsd)}
                  </span>
                </div>
              </div>

              {/* Wage-Cap & FFP Alerts */}
              {exceedsWageCap && canSubmit ? (
                <div
                  role="alert"
                  className="flex items-center gap-2 rounded-md border border-amber-500/50 bg-amber-950/40 px-3 py-2 text-xs text-amber-200"
                >
                  <AlertTriangle className="h-4 w-4 text-amber-400 shrink-0" />
                  <span>
                    Offered wage ({formatWeeklyWageUsd(offeredWageUsd)}) exceeds available weekly
                    wage budget ({formatWeeklyWageUsd(availableWageBudgetUsd)}).
                  </span>
                </div>
              ) : null}

              {exceedsSigningBudget && canSubmit ? (
                <div className="flex items-center gap-2 rounded-md border border-amber-500/45 bg-amber-950/35 px-3 py-2 text-xs text-amber-200">
                  <AlertTriangle className="h-4 w-4 text-amber-400 shrink-0" />
                  <span>
                    Signing bonus ({formatUsd(signingBonusUsd)}) exceeds available transfer budget (
                    {formatUsd(availableTransferBudgetUsd)}).
                  </span>
                </div>
              ) : null}

              {ffp?.status === 'EMBARGO' ? (
                <div className="flex items-center gap-2 rounded-md border border-rose-500/45 bg-rose-950/40 px-3 py-2 text-xs text-rose-200">
                  <ShieldAlert className="h-4 w-4 text-rose-400 shrink-0" />
                  <span>
                    FFP Embargo active — Free Agents, Bosman pre-contracts, and renewals remain
                    allowed strictly within your available weekly wage budget.
                  </span>
                </div>
              ) : null}

              {submitError ? (
                <div
                  role="alert"
                  className="rounded-md border border-rose-500/50 bg-rose-950/45 px-3 py-2 text-xs text-rose-200"
                >
                  {submitError}
                </div>
              ) : null}

              {/* Completion Banner on Signature */}
              {isSigned ? (
                <div className="rounded-md border border-emerald-500/55 bg-emerald-950/45 p-4 space-y-2">
                  <div className="flex items-center gap-2 text-sm font-bold text-emerald-200">
                    <CheckCircle2 className="h-5 w-5 text-emerald-400" />
                    <span>
                      {signedPendingTransfer
                        ? `Contract Signed! Scheduled for ${signedPendingTransfer.effectiveDate}`
                        : `Contract Signed! ${playerName} has committed to the club.`}
                    </span>
                  </div>
                  <div className="fm-tabular text-xs text-emerald-100/85">
                    Agreed Terms: {formatWeeklyWageUsd(negotiation.lastOffer?.wageWeeklyUsd ?? offeredWageUsd)} ·{' '}
                    {negotiation.lastOffer?.contractYears ?? contractYears} years ·{' '}
                    {formatPlayingTime(
                      negotiation.lastOffer?.agreedPlayingTime ?? agreedPlayingTime,
                    )}
                    . Squad roster and club budgets have been updated.
                  </div>
                </div>
              ) : null}

              {isBrokenDown ? (
                <div className="rounded-md border border-rose-500/45 bg-rose-950/40 p-3.5 flex items-center gap-2 text-xs text-rose-200">
                  <XCircle className="h-4 w-4 text-rose-400 shrink-0" />
                  <span>
                    Contract talks ended ({negotiation.status.replace(/_/g, ' ')}).
                  </span>
                </div>
              ) : null}

              {/* Agent Current Demands Summary Card */}
              <div className="rounded-md border border-[#1f293d] bg-[#0b0f17] p-3.5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-amber-300">
                    Agent Current Demands
                  </span>
                  {canSubmit ? (
                    <button
                      type="button"
                      onClick={() => syncFormFromDemand(negotiation)}
                      className="inline-flex items-center gap-1 rounded border border-emerald-500/45 bg-emerald-500/15 px-2.5 py-1 text-[11px] font-bold text-emerald-200 hover:bg-emerald-500/25 transition-colors"
                    >
                      <Sparkles className="h-3 w-3" />
                      <span>Match Agent Demands</span>
                    </button>
                  ) : null}
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 text-xs">
                  <div className="rounded border border-[#1a2233] bg-[#111621] p-2">
                    <div className="text-[10px] uppercase text-slate-500">Weekly Wage</div>
                    <div className="fm-tabular font-bold text-emerald-300">
                      {formatWeeklyWageUsd(negotiation.currentDemand.wageWeeklyUsd)}
                    </div>
                  </div>
                  <div className="rounded border border-[#1a2233] bg-[#111621] p-2">
                    <div className="text-[10px] uppercase text-slate-500">Length</div>
                    <div className="fm-tabular font-bold text-white">
                      {negotiation.currentDemand.contractYears} yrs
                    </div>
                  </div>
                  <div className="rounded border border-[#1a2233] bg-[#111621] p-2">
                    <div className="text-[10px] uppercase text-slate-500">Playing Time</div>
                    <div className="font-semibold text-slate-200 truncate">
                      {formatPlayingTime(negotiation.currentDemand.agreedPlayingTime)}
                    </div>
                  </div>
                  <div className="rounded border border-[#1a2233] bg-[#111621] p-2">
                    <div className="text-[10px] uppercase text-slate-500">Signing Bonus</div>
                    <div className="fm-tabular font-bold text-sky-300">
                      {formatUsd(negotiation.currentDemand.signingBonusUsd)}
                    </div>
                  </div>
                  <div className="rounded border border-[#1a2233] bg-[#111621] p-2">
                    <div className="text-[10px] uppercase text-slate-500">Release Clause</div>
                    <div className="fm-tabular font-semibold text-slate-200">
                      {negotiation.currentDemand.releaseClauseUsd
                        ? formatUsd(negotiation.currentDemand.releaseClauseUsd)
                        : 'None'}
                    </div>
                  </div>
                  <div className="rounded border border-[#1a2233] bg-[#111621] p-2">
                    <div className="text-[10px] uppercase text-slate-500">Match Bonuses</div>
                    <div className="fm-tabular text-[11px] font-semibold text-slate-300">
                      {formatUsd(negotiation.currentDemand.appearanceBonusUsd)} /{' '}
                      {formatUsd(negotiation.currentDemand.goalBonusUsd)}
                    </div>
                  </div>
                </div>
              </div>

              {/* Contract Proposal Controls */}
              {canSubmit ? (
                <div className="rounded-md border border-[#1f293d] bg-[#0b0f17] p-4 space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <label className="block space-y-1 text-xs">
                      <span className="flex items-center justify-between text-slate-300 font-semibold">
                        <span>Weekly Wage (USD)</span>
                        <span className="fm-tabular text-emerald-300">
                          {formatWeeklyWageUsd(offeredWageUsd)}
                        </span>
                      </span>
                      <input
                        type="number"
                        aria-label="Weekly Wage (USD)"
                        min={500}
                        step={5_000}
                        value={wageWeeklyStr}
                        onChange={(e) => setWageWeeklyStr(e.target.value)}
                        className="fm-tabular w-full rounded-md border border-[#2b3952] bg-[#111621] px-3 py-2 text-xs text-white focus:border-emerald-500 focus:outline-none"
                      />
                    </label>

                    <div className="space-y-1 text-xs">
                      <span className="block text-slate-300 font-semibold">
                        Contract Length (Years)
                      </span>
                      <div className="grid grid-cols-5 gap-1">
                        {[1, 2, 3, 4, 5].map((yr) => (
                          <button
                            key={yr}
                            type="button"
                            aria-pressed={contractYears === yr}
                            onClick={() => setContractYears(yr)}
                            className={`fm-tabular rounded-md py-2 text-xs font-bold transition-colors ${
                              contractYears === yr
                                ? 'bg-emerald-600 text-white'
                                : 'border border-[#2b3952] bg-[#111621] text-slate-300 hover:bg-[#1a2335]'
                            }`}
                          >
                            {yr}y
                          </button>
                        ))}
                      </div>
                    </div>

                    <label className="block space-y-1 text-xs">
                      <span className="text-slate-300 font-semibold">Agreed Playing Time</span>
                      <select
                        aria-label="Agreed Playing Time"
                        value={agreedPlayingTime}
                        onChange={(e) =>
                          setAgreedPlayingTime(e.target.value as AgreedPlayingTime)
                        }
                        className="w-full rounded-md border border-[#2b3952] bg-[#111621] px-3 py-2 text-xs text-white focus:border-emerald-500 focus:outline-none"
                      >
                        {PLAYING_TIME_OPTIONS.map((opt) => (
                          <option key={opt} value={opt}>
                            {formatPlayingTime(opt)}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                    <label className="block space-y-1 text-xs">
                      <span className="text-slate-400">Signing Bonus</span>
                      <input
                        type="number"
                        aria-label="Signing Bonus (USD)"
                        min={0}
                        step={100_000}
                        value={signingBonusStr}
                        onChange={(e) => setSigningBonusStr(e.target.value)}
                        className="fm-tabular w-full rounded-md border border-[#2b3952] bg-[#111621] px-2.5 py-1.5 text-xs text-white focus:border-emerald-500 focus:outline-none"
                      />
                    </label>

                    <label className="block space-y-1 text-xs">
                      <span className="text-slate-400">App Bonus</span>
                      <input
                        type="number"
                        aria-label="Appearance Bonus (USD)"
                        min={0}
                        step={1_000}
                        value={appearanceBonusStr}
                        onChange={(e) => setAppearanceBonusStr(e.target.value)}
                        className="fm-tabular w-full rounded-md border border-[#2b3952] bg-[#111621] px-2.5 py-1.5 text-xs text-white focus:border-emerald-500 focus:outline-none"
                      />
                    </label>

                    <label className="block space-y-1 text-xs">
                      <span className="text-slate-400">Goal Bonus</span>
                      <input
                        type="number"
                        aria-label="Goal Bonus (USD)"
                        min={0}
                        step={1_000}
                        value={goalBonusStr}
                        onChange={(e) => setGoalBonusStr(e.target.value)}
                        className="fm-tabular w-full rounded-md border border-[#2b3952] bg-[#111621] px-2.5 py-1.5 text-xs text-white focus:border-emerald-500 focus:outline-none"
                      />
                    </label>

                    <label className="block space-y-1 text-xs">
                      <span className="text-slate-400">Clean Sheet</span>
                      <input
                        type="number"
                        aria-label="Clean Sheet Bonus (USD)"
                        min={0}
                        step={1_000}
                        value={cleanSheetBonusStr}
                        onChange={(e) => setCleanSheetBonusStr(e.target.value)}
                        className="fm-tabular w-full rounded-md border border-[#2b3952] bg-[#111621] px-2.5 py-1.5 text-xs text-white focus:border-emerald-500 focus:outline-none"
                      />
                    </label>

                    <label className="block space-y-1 text-xs col-span-2 sm:col-span-1">
                      <span className="text-slate-400">Release Clause</span>
                      <input
                        type="number"
                        aria-label="Release Clause (USD)"
                        min={0}
                        step={1_000_000}
                        placeholder="None"
                        value={releaseClauseStr}
                        onChange={(e) => setReleaseClauseStr(e.target.value)}
                        className="fm-tabular w-full rounded-md border border-[#2b3952] bg-[#111621] px-2.5 py-1.5 text-xs text-white placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
                      />
                    </label>
                  </div>
                </div>
              ) : null}

              {/* Live Round-by-Round Transcript */}
              <div className="rounded-md border border-[#1f293d] bg-[#0b0f17] overflow-hidden">
                <div className="border-b border-[#1f293d] px-3.5 py-2 text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  Agent Negotiation Transcript
                </div>
                <div className="max-h-40 overflow-y-auto divide-y divide-[#172033]">
                  {negotiation.negotiationLog.length === 0 ? (
                    <div className="px-3.5 py-4 text-xs text-slate-500">
                      Negotiation room opened.
                    </div>
                  ) : (
                    negotiation.negotiationLog.map((entry, idx) => (
                      <div
                        key={`${entry.round}-${entry.actor}-${idx}`}
                        className="flex items-start gap-2.5 px-3.5 py-2 text-xs"
                      >
                        <span className="fm-tabular shrink-0 rounded bg-[#151d2e] px-1.5 py-0.5 text-[10px] font-bold text-slate-400">
                          R{entry.round}
                        </span>
                        <span
                          className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                            entry.actor === 'USER'
                              ? 'bg-emerald-500/20 text-emerald-300'
                              : 'bg-amber-500/20 text-amber-300'
                          }`}
                        >
                          {entry.actor === 'USER' ? 'You' : 'Agent'}
                        </span>
                        <span className="text-slate-200 leading-snug">{entry.summary}</span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </>
          ) : null}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#243045] bg-[#0b0f17] px-5 py-3.5">
          {canSubmit ? (
            <button
              type="button"
              disabled={transferActionLoading}
              onClick={() => void handleWalkAway()}
              className="rounded-md border border-rose-500/45 bg-rose-500/15 px-3.5 py-2 text-xs font-bold text-rose-200 hover:bg-rose-500/25 disabled:opacity-50"
            >
              Walk Away
            </button>
          ) : (
            <span />
          )}

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={closeContractModal}
              className="rounded-md border border-[#2a3852] bg-[#141b29] px-3.5 py-2 text-xs font-semibold text-slate-200 hover:bg-[#1c2638]"
            >
              {isSigned || isBrokenDown || initError ? 'Done' : 'Close'}
            </button>

            {canSubmit ? (
              <button
                type="button"
                disabled={transferActionLoading}
                onClick={() => void handleSubmitOffer()}
                className="inline-flex items-center gap-1.5 rounded-md bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-500 disabled:opacity-50 transition-colors"
              >
                <FileSignature className="h-4 w-4" />
                <span>{transferActionLoading ? 'Submitting...' : 'Submit Contract Offer'}</span>
              </button>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}

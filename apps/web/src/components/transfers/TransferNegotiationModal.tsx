import { useEffect, useMemo, useRef, useState } from 'react';
import type {
  AgreedPlayingTime,
  Player,
  TransferBonusTerms,
  TransferInstallmentTerms,
  TransferOffer,
  TransferOfferType,
} from '@fm-web/engine';
import {
  AlertTriangle,
  ArrowLeftRight,
  CheckCircle2,
  FileSignature,
  Handshake,
  ShieldAlert,
  Sparkles,
  X,
  XCircle,
} from 'lucide-react';
import { apiClient, type EnrichedTransferOffer } from '../../api/client.js';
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

function getPatienceBarClass(patience: number): string {
  if (patience >= 60) return 'bg-emerald-500';
  if (patience >= 30) return 'bg-amber-500';
  return 'bg-rose-500';
}

function parseNonNegativeNumber(value: string): number {
  const n = Number.parseFloat(value);
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : 0;
}

/**
 * Live Club-to-Club Transfer & Loan Negotiation Room modal.
 * Supports creating new permanent/loan offers and counter-negotiating existing
 * outgoing or incoming bids, with live club patience, round transcript, FFP/budget guards,
 * and seamless transition to Agent Contract Talks on fee agreement.
 */
export function TransferNegotiationModal() {
  const activeSaveId = useGameStore((s) => s.activeSaveId);
  const dashboard = useGameStore((s) => s.dashboard);
  const transfersHub = useGameStore((s) => s.transfersHub);
  const transfersHubLoading = useGameStore((s) => s.transfersHubLoading);
  const transferModalTarget = useGameStore((s) => s.transferModalTarget);
  const transferActionLoading = useGameStore((s) => s.transferActionLoading);

  const loadTransfersHub = useGameStore((s) => s.loadTransfersHub);
  const closeTransferModal = useGameStore((s) => s.closeTransferModal);
  const openContractModal = useGameStore((s) => s.openContractModal);
  const createTransferOffer = useGameStore((s) => s.createTransferOffer);
  const respondTransferOffer = useGameStore((s) => s.respondTransferOffer);

  const [fetchedPlayer, setFetchedPlayer] = useState<Player | null>(null);
  const [localOffer, setLocalOffer] = useState<TransferOffer | null>(null);
  const [immediateLoanCompleted, setImmediateLoanCompleted] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  // Form state
  const [offerType, setOfferType] = useState<TransferOfferType>('PERMANENT');
  const [upfrontFeeStr, setUpfrontFeeStr] = useState('0');
  const [installmentMonths, setInstallmentMonths] = useState<'NONE' | '12' | '24' | '36'>('NONE');
  const [installmentAmountStr, setInstallmentAmountStr] = useState('0');
  const [bonusAppsCountStr, setBonusAppsCountStr] = useState('20');
  const [bonusAppsAmountStr, setBonusAppsAmountStr] = useState('0');
  const [bonusGoalsCountStr, setBonusGoalsCountStr] = useState('15');
  const [bonusGoalsAmountStr, setBonusGoalsAmountStr] = useState('0');
  const [sellOnPctStr, setSellOnPctStr] = useState('0');

  // Loan terms
  const [loanWageSplitStr, setLoanWageSplitStr] = useState('100');
  const [monthlyLoanFeeStr, setMonthlyLoanFeeStr] = useState('100000');
  const [optionalBuyFeeStr, setOptionalBuyFeeStr] = useState('');
  const [mandatoryBuyFeeStr, setMandatoryBuyFeeStr] = useState('');
  const [proposedPlayingTime, setProposedPlayingTime] =
    useState<AgreedPlayingTime>('REGULAR_STARTER');

  const userClubId = dashboard?.club.id ?? transfersHub?.userClubId ?? null;
  const ffp = transfersHub?.ffp ?? dashboard?.ffpStatus ?? null;
  const availableTransferBudgetUsd =
    transfersHub?.finances.availableTransferBudgetUsd ?? dashboard?.club.transferBudgetUsd ?? 0;
  const availableWageBudgetUsd =
    transfersHub?.finances.availableWeeklyWagesUsd ?? dashboard?.club.wageBudgetWeeklyUsd ?? 0;

  const targetOfferId = transferModalTarget?.offerId ?? transferModalTarget?.offer?.id ?? null;
  const hubMatchedOffer: EnrichedTransferOffer | null = useMemo(() => {
    if (!targetOfferId || !transfersHub) return null;
    return (
      transfersHub.outgoingOffers.find((o) => o.id === targetOfferId) ??
      transfersHub.incomingOffers.find((o) => o.id === targetOfferId) ??
      null
    );
  }, [targetOfferId, transfersHub]);

  const activeOffer: TransferOffer | null =
    localOffer ?? hubMatchedOffer ?? transferModalTarget?.offer ?? null;

  const targetPlayerId =
    transferModalTarget?.player?.id ??
    transferModalTarget?.playerId ??
    activeOffer?.playerId ??
    null;

  const resolvedPlayer: Player | null = transferModalTarget?.player ?? fetchedPlayer;

  const enrichedOffer: EnrichedTransferOffer | null =
    hubMatchedOffer ??
    (transferModalTarget?.offer && 'playerName' in transferModalTarget.offer
      ? transferModalTarget.offer
      : null);

  const hubHydrateKeyRef = useRef<string | null>(null);
  const lastSyncedOfferKeyRef = useRef<string | null>(null);
  const lastNewBidKeyRef = useRef<string | null>(null);

  // Hydrate transfersHub at most once per target if opened with an offerId before hub data was fetched
  useEffect(() => {
    if (!activeSaveId || !transferModalTarget) {
      hubHydrateKeyRef.current = null;
      return;
    }
    if (transfersHub) {
      hubHydrateKeyRef.current = null;
      return;
    }
    if (!targetOfferId || activeOffer || transfersHubLoading) {
      return;
    }
    const hydrateKey = `${activeSaveId}:${targetOfferId}`;
    if (hubHydrateKeyRef.current === hydrateKey) return;
    hubHydrateKeyRef.current = hydrateKey;
    void loadTransfersHub({ silent: true });
  }, [
    activeSaveId,
    transferModalTarget,
    targetOfferId,
    activeOffer,
    transfersHub,
    transfersHubLoading,
    loadTransfersHub,
  ]);

  // Fetch player details if not provided directly
  useEffect(() => {
    setFetchedPlayer(null);
    setLocalOffer(null);
    setImmediateLoanCompleted(false);
    setLocalError(null);
    lastSyncedOfferKeyRef.current = null;
    lastNewBidKeyRef.current = null;
    if (!activeSaveId || !targetPlayerId || transferModalTarget?.player) return;
    let cancelled = false;
    void apiClient
      .getPlayerProfile(activeSaveId, targetPlayerId)
      .then((res) => {
        if (!cancelled) setFetchedPlayer(res.player);
      })
      .catch(() => {
        // Fallback to enrichedOffer metadata if player lookup fails
      });
    return () => {
      cancelled = true;
    };
  }, [activeSaveId, targetPlayerId, transferModalTarget]);

  // Sync form fields from activeOffer only when offer identity/round/status changes
  useEffect(() => {
    if (!activeOffer) return;
    const offerKey = `${activeOffer.id}:${activeOffer.round}:${activeOffer.status}`;
    if (lastSyncedOfferKeyRef.current === offerKey) return;
    lastSyncedOfferKeyRef.current = offerKey;

    setOfferType(activeOffer.offerType);
    setUpfrontFeeStr(String(Math.round(activeOffer.upfrontFeeUsd)));
    if (activeOffer.installments && activeOffer.installments.amountUsd > 0) {
      setInstallmentMonths(String(activeOffer.installments.months) as '12' | '24' | '36');
      setInstallmentAmountStr(String(Math.round(activeOffer.installments.amountUsd)));
    } else {
      setInstallmentMonths('NONE');
      setInstallmentAmountStr('0');
    }
    setBonusAppsCountStr(String(activeOffer.bonuses?.afterAppearances?.count ?? 20));
    setBonusAppsAmountStr(String(Math.round(activeOffer.bonuses?.afterAppearances?.amountUsd ?? 0)));
    setBonusGoalsCountStr(String(activeOffer.bonuses?.afterGoals?.count ?? 15));
    setBonusGoalsAmountStr(String(Math.round(activeOffer.bonuses?.afterGoals?.amountUsd ?? 0)));
    setSellOnPctStr(String(activeOffer.sellOnPct ?? 0));
    setLoanWageSplitStr(String(activeOffer.loanWageSplitPct ?? 100));
    setMonthlyLoanFeeStr(String(Math.round(activeOffer.monthlyLoanFeeUsd ?? 0)));
    setOptionalBuyFeeStr(
      activeOffer.optionalBuyFeeUsd ? String(Math.round(activeOffer.optionalBuyFeeUsd)) : '',
    );
    setMandatoryBuyFeeStr(
      activeOffer.mandatoryBuyFeeUsd ? String(Math.round(activeOffer.mandatoryBuyFeeUsd)) : '',
    );
  }, [activeOffer]);

  // Initialize new-bid form defaults once per target player when no activeOffer exists
  useEffect(() => {
    if (activeOffer || !resolvedPlayer) return;
    const newBidKey = `${resolvedPlayer.id}:${transferModalTarget?.initialOfferType ?? 'PERMANENT'}`;
    if (lastNewBidKeyRef.current === newBidKey) return;
    lastNewBidKeyRef.current = newBidKey;

    const valObj = (resolvedPlayer as Player & { valuation?: { marketValueUsd?: number } }).valuation;
    const initialFee =
      transferModalTarget?.suggestedFeeUsd ??
      valObj?.marketValueUsd ??
      resolvedPlayer.marketValueUsd;

    setOfferType(transferModalTarget?.initialOfferType ?? 'PERMANENT');
    setUpfrontFeeStr(String(Math.round(Math.max(0, initialFee))));
    setInstallmentMonths('NONE');
    setInstallmentAmountStr('0');
    setBonusAppsCountStr('20');
    setBonusAppsAmountStr('0');
    setBonusGoalsCountStr('15');
    setBonusGoalsAmountStr('0');
    setSellOnPctStr('0');
    setLoanWageSplitStr('100');
    setMonthlyLoanFeeStr('100000');
    setOptionalBuyFeeStr('');
    setMandatoryBuyFeeStr('');
    setProposedPlayingTime('REGULAR_STARTER');
  }, [
    activeOffer,
    resolvedPlayer,
    transferModalTarget?.initialOfferType,
    transferModalTarget?.suggestedFeeUsd,
  ]);

  if (!transferModalTarget) return null;

  const isIncoming = Boolean(activeOffer && userClubId && activeOffer.toClubId === userClubId);
  const playerName = resolvedPlayer?.name ?? enrichedOffer?.playerName ?? 'Transfer Target';
  const playerPosition = resolvedPlayer?.primaryPosition ?? enrichedOffer?.playerPosition ?? 'MC';
  const playerAge = resolvedPlayer?.age ?? enrichedOffer?.playerAge ?? null;
  const releaseClauseUsd = resolvedPlayer?.releaseClauseUsd ?? null;

  const upfrontFeeUsd = parseNonNegativeNumber(upfrontFeeStr);
  const installmentAmountUsd =
    installmentMonths !== 'NONE' ? parseNonNegativeNumber(installmentAmountStr) : 0;
  const bonusAppsAmountUsd = parseNonNegativeNumber(bonusAppsAmountStr);
  const bonusGoalsAmountUsd = parseNonNegativeNumber(bonusGoalsAmountStr);
  const sellOnPct = Math.min(25, Math.max(0, parseNonNegativeNumber(sellOnPctStr)));
  const totalPackageUsd =
    upfrontFeeUsd + installmentAmountUsd + bonusAppsAmountUsd + bonusGoalsAmountUsd;

  const displayMarketValueUsd = resolvedPlayer
    ? (transferModalTarget?.suggestedFeeUsd ??
      (resolvedPlayer as Player & { valuation?: { marketValueUsd?: number } }).valuation
        ?.marketValueUsd ??
      resolvedPlayer.marketValueUsd)
    : null;

  const exceedsBudget =
    !isIncoming && offerType === 'PERMANENT' && upfrontFeeUsd > availableTransferBudgetUsd;

  const counterCommitmentUsd =
    activeOffer && activeOffer.status === 'COUNTERED' && !isIncoming
      ? activeOffer.offerType === 'PERMANENT'
        ? Math.max(0, activeOffer.upfrontFeeUsd) +
          Math.max(0, activeOffer.installments?.amountUsd ?? 0)
        : 0
      : 0;
  const counterExceedsBudget =
    !isIncoming &&
    activeOffer?.status === 'COUNTERED' &&
    activeOffer.offerType === 'PERMANENT' &&
    counterCommitmentUsd > availableTransferBudgetUsd;

  const isTerminal =
    activeOffer !== null &&
    (activeOffer.status === 'CONTRACT_STAGE' ||
      activeOffer.status === 'ACCEPTED' ||
      activeOffer.status === 'COMPLETED' ||
      activeOffer.status === 'REJECTED' ||
      activeOffer.status === 'WALKED_AWAY' ||
      activeOffer.status === 'WITHDRAWN' ||
      activeOffer.status === 'EXPIRED');

  const isNegotiable =
    activeOffer === null ||
    activeOffer.status === 'NEGOTIATING' ||
    activeOffer.status === 'COUNTERED';

  const patience = activeOffer ? activeOffer.patience : 100;
  const round = activeOffer ? activeOffer.round : 1;

  const buildOfferTerms = () => {
    const installments: TransferInstallmentTerms | null =
      offerType === 'PERMANENT' && installmentMonths !== 'NONE' && installmentAmountUsd > 0
        ? {
            amountUsd: installmentAmountUsd,
            months: Number.parseInt(installmentMonths, 10) as 12 | 24 | 36,
          }
        : null;

    const bonuses: TransferBonusTerms = {};
    if (offerType === 'PERMANENT' && bonusAppsAmountUsd > 0) {
      bonuses.afterAppearances = {
        count: Math.max(1, parseNonNegativeNumber(bonusAppsCountStr)),
        amountUsd: bonusAppsAmountUsd,
      };
    }
    if (offerType === 'PERMANENT' && bonusGoalsAmountUsd > 0) {
      bonuses.afterGoals = {
        count: Math.max(1, parseNonNegativeNumber(bonusGoalsCountStr)),
        amountUsd: bonusGoalsAmountUsd,
      };
    }

    if (offerType === 'LOAN') {
      const optBuy = optionalBuyFeeStr.trim() ? parseNonNegativeNumber(optionalBuyFeeStr) : null;
      const mandBuy = mandatoryBuyFeeStr.trim() ? parseNonNegativeNumber(mandatoryBuyFeeStr) : null;
      return {
        offerType: 'LOAN' as const,
        upfrontFeeUsd: 0,
        installments: null,
        bonuses: {},
        sellOnPct: 0,
        loanWageSplitPct: Math.min(100, Math.max(0, parseNonNegativeNumber(loanWageSplitStr))),
        monthlyLoanFeeUsd: parseNonNegativeNumber(monthlyLoanFeeStr),
        optionalBuyFeeUsd: optBuy && optBuy > 0 ? optBuy : null,
        mandatoryBuyFeeUsd: mandBuy && mandBuy > 0 ? mandBuy : null,
        proposedPlayingTime,
      };
    }

    return {
      offerType: 'PERMANENT' as const,
      upfrontFeeUsd,
      installments,
      bonuses,
      sellOnPct,
      loanWageSplitPct: null,
      monthlyLoanFeeUsd: null,
      optionalBuyFeeUsd: null,
      mandatoryBuyFeeUsd: null,
    };
  };

  const handleSubmitInitialBid = async () => {
    if (!targetPlayerId) return;
    setLocalError(null);
    const terms = buildOfferTerms();
    const res = await createTransferOffer({
      playerId: targetPlayerId,
      ...terms,
    });
    if (res) {
      setLocalOffer(res.offer);
      if (res.immediateLoanAccepted) {
        setImmediateLoanCompleted(true);
      }
    } else {
      const latestBanner = useGameStore.getState().statusBanner;
      if (latestBanner?.kind === 'error') {
        setLocalError(latestBanner.text);
      }
    }
  };

  const handleRespond = async (action: 'ACCEPT' | 'COUNTER' | 'REJECT' | 'WITHDRAW' | 'DEFER') => {
    if (!activeOffer) return;
    setLocalError(null);
    const payload =
      action === 'COUNTER'
        ? { action, ...buildOfferTerms() }
        : { action };
    const res = await respondTransferOffer(activeOffer.id, payload);
    if (res) {
      setLocalOffer(res.offer);
      if (res.immediateLoanAccepted) {
        setImmediateLoanCompleted(true);
      }
    } else {
      const latestBanner = useGameStore.getState().statusBanner;
      if (latestBanner?.kind === 'error') {
        setLocalError(latestBanner.text);
      }
    }
  };

  const handleMeetReleaseClause = () => {
    if (!releaseClauseUsd) return;
    setOfferType('PERMANENT');
    setUpfrontFeeStr(String(Math.round(releaseClauseUsd)));
    setInstallmentMonths('NONE');
    setInstallmentAmountStr('0');
    setBonusAppsAmountStr('0');
    setBonusGoalsAmountStr('0');
    setSellOnPctStr('0');
  };

  const handleProceedToContracts = () => {
    if (!activeOffer) return;
    closeTransferModal();
    openContractModal({
      playerId: activeOffer.playerId,
      player: resolvedPlayer,
      negotiationType: 'TRANSFER',
      linkedOfferId: activeOffer.id,
    });
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Transfer Negotiation"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs"
    >
      <div className="fm-panel w-full max-w-3xl max-h-[90vh] overflow-y-auto rounded-lg border border-[#2d3d59] bg-[#0e131e] shadow-2xl">
        {/* Modal Header */}
        <div className="flex items-start justify-between gap-3 border-b border-[#243045] bg-[#0b0f17] px-5 py-3.5">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <ArrowLeftRight className="h-4 w-4 text-emerald-400" />
              <h2 className="text-sm font-bold uppercase tracking-wider text-white">
                {isIncoming ? 'Incoming Club Bid Room' : 'Transfer & Loan Negotiation Room'}
              </h2>
              {activeOffer ? (
                <span className="rounded border border-[#2d3d59] bg-[#141b29] px-2 py-0.5 text-[10px] font-bold uppercase text-sky-300">
                  {activeOffer.status.replace(/_/g, ' ')}
                </span>
              ) : null}
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="font-bold text-white text-sm">{playerName}</span>
              <span
                className={`rounded border px-1.5 py-0.5 text-[10px] font-bold uppercase ${getPositionBadgeClass(playerPosition)}`}
              >
                {playerPosition}
              </span>
              {playerAge !== null ? <span className="text-slate-400">Age {playerAge}</span> : null}
              {displayMarketValueUsd !== null ? (
                <span className="fm-tabular text-emerald-300 font-semibold">
                  Value {formatUsd(displayMarketValueUsd)}
                </span>
              ) : null}
              {enrichedOffer ? (
                <span className="text-slate-400">
                  {enrichedOffer.fromClubName} → {enrichedOffer.toClubName}
                </span>
              ) : null}
            </div>
          </div>

          <button
            type="button"
            aria-label="Close transfer negotiation"
            onClick={closeTransferModal}
            className="rounded-md border border-[#2a3852] bg-[#141b29] p-1.5 text-slate-400 hover:bg-[#1d2738] hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {/* Telemetry Bar: Club Patience, Round Badge, Budgets */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 rounded-md border border-[#1f293d] bg-[#0b0f17] p-3 text-xs">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-semibold uppercase tracking-wide text-slate-400">
                  Club Patience
                </span>
                <span className="fm-tabular font-bold text-white">{patience}%</span>
              </div>
              <div
                role="progressbar"
                aria-label="Club patience"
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
                Available Budgets
              </span>
              <span className="fm-tabular mt-0.5 text-xs font-bold text-emerald-300">
                {formatUsd(availableTransferBudgetUsd)} ·{' '}
                <span className="text-slate-300">{formatWeeklyWageUsd(availableWageBudgetUsd)}</span>
              </span>
            </div>
          </div>

          {/* FFP Embargo Alert */}
          {!isIncoming && ffp?.status === 'EMBARGO' && offerType === 'PERMANENT' ? (
            <div
              role="alert"
              className="flex items-center gap-2 rounded-md border border-rose-500/50 bg-rose-950/45 px-3 py-2 text-xs text-rose-200"
            >
              <ShieldAlert className="h-4 w-4 text-rose-400 shrink-0" />
              <span>
                FFP Transfer Embargo active — permanent cash bids are blocked. Switch to a zero-fee
                loan or resolve FFP first.
              </span>
            </div>
          ) : null}

          {/* Budget Warning */}
          {exceedsBudget ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-500/45 bg-amber-950/35 px-3 py-2 text-xs text-amber-200">
              <div className="flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 text-amber-400 shrink-0" />
                <span>
                  Upfront fee ({formatUsd(upfrontFeeUsd)}) exceeds available transfer budget (
                  {formatUsd(availableTransferBudgetUsd)}).
                </span>
              </div>
              {availableTransferBudgetUsd > 0 ? (
                <button
                  type="button"
                  onClick={() => setUpfrontFeeStr(String(Math.floor(availableTransferBudgetUsd)))}
                  className="rounded border border-amber-400/50 bg-amber-500/20 px-2.5 py-1 text-[11px] font-bold text-amber-100 hover:bg-amber-500/30 transition-colors"
                >
                  Use Max Available
                </button>
              ) : null}
            </div>
          ) : null}

          {counterExceedsBudget ? (
            <div className="flex items-center gap-2 rounded-md border border-amber-500/45 bg-amber-950/35 px-3 py-2 text-xs text-amber-200">
              <AlertTriangle className="h-4 w-4 text-amber-400 shrink-0" />
              <span>
                The selling club&apos;s counter-offer ({formatUsd(counterCommitmentUsd)}) exceeds
                your available transfer budget ({formatUsd(availableTransferBudgetUsd)}). Lower
                the upfront fee, add bonuses/sell-on, or withdraw.
              </span>
            </div>
          ) : null}

          {/* Error Banner */}
          {localError ? (
            <div
              role="alert"
              className="rounded-md border border-rose-500/50 bg-rose-950/45 px-3 py-2 text-xs text-rose-200"
            >
              {localError}
            </div>
          ) : null}

          {/* Status Completion / CONTRACT_STAGE Banner */}
          {activeOffer?.status === 'CONTRACT_STAGE' ? (
            <div className="rounded-md border border-emerald-500/50 bg-emerald-950/40 p-4 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <CheckCircle2 className="h-5 w-5 text-emerald-400 shrink-0 mt-0.5" />
                <div>
                  <div className="text-sm font-bold text-emerald-200">
                    Transfer Fee Agreed!
                  </div>
                  <p className="text-xs text-emerald-100/80">
                    The selling club has accepted your bid. Proceed to personal contract talks with
                    the player&apos;s agent.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleProceedToContracts}
                className="inline-flex items-center gap-1.5 rounded-md bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-500 transition-colors"
              >
                <FileSignature className="h-4 w-4" />
                <span>Proceed to Contract Talks</span>
              </button>
            </div>
          ) : null}

          {immediateLoanCompleted ||
          activeOffer?.status === 'ACCEPTED' ||
          activeOffer?.status === 'COMPLETED' ? (
            <div className="rounded-md border border-emerald-500/50 bg-emerald-950/40 p-3.5 flex items-center gap-2.5 text-xs text-emerald-200">
              <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
              <span>
                {immediateLoanCompleted
                  ? 'Loan agreement finalized and squad updated!'
                  : 'Transfer agreement accepted and finalized.'}
              </span>
            </div>
          ) : null}

          {activeOffer &&
          (activeOffer.status === 'REJECTED' ||
            activeOffer.status === 'WALKED_AWAY' ||
            activeOffer.status === 'WITHDRAWN' ||
            activeOffer.status === 'EXPIRED') ? (
            <div className="rounded-md border border-rose-500/45 bg-rose-950/35 p-3.5 flex items-center gap-2.5 text-xs text-rose-200">
              <XCircle className="h-4 w-4 text-rose-400 shrink-0" />
              <span>
                Negotiations ended ({activeOffer.status.replace(/_/g, ' ')}). Review the transcript
                below for details.
              </span>
            </div>
          ) : null}

          {/* Loading Existing Offer */}
          {targetOfferId && !activeOffer && transfersHubLoading ? (
            <div className="rounded-md border border-[#1f293d] bg-[#0b0f17] p-6 text-center text-xs text-slate-400">
              Loading transfer offer details...
            </div>
          ) : isNegotiable ? (
            <div className="space-y-4 rounded-md border border-[#1f293d] bg-[#0b0f17] p-4">
              {/* Permanent / Loan Toggle + Release Clause Quick-Fill */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="inline-flex rounded-md border border-[#2a3852] bg-[#090c12] p-0.5">
                  <button
                    type="button"
                    disabled={activeOffer !== null}
                    onClick={() => setOfferType('PERMANENT')}
                    className={`rounded px-3 py-1.5 text-xs font-bold transition-colors ${
                      offerType === 'PERMANENT'
                        ? 'bg-emerald-600 text-white'
                        : 'text-slate-400 hover:text-white disabled:opacity-50'
                    }`}
                  >
                    Permanent Transfer
                  </button>
                  <button
                    type="button"
                    disabled={activeOffer !== null}
                    onClick={() => setOfferType('LOAN')}
                    className={`rounded px-3 py-1.5 text-xs font-bold transition-colors ${
                      offerType === 'LOAN'
                        ? 'bg-sky-600 text-white'
                        : 'text-slate-400 hover:text-white disabled:opacity-50'
                    }`}
                  >
                    Loan Deal
                  </button>
                </div>

                {!isIncoming && releaseClauseUsd && releaseClauseUsd > 0 ? (
                  <button
                    type="button"
                    onClick={handleMeetReleaseClause}
                    className="inline-flex items-center gap-1.5 rounded-md border border-amber-500/50 bg-amber-500/15 px-3 py-1.5 text-xs font-bold text-amber-200 hover:bg-amber-500/25 transition-colors"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    <span>Meet Release Clause ({formatUsd(releaseClauseUsd)})</span>
                  </button>
                ) : null}
              </div>

              {offerType === 'PERMANENT' ? (
                <div className="space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <label className="block space-y-1 text-xs">
                      <span className="flex items-center justify-between text-slate-300 font-semibold">
                        <span>Upfront Fee (USD)</span>
                        <span className="fm-tabular text-emerald-300">
                          {formatUsd(upfrontFeeUsd)}
                        </span>
                      </span>
                      <input
                        type="number"
                        aria-label="Upfront Fee (USD)"
                        min={0}
                        step={500_000}
                        value={upfrontFeeStr}
                        onChange={(e) => setUpfrontFeeStr(e.target.value)}
                        className="fm-tabular w-full rounded-md border border-[#2b3952] bg-[#111621] px-3 py-2 text-xs text-white focus:border-emerald-500 focus:outline-none"
                      />
                    </label>

                    <label className="block space-y-1 text-xs">
                      <span className="flex items-center justify-between text-slate-300 font-semibold">
                        <span>Sell-On Clause (%)</span>
                        <span className="fm-tabular text-slate-400">{sellOnPct}% (max 25%)</span>
                      </span>
                      <input
                        type="number"
                        aria-label="Sell-on percentage"
                        min={0}
                        max={25}
                        step={5}
                        value={sellOnPctStr}
                        onChange={(e) => setSellOnPctStr(e.target.value)}
                        className="fm-tabular w-full rounded-md border border-[#2b3952] bg-[#111621] px-3 py-2 text-xs text-white focus:border-emerald-500 focus:outline-none"
                      />
                    </label>
                  </div>

                  {/* Installments */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <label className="block space-y-1 text-xs">
                      <span className="text-slate-300 font-semibold">Installment Schedule</span>
                      <select
                        aria-label="Installment duration"
                        value={installmentMonths}
                        onChange={(e) =>
                          setInstallmentMonths(e.target.value as 'NONE' | '12' | '24' | '36')
                        }
                        className="w-full rounded-md border border-[#2b3952] bg-[#111621] px-3 py-2 text-xs text-white focus:border-emerald-500 focus:outline-none"
                      >
                        <option value="NONE">No Installments</option>
                        <option value="12">12 Months</option>
                        <option value="24">24 Months</option>
                        <option value="36">36 Months</option>
                      </select>
                    </label>

                    <label className="block space-y-1 text-xs">
                      <span className="flex items-center justify-between text-slate-300 font-semibold">
                        <span>Installments Total (USD)</span>
                        <span className="fm-tabular text-sky-300">
                          {formatUsd(installmentAmountUsd)}
                        </span>
                      </span>
                      <input
                        type="number"
                        aria-label="Installments amount (USD)"
                        min={0}
                        step={500_000}
                        disabled={installmentMonths === 'NONE'}
                        value={installmentAmountStr}
                        onChange={(e) => setInstallmentAmountStr(e.target.value)}
                        className="fm-tabular w-full rounded-md border border-[#2b3952] bg-[#111621] px-3 py-2 text-xs text-white focus:border-emerald-500 focus:outline-none disabled:opacity-45"
                      />
                    </label>
                  </div>

                  {/* Performance Bonuses */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    <label className="block space-y-1 text-xs">
                      <span className="text-slate-400">After Apps (count)</span>
                      <input
                        type="number"
                        aria-label="Bonus after appearances count"
                        min={1}
                        max={200}
                        value={bonusAppsCountStr}
                        onChange={(e) => setBonusAppsCountStr(e.target.value)}
                        className="fm-tabular w-full rounded-md border border-[#2b3952] bg-[#111621] px-2.5 py-1.5 text-xs text-white focus:border-emerald-500 focus:outline-none"
                      />
                    </label>
                    <label className="block space-y-1 text-xs">
                      <span className="text-slate-400">Apps Bonus (USD)</span>
                      <input
                        type="number"
                        aria-label="Appearance bonus fee (USD)"
                        min={0}
                        step={250_000}
                        value={bonusAppsAmountStr}
                        onChange={(e) => setBonusAppsAmountStr(e.target.value)}
                        className="fm-tabular w-full rounded-md border border-[#2b3952] bg-[#111621] px-2.5 py-1.5 text-xs text-white focus:border-emerald-500 focus:outline-none"
                      />
                    </label>
                    <label className="block space-y-1 text-xs">
                      <span className="text-slate-400">After Goals (count)</span>
                      <input
                        type="number"
                        aria-label="Bonus after goals count"
                        min={1}
                        max={200}
                        value={bonusGoalsCountStr}
                        onChange={(e) => setBonusGoalsCountStr(e.target.value)}
                        className="fm-tabular w-full rounded-md border border-[#2b3952] bg-[#111621] px-2.5 py-1.5 text-xs text-white focus:border-emerald-500 focus:outline-none"
                      />
                    </label>
                    <label className="block space-y-1 text-xs">
                      <span className="text-slate-400">Goals Bonus (USD)</span>
                      <input
                        type="number"
                        aria-label="Goal bonus fee (USD)"
                        min={0}
                        step={250_000}
                        value={bonusGoalsAmountStr}
                        onChange={(e) => setBonusGoalsAmountStr(e.target.value)}
                        className="fm-tabular w-full rounded-md border border-[#2b3952] bg-[#111621] px-2.5 py-1.5 text-xs text-white focus:border-emerald-500 focus:outline-none"
                      />
                    </label>
                  </div>

                  {/* Package Summary */}
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-[#1f293d] bg-[#111621] px-3 py-2 text-xs">
                    <span className="text-slate-400">Total Potential Package</span>
                    <span className="fm-tabular text-sm font-bold text-emerald-300">
                      {formatUsd(totalPackageUsd)}
                      {sellOnPct > 0 ? ` + ${sellOnPct}% sell-on` : ''}
                    </span>
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="block space-y-1 text-xs">
                    <span className="flex items-center justify-between text-slate-300 font-semibold">
                      <span>Wage Contribution (%)</span>
                      <span className="fm-tabular text-sky-300">{loanWageSplitStr}%</span>
                    </span>
                    <input
                      type="number"
                      aria-label="Loan wage split percentage"
                      min={0}
                      max={100}
                      step={10}
                      value={loanWageSplitStr}
                      onChange={(e) => setLoanWageSplitStr(e.target.value)}
                      className="fm-tabular w-full rounded-md border border-[#2b3952] bg-[#111621] px-3 py-2 text-xs text-white focus:border-sky-500 focus:outline-none"
                    />
                  </label>

                  <label className="block space-y-1 text-xs">
                    <span className="flex items-center justify-between text-slate-300 font-semibold">
                      <span>Monthly Loan Fee (USD)</span>
                      <span className="fm-tabular text-emerald-300">
                        {formatUsd(parseNonNegativeNumber(monthlyLoanFeeStr))}/mo
                      </span>
                    </span>
                    <input
                      type="number"
                      aria-label="Monthly loan fee (USD)"
                      min={0}
                      step={25_000}
                      value={monthlyLoanFeeStr}
                      onChange={(e) => setMonthlyLoanFeeStr(e.target.value)}
                      className="fm-tabular w-full rounded-md border border-[#2b3952] bg-[#111621] px-3 py-2 text-xs text-white focus:border-sky-500 focus:outline-none"
                    />
                  </label>

                  <label className="block space-y-1 text-xs">
                    <span className="text-slate-300 font-semibold">Optional Buy Fee (USD)</span>
                    <input
                      type="number"
                      aria-label="Optional buy fee (USD)"
                      min={0}
                      step={500_000}
                      placeholder="Optional"
                      value={optionalBuyFeeStr}
                      onChange={(e) => setOptionalBuyFeeStr(e.target.value)}
                      className="fm-tabular w-full rounded-md border border-[#2b3952] bg-[#111621] px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
                    />
                  </label>

                  <label className="block space-y-1 text-xs">
                    <span className="text-slate-300 font-semibold">Mandatory Buy Fee (USD)</span>
                    <input
                      type="number"
                      aria-label="Mandatory buy fee (USD)"
                      min={0}
                      step={500_000}
                      placeholder="Optional"
                      value={mandatoryBuyFeeStr}
                      onChange={(e) => setMandatoryBuyFeeStr(e.target.value)}
                      className="fm-tabular w-full rounded-md border border-[#2b3952] bg-[#111621] px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
                    />
                  </label>

                  <label className="block space-y-1 text-xs sm:col-span-2">
                    <span className="text-slate-300 font-semibold">Proposed Playing Time</span>
                    <select
                      aria-label="Proposed loan playing time"
                      value={proposedPlayingTime}
                      onChange={(e) =>
                        setProposedPlayingTime(e.target.value as AgreedPlayingTime)
                      }
                      className="w-full rounded-md border border-[#2b3952] bg-[#111621] px-3 py-2 text-xs text-white focus:border-sky-500 focus:outline-none"
                    >
                      {PLAYING_TIME_OPTIONS.map((opt) => (
                        <option key={opt} value={opt}>
                          {formatPlayingTime(opt)}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              )}
            </div>
          ) : null}

          {/* Live Round-by-Round Transcript */}
          <div className="rounded-md border border-[#1f293d] bg-[#0b0f17] overflow-hidden">
            <div className="border-b border-[#1f293d] px-3.5 py-2 text-[11px] font-bold uppercase tracking-wider text-slate-400">
              Negotiation Transcript
            </div>
            <div className="max-h-44 overflow-y-auto divide-y divide-[#172033]">
              {!activeOffer || activeOffer.negotiationLog.length === 0 ? (
                <div className="px-3.5 py-4 text-xs text-slate-500">
                  Configure your opening bid terms above and submit to begin live club talks.
                </div>
              ) : (
                activeOffer.negotiationLog.map((entry, idx) => (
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
                          : 'bg-sky-500/20 text-sky-300'
                      }`}
                    >
                      {entry.actor === 'USER' ? 'You' : 'AI Club'}
                    </span>
                    <span className="text-slate-200 leading-snug">{entry.summary}</span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>

        {/* Footer Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#243045] bg-[#0b0f17] px-5 py-3.5">
          <button
            type="button"
            onClick={closeTransferModal}
            className="rounded-md border border-[#2a3852] bg-[#141b29] px-3.5 py-2 text-xs font-semibold text-slate-200 hover:bg-[#1c2638]"
          >
            {isTerminal ? 'Close' : 'Cancel'}
          </button>

          <div className="flex flex-wrap items-center gap-2">
            {targetOfferId && !activeOffer && transfersHubLoading ? null : !activeOffer ? (
              <button
                type="button"
                disabled={transferActionLoading || !targetPlayerId}
                onClick={() => void handleSubmitInitialBid()}
                className="inline-flex items-center gap-1.5 rounded-md bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-500 disabled:opacity-50 transition-colors"
              >
                <Handshake className="h-4 w-4" />
                <span>{transferActionLoading ? 'Submitting...' : 'Submit Offer'}</span>
              </button>
            ) : isNegotiable ? (
              isIncoming ? (
                <>
                  <button
                    type="button"
                    disabled={transferActionLoading}
                    onClick={() => void handleRespond('REJECT')}
                    className="rounded-md border border-rose-500/45 bg-rose-500/15 px-3 py-2 text-xs font-bold text-rose-200 hover:bg-rose-500/25 disabled:opacity-50"
                  >
                    Reject Bid
                  </button>
                  <button
                    type="button"
                    disabled={transferActionLoading}
                    onClick={() => void handleRespond('DEFER')}
                    className="rounded-md border border-[#2d3c56] bg-[#151c28] px-3 py-2 text-xs font-semibold text-slate-200 hover:bg-[#1d2738] disabled:opacity-50"
                  >
                    Defer
                  </button>
                  <button
                    type="button"
                    disabled={transferActionLoading}
                    onClick={() => void handleRespond('COUNTER')}
                    className="rounded-md border border-sky-500/45 bg-sky-600/25 px-3.5 py-2 text-xs font-bold text-sky-200 hover:bg-sky-600/35 disabled:opacity-50"
                  >
                    Send Counter-Offer
                  </button>
                  <button
                    type="button"
                    disabled={transferActionLoading}
                    onClick={() => void handleRespond('ACCEPT')}
                    className="rounded-md bg-emerald-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-emerald-500 disabled:opacity-50"
                  >
                    Accept Bid
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    disabled={transferActionLoading}
                    onClick={() => void handleRespond('WITHDRAW')}
                    className="rounded-md border border-rose-500/45 bg-rose-500/15 px-3 py-2 text-xs font-bold text-rose-200 hover:bg-rose-500/25 disabled:opacity-50"
                  >
                    Withdraw Offer
                  </button>
                  <button
                    type="button"
                    disabled={transferActionLoading}
                    onClick={() => void handleRespond('COUNTER')}
                    className="rounded-md border border-sky-500/45 bg-sky-600/25 px-3.5 py-2 text-xs font-bold text-sky-200 hover:bg-sky-600/35 disabled:opacity-50"
                  >
                    Submit Revised Offer
                  </button>
                  {activeOffer.status === 'COUNTERED' ? (
                    <button
                      type="button"
                      disabled={transferActionLoading || counterExceedsBudget}
                      onClick={() => void handleRespond('ACCEPT')}
                      className="rounded-md bg-emerald-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-emerald-500 disabled:opacity-50"
                    >
                      Accept Counter-Offer
                    </button>
                  ) : null}
                </>
              )
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}

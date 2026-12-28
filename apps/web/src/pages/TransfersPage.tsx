import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  FREE_AGENT_CLUB_ID,
  POSITION_CODES,
  diffIsoDays,
  type Player,
  type PositionCode,
  type TransferHistoryType,
  type TransferOfferStatus,
  type TransferStatus,
} from '@fm-web/engine';
import {
  AlertTriangle,
  ArrowLeftRight,
  ArrowRight,
  Bookmark,
  Briefcase,
  CalendarClock,
  Check,
  Clock,
  DollarSign,
  FileSignature,
  Flame,
  Handshake,
  History,
  Megaphone,
  RotateCcw,
  Search,
  ShieldAlert,
  Star,
  Users,
  X,
} from 'lucide-react';
import {
  apiClient,
  type EnrichedActiveLoan,
  type EnrichedTransferOffer,
  type TransferSearchFilter,
  type TransferSearchPlayer,
  type TransferSearchSort,
} from '../api/client.js';
import { useGameStore } from '../store/gameStore.js';
import { formatSeasonLabel, formatUsd, formatWeeklyWageUsd } from '../utils/format.js';
import { getPositionBadgeClass } from '../utils/playerStyles.js';

type TransfersTabId = 'search' | 'shortlist' | 'deals' | 'squad-status' | 'history';

const SEARCH_FILTER_OPTIONS: ReadonlyArray<{ id: TransferSearchFilter; label: string }> = [
  { id: 'ALL', label: 'All' },
  { id: 'FREE_AGENTS', label: 'Free Agents' },
  { id: 'BOSMAN', label: 'Expiring ≤ 6m (Bosman)' },
  { id: 'TRANSFER_LISTED', label: 'Transfer Listed' },
  { id: 'LOAN_LISTED', label: 'Loan Listed' },
];

const SORT_OPTIONS: ReadonlyArray<{ value: TransferSearchSort; label: string }> = [
  { value: 'value_desc', label: 'Value: High to Low' },
  { value: 'value_asc', label: 'Value: Low to High' },
  { value: 'ca_desc', label: 'Ability: High to Low' },
  { value: 'age_asc', label: 'Age: Youngest' },
  { value: 'age_desc', label: 'Age: Oldest' },
  { value: 'wage_asc', label: 'Wage: Low to High' },
  { value: 'wage_desc', label: 'Wage: High to Low' },
  { value: 'expiry_asc', label: 'Contract Expiry: Soonest' },
];

function formatOfferSummary(offer: EnrichedTransferOffer): string {
  if (offer.offerType === 'LOAN') {
    const parts: string[] = [];
    if (offer.loanWageSplitPct !== null && offer.loanWageSplitPct !== undefined) {
      parts.push(`${offer.loanWageSplitPct}% wage`);
    }
    if (offer.monthlyLoanFeeUsd && offer.monthlyLoanFeeUsd > 0) {
      parts.push(`${formatUsd(offer.monthlyLoanFeeUsd)}/mo`);
    }
    if (offer.mandatoryBuyFeeUsd && offer.mandatoryBuyFeeUsd > 0) {
      parts.push(`Mand. Buy ${formatUsd(offer.mandatoryBuyFeeUsd)}`);
    } else if (offer.optionalBuyFeeUsd && offer.optionalBuyFeeUsd > 0) {
      parts.push(`Opt. Buy ${formatUsd(offer.optionalBuyFeeUsd)}`);
    }
    return parts.length > 0 ? parts.join(' · ') : 'Straight Loan';
  }

  const parts = [formatUsd(offer.upfrontFeeUsd)];
  if (offer.installments && offer.installments.amountUsd > 0) {
    parts.push(`+${formatUsd(offer.installments.amountUsd)}/${offer.installments.months}m`);
  }
  const bonusTotal =
    (offer.bonuses?.afterAppearances?.amountUsd ?? 0) +
    (offer.bonuses?.afterGoals?.amountUsd ?? 0);
  if (bonusTotal > 0) {
    parts.push(`+${formatUsd(bonusTotal)} bonus`);
  }
  if (offer.sellOnPct > 0) {
    parts.push(`${offer.sellOnPct}% sell-on`);
  }
  return parts.join(' ');
}

function getOfferStatusBadgeClass(status: TransferOfferStatus): string {
  switch (status) {
    case 'CONTRACT_STAGE':
    case 'ACCEPTED':
    case 'COMPLETED':
      return 'border-emerald-500/45 bg-emerald-500/15 text-emerald-300';
    case 'COUNTERED':
      return 'border-amber-500/45 bg-amber-500/15 text-amber-300';
    case 'NEGOTIATING':
      return 'border-sky-500/45 bg-sky-500/15 text-sky-300';
    default:
      return 'border-rose-500/40 bg-rose-500/15 text-rose-300';
  }
}

function getHistoryTypeBadgeClass(type: TransferHistoryType): string {
  switch (type) {
    case 'PERMANENT':
    case 'LOAN_BUYOUT':
      return 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300';
    case 'LOAN':
    case 'LOAN_RETURN':
      return 'border-sky-500/40 bg-sky-500/15 text-sky-300';
    case 'FREE_AGENT':
    case 'BOSMAN':
      return 'border-violet-500/40 bg-violet-500/15 text-violet-300';
    default:
      return 'border-slate-500/40 bg-slate-500/15 text-slate-300';
  }
}

/**
 * Full Transfers Hub: Transfer Window status bar, USD budget summary, FFP embargo notice,
 * Player Search with filters & pagination, Shortlist, Active Deals & Loans, Squad Status,
 * and World/Club Transfer History.
 */
export function TransfersPage() {
  const activeSaveId = useGameStore((s) => s.activeSaveId);
  const dashboard = useGameStore((s) => s.dashboard);
  const transfersHub = useGameStore((s) => s.transfersHub);
  const transfersHubLoading = useGameStore((s) => s.transfersHubLoading);
  const shortlistIds = useGameStore((s) => s.shortlistIds);
  const squadPlayers = useGameStore((s) => s.squadPlayers);
  const squadClub = useGameStore((s) => s.squadClub);
  const squadLoading = useGameStore((s) => s.squadLoading);
  const transferActionLoading = useGameStore((s) => s.transferActionLoading);

  const loadTransfersHub = useGameStore((s) => s.loadTransfersHub);
  const loadSquad = useGameStore((s) => s.loadSquad);
  const toggleShortlist = useGameStore((s) => s.toggleShortlist);
  const removeShortlist = useGameStore((s) => s.removeShortlist);
  const openTransferModal = useGameStore((s) => s.openTransferModal);
  const openContractModal = useGameStore((s) => s.openContractModal);
  const respondTransferOffer = useGameStore((s) => s.respondTransferOffer);
  const recallLoan = useGameStore((s) => s.recallLoan);
  const exerciseLoanBuyOption = useGameStore((s) => s.exerciseLoanBuyOption);
  const updatePlayerTransferStatus = useGameStore((s) => s.updatePlayerTransferStatus);
  const setActiveTab = useGameStore((s) => s.setActiveTab);
  const selectPlayer = useGameStore((s) => s.selectPlayer);

  const [activeSubTab, setActiveSubTab] = useState<TransfersTabId>('search');

  // Search state
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [positionFilter, setPositionFilter] = useState<PositionCode | ''>('');
  const [minAge, setMinAge] = useState('');
  const [maxAge, setMaxAge] = useState('');
  const [maxValueMillions, setMaxValueMillions] = useState('');
  const [searchFilter, setSearchFilter] = useState<TransferSearchFilter>('ALL');
  const [sortBy, setSortBy] = useState<TransferSearchSort>('value_desc');
  const [page, setPage] = useState(1);

  const [searchResults, setSearchResults] = useState<TransferSearchPlayer[]>([]);
  const [searchTotal, setSearchTotal] = useState(0);
  const [searchTotalPages, setSearchTotalPages] = useState(1);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);

  // Squad status asking prices (editable per player id in USD millions or exact USD)
  const [askingPricesUsd, setAskingPricesUsd] = useState<Record<string, string>>({});

  // Transfer history club filter
  const [historyScope, setHistoryScope] = useState<'ALL' | 'CLUB'>('ALL');

  const userClubId = dashboard?.club.id ?? transfersHub?.userClubId ?? null;
  const currentDate = transfersHub?.currentDate ?? dashboard?.currentDate ?? '';
  const transferWindow = transfersHub?.transferWindow ?? dashboard?.transferWindow ?? null;
  const ffp = transfersHub?.ffp ?? dashboard?.ffpStatus ?? null;

  useEffect(() => {
    if (!activeSaveId) return;
    void loadTransfersHub();
  }, [activeSaveId, loadTransfersHub]);

  useEffect(() => {
    if (!activeSaveId || activeSubTab !== 'squad-status') return;
    if (squadPlayers.length === 0 || (userClubId && squadClub?.id !== userClubId)) {
      void loadSquad();
    }
  }, [activeSaveId, activeSubTab, squadPlayers.length, squadClub?.id, userClubId, loadSquad]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(searchQuery.trim());
    }, 120);
    return () => window.clearTimeout(timer);
  }, [searchQuery]);

  const fetchSearch = useCallback(async () => {
    if (!activeSaveId) return;
    setSearchLoading(true);
    setSearchError(null);
    try {
      const parsedMinAge = minAge.trim() ? Number.parseInt(minAge, 10) : undefined;
      const parsedMaxAge = maxAge.trim() ? Number.parseInt(maxAge, 10) : undefined;
      const parsedMaxValM = maxValueMillions.trim() ? Number.parseFloat(maxValueMillions) : undefined;
      const maxValueUsd =
        parsedMaxValM !== undefined && Number.isFinite(parsedMaxValM) && parsedMaxValM >= 0
          ? Math.round(parsedMaxValM * 1_000_000)
          : undefined;

      const res = await apiClient.searchTransferPlayers(activeSaveId, {
        q: debouncedQuery || undefined,
        position: positionFilter || undefined,
        minAge: parsedMinAge !== undefined && Number.isFinite(parsedMinAge) ? parsedMinAge : undefined,
        maxAge: parsedMaxAge !== undefined && Number.isFinite(parsedMaxAge) ? parsedMaxAge : undefined,
        maxValueUsd,
        filter: searchFilter,
        excludeOwnClub: true,
        sort: sortBy,
        page,
        pageSize: 25,
      });
      setSearchResults(res.players);
      setSearchTotal(res.total);
      setSearchTotalPages(Math.max(1, res.totalPages));
    } catch (err) {
      setSearchError(err instanceof Error ? err.message : 'Unable to search players.');
    } finally {
      setSearchLoading(false);
    }
  }, [
    activeSaveId,
    debouncedQuery,
    positionFilter,
    minAge,
    maxAge,
    maxValueMillions,
    searchFilter,
    sortBy,
    page,
  ]);

  useEffect(() => {
    if (activeSubTab !== 'search') return;
    void fetchSearch();
  }, [activeSubTab, fetchSearch]);

  const handleInspectPlayer = (playerId: string) => {
    setActiveTab('squad');
    void selectPlayer(playerId);
  };

  const handleToggleShortlist = async (playerId: string) => {
    await toggleShortlist(playerId);
  };

  const handleUpdateSquadStatus = async (player: Player, nextStatus: TransferStatus) => {
    const rawAsking = askingPricesUsd[player.id];
    const parsedAsking =
      rawAsking !== undefined && rawAsking.trim() !== ''
        ? Math.max(0, Math.round(Number.parseFloat(rawAsking) * 1_000_000))
        : undefined;
    await updatePlayerTransferStatus(player.id, {
      transferStatus: nextStatus,
      askingPriceUsd:
        parsedAsking !== undefined && Number.isFinite(parsedAsking) ? parsedAsking : undefined,
    });
  };

  const handleOfferToClubs = async (player: Player) => {
    const rawAsking = askingPricesUsd[player.id];
    const parsedAsking =
      rawAsking !== undefined && rawAsking.trim() !== ''
        ? Math.max(0, Math.round(Number.parseFloat(rawAsking) * 1_000_000))
        : Math.round(player.marketValueUsd);
    await updatePlayerTransferStatus(player.id, {
      transferStatus: 'TRANSFER_LISTED',
      askingPriceUsd: Number.isFinite(parsedAsking) ? parsedAsking : player.marketValueUsd,
      offerToClubs: true,
    });
  };

  const availableTransferBudgetUsd =
    transfersHub?.finances.availableTransferBudgetUsd ?? dashboard?.club.transferBudgetUsd ?? 0;
  const totalTransferBudgetUsd =
    transfersHub?.finances.transferBudgetUsd ?? dashboard?.club.transferBudgetUsd ?? 0;
  const reservedTransferBudgetUsd = transfersHub?.finances.reservedTransferBudgetUsd ?? 0;
  const availableWageBudgetUsd =
    transfersHub?.finances.availableWeeklyWagesUsd ?? dashboard?.club.wageBudgetWeeklyUsd ?? 0;
  const totalWageBudgetUsd =
    transfersHub?.finances.wageBudgetWeeklyUsd ?? dashboard?.club.wageBudgetWeeklyUsd ?? 0;
  const balanceUsd = transfersHub?.finances.balanceUsd ?? dashboard?.club.balanceUsd ?? 0;

  const incomingOffers = transfersHub?.incomingOffers ?? [];
  const outgoingOffers = transfersHub?.outgoingOffers ?? [];
  const contractNegotiations = transfersHub?.contractNegotiations ?? [];
  const activeLoans = transfersHub?.activeLoans ?? [];
  const pendingTransfers = transfersHub?.pendingTransfers ?? [];
  const shortlistEntries = transfersHub?.shortlist ?? [];
  const transferHistory = transfersHub?.transferHistory ?? [];

  const activeDealsCount =
    incomingOffers.filter((o) => o.status === 'NEGOTIATING' || o.status === 'COUNTERED').length +
    outgoingOffers.filter(
      (o) =>
        o.status === 'NEGOTIATING' ||
        o.status === 'COUNTERED' ||
        o.status === 'CONTRACT_STAGE',
    ).length +
    contractNegotiations.filter((n) => n.status === 'OPEN' || n.status === 'COUNTERED').length +
    activeLoans.filter((l) => l.status === 'ACTIVE').length;

  const filteredHistory = useMemo(() => {
    if (historyScope === 'CLUB' && userClubId) {
      return transferHistory.filter(
        (entry) => entry.fromClubId === userClubId || entry.toClubId === userClubId,
      );
    }
    return transferHistory;
  }, [transferHistory, historyScope, userClubId]);

  const expiringSquadCount = useMemo(() => {
    if (!currentDate || squadPlayers.length === 0 || (userClubId && squadClub?.id !== userClubId)) {
      return transfersHub?.expiringSquadPlayers.length ?? 0;
    }
    return squadPlayers.filter((p) => {
      if (p.loanInfo && userClubId && p.loanInfo.parentClubId !== userClubId) return false;
      if (!p.contractExpiry) return false;
      const days = diffIsoDays(currentDate, p.contractExpiry);
      return Number.isFinite(days) && days >= 0 && days <= 183;
    }).length;
  }, [squadPlayers, squadClub?.id, currentDate, userClubId, transfersHub?.expiringSquadPlayers.length]);

  const subTabs: ReadonlyArray<{
    id: TransfersTabId;
    label: string;
    icon: typeof Search;
    badge?: number;
  }> = [
    { id: 'search', label: 'Player Search', icon: Search },
    { id: 'shortlist', label: 'Shortlist', icon: Bookmark, badge: shortlistEntries.length },
    { id: 'deals', label: 'Active Deals & Loans', icon: Handshake, badge: activeDealsCount },
    {
      id: 'squad-status',
      label: 'Squad Status',
      icon: Users,
      badge: expiringSquadCount > 0 ? expiringSquadCount : undefined,
    },
    { id: 'history', label: 'Transfer History', icon: History, badge: transferHistory.length },
  ];

  const renderLoanRow = (loan: EnrichedActiveLoan) => {
    const canRecall = loan.direction === 'OUT' && loan.status === 'ACTIVE' && loan.recallable !== false;
    const canExerciseBuy =
      loan.direction === 'IN' &&
      loan.status === 'ACTIVE' &&
      loan.optionalBuyFeeUsd !== null &&
      loan.optionalBuyFeeUsd > 0;

    return (
      <div
        key={loan.id}
        className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-[#1f293d] bg-[#0c111b] px-3.5 py-2.5 text-xs"
      >
        <div className="flex flex-wrap items-center gap-2.5 min-w-0">
          <span
            className={`rounded border px-1.5 py-0.5 text-[10px] font-bold uppercase ${
              loan.direction === 'IN'
                ? 'border-sky-500/45 bg-sky-500/15 text-sky-300'
                : 'border-violet-500/45 bg-violet-500/15 text-violet-300'
            }`}
          >
            {loan.direction === 'IN' ? 'LOAN IN' : 'LOAN OUT'}
          </span>
          <span
            className={`rounded border px-1.5 py-0.5 text-[10px] font-bold uppercase ${getPositionBadgeClass(loan.playerPosition)}`}
          >
            {loan.playerPosition}
          </span>
          <button
            type="button"
            onClick={() => handleInspectPlayer(loan.playerId)}
            className="font-semibold text-white hover:text-emerald-300 transition-colors truncate"
          >
            {loan.playerName}
          </button>
          <span className="text-slate-400">
            {loan.direction === 'IN'
              ? `from ${loan.parentClubName}`
              : `at ${loan.borrowingClubName}`}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="fm-tabular flex flex-wrap items-center gap-2 text-[11px] text-slate-300">
            <span>{loan.wageSplitPct}% wage</span>
            <span>·</span>
            <span>{formatUsd(loan.monthlyFeeUsd)}/mo</span>
            <span>·</span>
            <span>Ends {loan.endDate}</span>
            {loan.optionalBuyFeeUsd ? (
              <span className="rounded border border-emerald-500/35 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-300">
                Opt. Buy {formatUsd(loan.optionalBuyFeeUsd)}
              </span>
            ) : null}
            {loan.mandatoryBuyFeeUsd ? (
              <span className="rounded border border-amber-500/35 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300">
                Mand. Buy {formatUsd(loan.mandatoryBuyFeeUsd)}
              </span>
            ) : null}
          </div>

          <div className="flex items-center gap-1.5">
            {canRecall ? (
              <button
                type="button"
                disabled={transferActionLoading}
                onClick={() => void recallLoan(loan.id)}
                className="inline-flex items-center gap-1 rounded border border-violet-500/45 bg-violet-500/15 px-2.5 py-1 text-[11px] font-bold text-violet-200 hover:bg-violet-500/25 disabled:opacity-50 transition-colors"
              >
                <RotateCcw className="h-3 w-3" />
                <span>Recall</span>
              </button>
            ) : null}
            {canExerciseBuy ? (
              <button
                type="button"
                disabled={transferActionLoading}
                onClick={() => void exerciseLoanBuyOption(loan.id)}
                className="inline-flex items-center gap-1 rounded bg-emerald-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-emerald-500 disabled:opacity-50 transition-colors"
              >
                <FileSignature className="h-3 w-3" />
                <span>Exercise Buy Option</span>
              </button>
            ) : null}
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-4">
      {/* Top Transfer Window Status Bar & Budget Summary */}
      <section className="fm-panel rounded-lg p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <ArrowLeftRight className="h-5 w-5 text-emerald-400" />
            <div>
              <h1 className="text-base font-bold uppercase tracking-wider text-white">
                Transfer Center
              </h1>
              <p className="text-xs text-slate-400">
                Global scouting search, shortlist tracking, live club bids, loans, and contract talks.
              </p>
            </div>
          </div>

          {transferWindow ? (
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`fm-tabular inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-bold ${
                  transferWindow.isOpen
                    ? transferWindow.isDeadlineDay
                      ? 'border-amber-400/60 bg-amber-500/20 text-amber-200'
                      : 'border-emerald-500/45 bg-emerald-500/15 text-emerald-300'
                    : 'border-slate-600/60 bg-slate-800/70 text-slate-300'
                }`}
              >
                <CalendarClock className="h-3.5 w-3.5" />
                {transferWindow.isOpen ? (
                  <span>
                    {transferWindow.windowName} Window Open ·{' '}
                    {transferWindow.isDeadlineDay
                      ? `Closes Today (${transferWindow.closeDate})`
                      : `${transferWindow.daysRemaining}d left (Closes ${transferWindow.closeDate})`}
                  </span>
                ) : (
                  <span>Window Closed · Next Opens {transferWindow.nextOpenDate}</span>
                )}
              </span>
            </div>
          ) : null}
        </div>

        {/* Deadline Day Alert Strip */}
        {transferWindow?.isDeadlineDay ? (
          <div
            role="status"
            className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-500/50 bg-amber-950/45 px-3.5 py-2 text-xs text-amber-200"
          >
            <div className="flex items-center gap-2 font-semibold">
              <Flame className="h-4 w-4 text-amber-400 shrink-0" />
              <span>
                Transfer Deadline Day — The {transferWindow.windowName.toLowerCase()} registration
                window closes at midnight ({transferWindow.closeDate}). Finalize active deals now!
              </span>
            </div>
            <span className="rounded bg-amber-500/25 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-amber-100">
              Deadline Day
            </span>
          </div>
        ) : null}

        {/* FFP Embargo / Risk Banner */}
        {ffp?.status === 'EMBARGO' ? (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-rose-500/55 bg-rose-950/50 px-3.5 py-2 text-xs text-rose-200"
          >
            <div className="flex items-center gap-2">
              <ShieldAlert className="h-4 w-4 text-rose-400 shrink-0" />
              <span>
                <strong>FFP Transfer Embargo Active:</strong> Permanent cash signings and loan
                buyouts are blocked. Free Agents, Bosman pre-contracts, and own-squad renewals remain
                permitted within your wage budget.
              </span>
            </div>
            <span className="rounded border border-rose-400/40 bg-rose-500/20 px-2 py-0.5 text-[10px] font-bold uppercase text-rose-200">
              Embargo
            </span>
          </div>
        ) : ffp?.status === 'AT_RISK' ? (
          <div className="flex items-center gap-2 rounded-md border border-amber-500/40 bg-amber-950/30 px-3.5 py-2 text-xs text-amber-200">
            <AlertTriangle className="h-4 w-4 text-amber-400 shrink-0" />
            <span>FFP Watch: {ffp.summaryMessage}</span>
          </div>
        ) : null}

        {/* Budget Summary Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
          <div className="rounded-md border border-[#1f293d] bg-[#0c111b] px-3 py-2.5">
            <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-slate-500">
              <span>Available Transfer Budget</span>
              <DollarSign className="h-3.5 w-3.5 text-emerald-400" />
            </div>
            <div className="fm-tabular mt-1 text-base font-bold text-emerald-300">
              {formatUsd(availableTransferBudgetUsd)}
            </div>
            <div className="fm-tabular text-[11px] text-slate-400">
              Total {formatUsd(totalTransferBudgetUsd)}
              {reservedTransferBudgetUsd > 0
                ? ` · Reserved ${formatUsd(reservedTransferBudgetUsd)}`
                : ''}
            </div>
          </div>

          <div className="rounded-md border border-[#1f293d] bg-[#0c111b] px-3 py-2.5">
            <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-slate-500">
              <span>Available Weekly Wages</span>
              <Briefcase className="h-3.5 w-3.5 text-sky-400" />
            </div>
            <div
              className={`fm-tabular mt-1 text-base font-bold ${
                availableWageBudgetUsd < 0 ? 'text-rose-300' : 'text-sky-300'
              }`}
            >
              {formatWeeklyWageUsd(availableWageBudgetUsd)}
            </div>
            <div className="fm-tabular text-[11px] text-slate-400">
              Budget {formatWeeklyWageUsd(totalWageBudgetUsd)}
            </div>
          </div>

          <div className="rounded-md border border-[#1f293d] bg-[#0c111b] px-3 py-2.5">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
              Club Balance
            </div>
            <div
              className={`fm-tabular mt-1 text-base font-bold ${
                balanceUsd < 0 ? 'text-rose-300' : 'text-white'
              }`}
            >
              {formatUsd(balanceUsd)}
            </div>
            <div className="text-[11px] text-slate-400">
              FFP: {ffp ? ffp.status.replace(/_/g, ' ') : 'Compliant'}
            </div>
          </div>

          <div className="rounded-md border border-[#1f293d] bg-[#0c111b] px-3 py-2.5">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
              Active Activity
            </div>
            <div className="fm-tabular mt-1 text-base font-bold text-amber-300">
              {activeDealsCount} active
            </div>
            <div className="fm-tabular text-[11px] text-slate-400">
              {shortlistEntries.length} shortlisted · {pendingTransfers.length} pending
            </div>
          </div>
        </div>
      </section>

      {/* 5-Tab Sub-Navigation */}
      <div
        role="tablist"
        aria-label="Transfer Center sections"
        className="flex items-center gap-1.5 overflow-x-auto border-b border-[#243045] pb-2"
      >
        {subTabs.map((tab) => {
          const Icon = tab.icon;
          const active = activeSubTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setActiveSubTab(tab.id)}
              className={`inline-flex shrink-0 items-center gap-1.5 rounded-md px-3 py-2 text-xs font-bold transition-colors ${
                active
                  ? 'bg-emerald-600 text-white shadow-sm'
                  : 'border border-[#243045] bg-[#111621] text-slate-300 hover:bg-[#192132] hover:text-white'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{tab.label}</span>
              {tab.badge !== undefined && tab.badge > 0 ? (
                <span
                  className={`fm-tabular rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                    active ? 'bg-black/25 text-white' : 'bg-[#1d2738] text-slate-200'
                  }`}
                >
                  {tab.badge}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>

      {/* TAB 1: PLAYER SEARCH */}
      {activeSubTab === 'search' ? (
        <section className="fm-panel rounded-lg overflow-hidden">
          {/* Filter Controls */}
          <div className="border-b border-[#243045] bg-[#0e131e] p-3.5 space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  aria-label="Search players"
                  value={searchQuery}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setPage(1);
                  }}
                  placeholder="Search player name, club, or nationality..."
                  className="w-full rounded-md border border-[#2b3952] bg-[#0b0f17] pl-8 pr-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
                />
              </div>

              <select
                aria-label="Position filter"
                value={positionFilter}
                onChange={(e) => {
                  setPositionFilter(e.target.value as PositionCode | '');
                  setPage(1);
                }}
                className="rounded-md border border-[#2b3952] bg-[#0b0f17] px-2.5 py-1.5 text-xs text-slate-100 focus:border-emerald-500 focus:outline-none"
              >
                <option value="">All Positions</option>
                {POSITION_CODES.map((pos) => (
                  <option key={pos} value={pos}>
                    {pos}
                  </option>
                ))}
              </select>

              <input
                type="number"
                aria-label="Minimum age"
                min={15}
                max={45}
                value={minAge}
                onChange={(e) => {
                  setMinAge(e.target.value);
                  setPage(1);
                }}
                placeholder="Min Age"
                className="w-20 rounded-md border border-[#2b3952] bg-[#0b0f17] px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
              />

              <input
                type="number"
                aria-label="Maximum age"
                min={15}
                max={45}
                value={maxAge}
                onChange={(e) => {
                  setMaxAge(e.target.value);
                  setPage(1);
                }}
                placeholder="Max Age"
                className="w-20 rounded-md border border-[#2b3952] bg-[#0b0f17] px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
              />

              <input
                type="number"
                aria-label="Max value USD millions"
                min={0}
                step={1}
                value={maxValueMillions}
                onChange={(e) => {
                  setMaxValueMillions(e.target.value);
                  setPage(1);
                }}
                placeholder="Max $M"
                className="w-24 rounded-md border border-[#2b3952] bg-[#0b0f17] px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
              />

              <select
                aria-label="Sort players"
                value={sortBy}
                onChange={(e) => {
                  setSortBy(e.target.value as TransferSearchSort);
                  setPage(1);
                }}
                className="rounded-md border border-[#2b3952] bg-[#0b0f17] px-2.5 py-1.5 text-xs text-slate-100 focus:border-emerald-500 focus:outline-none"
              >
                {SORT_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            {/* Market Status Filter Chips */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                {SEARCH_FILTER_OPTIONS.map((opt) => {
                  const active = searchFilter === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        setSearchFilter(opt.id);
                        setPage(1);
                      }}
                      className={`rounded px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                        active
                          ? 'bg-emerald-600 text-white'
                          : 'bg-[#141b29] text-slate-300 hover:bg-[#1c2638] hover:text-white'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>

              <span className="fm-tabular text-[11px] text-slate-400">
                {searchTotal.toLocaleString('en-US')} players matched
              </span>
            </div>
          </div>

          {/* Search Error */}
          {searchError ? (
            <div className="p-4 text-xs text-rose-300 bg-rose-950/30 border-b border-rose-500/30">
              {searchError}
            </div>
          ) : null}

          {/* Results Table */}
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#243045] bg-[#0c111b] text-[10px] font-bold uppercase tracking-wider text-slate-400">
                <tr>
                  <th className="px-3 py-2.5 w-10">Star</th>
                  <th className="px-3 py-2.5">Player</th>
                  <th className="px-3 py-2.5">Pos</th>
                  <th className="px-3 py-2.5">Age</th>
                  <th className="px-3 py-2.5">Club</th>
                  <th className="px-3 py-2.5">Status</th>
                  <th className="px-3 py-2.5 text-right">Value</th>
                  <th className="px-3 py-2.5 text-right">Wage</th>
                  <th className="px-3 py-2.5">Expiry</th>
                  <th className="px-3 py-2.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1a2233]">
                {searchLoading && searchResults.length === 0 ? (
                  <tr>
                    <td colSpan={10} className="px-4 py-8 text-center text-slate-400">
                      Searching transfer database...
                    </td>
                  </tr>
                ) : searchResults.length === 0 ? (
                  <tr>
                    <td colSpan={10} className="px-4 py-8 text-center text-slate-500">
                      No players match your current filters.
                    </td>
                  </tr>
                ) : (
                  searchResults.map((p) => {
                    const isShortlisted = transfersHub
                      ? shortlistIds.includes(p.id)
                      : shortlistIds.includes(p.id) || p.isShortlisted;
                    return (
                      <tr key={p.id} className="hover:bg-[#141c2b] transition-colors">
                        <td className="px-3 py-2">
                          <button
                            type="button"
                            aria-label={
                              isShortlisted
                                ? `Remove ${p.name} from shortlist`
                                : `Shortlist ${p.name}`
                            }
                            aria-pressed={isShortlisted}
                            onClick={() => void handleToggleShortlist(p.id)}
                            className="inline-flex h-7 w-7 items-center justify-center rounded border border-[#243045] bg-[#0c111b] hover:bg-[#182235] transition-colors"
                          >
                            <Star
                              className={`h-3.5 w-3.5 ${
                                isShortlisted
                                  ? 'fill-amber-400 text-amber-400'
                                  : 'text-slate-400'
                              }`}
                            />
                          </button>
                        </td>
                        <td className="px-3 py-2">
                          <button
                            type="button"
                            onClick={() => handleInspectPlayer(p.id)}
                            className="font-semibold text-white hover:text-emerald-300 text-left transition-colors"
                          >
                            {p.name}
                          </button>
                          <div className="text-[10px] text-slate-500">{p.nationality}</div>
                        </td>
                        <td className="px-3 py-2">
                          <span
                            className={`rounded border px-1.5 py-0.5 text-[10px] font-bold uppercase ${getPositionBadgeClass(p.primaryPosition)}`}
                          >
                            {p.primaryPosition}
                          </span>
                        </td>
                        <td className="fm-tabular px-3 py-2 text-slate-200">{p.age}</td>
                        <td className="px-3 py-2 text-slate-300">
                          {p.isFreeAgent ? (
                            <span className="rounded border border-emerald-500/40 bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-bold uppercase text-emerald-300">
                              Free Agent
                            </span>
                          ) : (
                            <span>{p.clubName}</span>
                          )}
                        </td>
                        <td className="px-3 py-2">
                          <div className="flex flex-wrap items-center gap-1">
                            {p.isBosmanEligible ? (
                              <span className="rounded border border-violet-500/45 bg-violet-500/15 px-1.5 py-0.5 text-[10px] font-bold text-violet-300">
                                Bosman
                              </span>
                            ) : null}
                            {p.transferStatus === 'TRANSFER_LISTED' ? (
                              <span className="rounded border border-amber-500/45 bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-bold text-amber-300">
                                Listed
                              </span>
                            ) : null}
                            {p.transferStatus === 'LOAN_LISTED' ? (
                              <span className="rounded border border-sky-500/45 bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-bold text-sky-300">
                                Loan Listed
                              </span>
                            ) : null}
                            {p.hasPendingTransfer ? (
                              <span className="rounded border border-slate-500/45 bg-slate-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-slate-300">
                                Pending Move
                              </span>
                            ) : null}
                          </div>
                        </td>
                        <td className="fm-tabular px-3 py-2 text-right font-semibold text-emerald-300">
                          {formatUsd(p.valuation.marketValueUsd)}
                        </td>
                        <td className="fm-tabular px-3 py-2 text-right text-slate-300">
                          {p.isFreeAgent ? '—' : formatWeeklyWageUsd(p.wageWeeklyUsd)}
                        </td>
                        <td className="fm-tabular px-3 py-2 text-slate-400">
                          {p.isFreeAgent ? 'Unattached' : p.contractExpiry}
                        </td>
                        <td className="px-3 py-2 text-right">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            {p.isFreeAgent || p.isBosmanEligible ? (
                              <button
                                type="button"
                                onClick={() =>
                                  openContractModal({
                                    playerId: p.id,
                                    player: p,
                                    negotiationType: p.isFreeAgent ? 'FREE_AGENT' : 'BOSMAN',
                                  })
                                }
                                className="rounded border border-sky-500/50 bg-sky-600/20 px-2.5 py-1 text-[11px] font-bold text-sky-200 hover:bg-sky-600/35 transition-colors"
                              >
                                Approach to Sign
                              </button>
                            ) : null}
                            {!p.isFreeAgent ? (
                              <button
                                type="button"
                                onClick={() =>
                                  openTransferModal({
                                    player: p,
                                    playerId: p.id,
                                    suggestedFeeUsd: p.valuation.marketValueUsd,
                                  })
                                }
                                className="rounded bg-emerald-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-emerald-500 transition-colors"
                              >
                                Make Offer
                              </button>
                            ) : null}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Pagination */}
          <div className="flex items-center justify-between border-t border-[#243045] bg-[#0c111b] px-4 py-2.5 text-xs text-slate-400">
            <span className="fm-tabular">
              Page {page} of {searchTotalPages}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={page <= 1 || searchLoading}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="rounded border border-[#2b3952] bg-[#141b29] px-2.5 py-1 text-xs font-semibold text-slate-200 hover:bg-[#1b2436] disabled:opacity-40"
              >
                Previous
              </button>
              <button
                type="button"
                disabled={page >= searchTotalPages || searchLoading}
                onClick={() => setPage((p) => Math.min(searchTotalPages, p + 1))}
                className="rounded border border-[#2b3952] bg-[#141b29] px-2.5 py-1 text-xs font-semibold text-slate-200 hover:bg-[#1b2436] disabled:opacity-40"
              >
                Next
              </button>
            </div>
          </div>
        </section>
      ) : null}

      {/* TAB 2: SHORTLIST */}
      {activeSubTab === 'shortlist' ? (
        <section className="fm-panel rounded-lg overflow-hidden">
          <div className="flex items-center justify-between border-b border-[#243045] bg-[#0e131e] px-4 py-3">
            <div className="flex items-center gap-2">
              <Star className="h-4 w-4 fill-amber-400 text-amber-400" />
              <h2 className="text-xs font-bold uppercase tracking-wider text-white">
                Transfer Shortlist ({shortlistEntries.length})
              </h2>
            </div>
          </div>

          {shortlistEntries.length === 0 ? (
            <div className="p-8 text-center space-y-3">
              <p className="text-xs text-slate-400">
                Your transfer shortlist is empty. Bookmark players from Player Search or any Player
                Profile.
              </p>
              <button
                type="button"
                onClick={() => setActiveSubTab('search')}
                className="rounded bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-500"
              >
                Browse Player Search
              </button>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#243045] bg-[#0c111b] text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  <tr>
                    <th className="px-3 py-2.5 w-10">Star</th>
                    <th className="px-3 py-2.5">Player</th>
                    <th className="px-3 py-2.5">Pos</th>
                    <th className="px-3 py-2.5">Club</th>
                    <th className="px-3 py-2.5">Status</th>
                    <th className="px-3 py-2.5 text-right">Value</th>
                    <th className="px-3 py-2.5 text-right">Wage</th>
                    <th className="px-3 py-2.5">Added</th>
                    <th className="px-3 py-2.5 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1a2233]">
                  {shortlistEntries.map((entry) => {
                    const p = entry.player;
                    if (!p) return null;
                    return (
                      <tr key={entry.playerId} className="hover:bg-[#141c2b]">
                        <td className="px-3 py-2">
                          <button
                            type="button"
                            aria-label={`Remove ${p.name} from shortlist`}
                            onClick={() => void removeShortlist(entry.playerId)}
                            className="inline-flex h-7 w-7 items-center justify-center rounded border border-amber-400/40 bg-amber-500/15 hover:bg-amber-500/25"
                          >
                            <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-400" />
                          </button>
                        </td>
                        <td className="px-3 py-2">
                          <button
                            type="button"
                            onClick={() => handleInspectPlayer(p.id)}
                            className="font-semibold text-white hover:text-emerald-300 text-left"
                          >
                            {p.name}
                          </button>
                          <div className="text-[10px] text-slate-500">
                            Age {p.age} · {p.nationality}
                          </div>
                        </td>
                        <td className="px-3 py-2">
                          <span
                            className={`rounded border px-1.5 py-0.5 text-[10px] font-bold uppercase ${getPositionBadgeClass(p.primaryPosition)}`}
                          >
                            {p.primaryPosition}
                          </span>
                        </td>
                        <td className="px-3 py-2 text-slate-300">
                          {entry.isFreeAgent ? (
                            <span className="rounded border border-emerald-500/40 bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-bold uppercase text-emerald-300">
                              Free Agent
                            </span>
                          ) : (
                            entry.clubName
                          )}
                        </td>
                        <td className="px-3 py-2">
                          <div className="flex flex-wrap items-center gap-1">
                            {entry.isBosmanEligible ? (
                              <span className="rounded border border-violet-500/45 bg-violet-500/15 px-1.5 py-0.5 text-[10px] font-bold text-violet-300">
                                Bosman
                              </span>
                            ) : null}
                            {p.transferStatus === 'TRANSFER_LISTED' ? (
                              <span className="rounded border border-amber-500/45 bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-bold text-amber-300">
                                Listed
                              </span>
                            ) : null}
                            {p.transferStatus === 'LOAN_LISTED' ? (
                              <span className="rounded border border-sky-500/45 bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-bold text-sky-300">
                                Loan Listed
                              </span>
                            ) : null}
                          </div>
                        </td>
                        <td className="fm-tabular px-3 py-2 text-right font-semibold text-emerald-300">
                          {formatUsd(entry.valuation?.marketValueUsd ?? p.marketValueUsd)}
                        </td>
                        <td className="fm-tabular px-3 py-2 text-right text-slate-300">
                          {entry.isFreeAgent ? '—' : formatWeeklyWageUsd(p.wageWeeklyUsd)}
                        </td>
                        <td className="fm-tabular px-3 py-2 text-slate-400">{entry.addedDate}</td>
                        <td className="px-3 py-2 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            {entry.isFreeAgent || entry.isBosmanEligible ? (
                              <button
                                type="button"
                                onClick={() =>
                                  openContractModal({
                                    playerId: p.id,
                                    player: p,
                                    negotiationType: entry.isFreeAgent ? 'FREE_AGENT' : 'BOSMAN',
                                  })
                                }
                                className="rounded border border-sky-500/50 bg-sky-600/20 px-2.5 py-1 text-[11px] font-bold text-sky-200 hover:bg-sky-600/35"
                              >
                                Approach to Sign
                              </button>
                            ) : null}
                            {!entry.isFreeAgent ? (
                              <button
                                type="button"
                                onClick={() =>
                                  openTransferModal({
                                    player: p,
                                    playerId: p.id,
                                    suggestedFeeUsd:
                                      entry.valuation?.marketValueUsd ?? p.marketValueUsd,
                                  })
                                }
                                className="rounded bg-emerald-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-emerald-500"
                              >
                                Make Offer
                              </button>
                            ) : null}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ) : null}

      {/* TAB 3: ACTIVE DEALS & LOANS */}
      {activeSubTab === 'deals' ? (
        <div className="space-y-4">
          {transfersHubLoading && !transfersHub ? (
            <div className="fm-panel rounded-lg p-6 text-center text-xs text-slate-400">
              Loading active transfer deals and loans...
            </div>
          ) : null}

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            {/* Incoming Bids */}
            <section className="fm-panel rounded-lg overflow-hidden">
              <div className="flex items-center justify-between border-b border-[#243045] bg-[#0e131e] px-4 py-2.5">
                <h2 className="text-xs font-bold uppercase tracking-wider text-white">
                  Incoming Offers ({incomingOffers.length})
                </h2>
              </div>
              <div className="p-3 space-y-2">
                {incomingOffers.length === 0 ? (
                  <p className="py-4 text-center text-xs text-slate-500">
                    No incoming offers for your players.
                  </p>
                ) : (
                  incomingOffers.map((offer) => {
                    const actionable =
                      offer.status === 'NEGOTIATING' || offer.status === 'COUNTERED';
                    return (
                      <div
                        key={offer.id}
                        className="rounded-md border border-[#1f293d] bg-[#0c111b] p-3 space-y-2 text-xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span
                              className={`rounded border px-1.5 py-0.5 text-[10px] font-bold uppercase ${getPositionBadgeClass(offer.playerPosition)}`}
                            >
                              {offer.playerPosition}
                            </span>
                            <button
                              type="button"
                              onClick={() => handleInspectPlayer(offer.playerId)}
                              className="font-bold text-white hover:text-emerald-300"
                            >
                              {offer.playerName}
                            </button>
                            <span className="text-slate-400">from {offer.fromClubName}</span>
                          </div>
                          <span
                            className={`rounded border px-1.5 py-0.5 text-[10px] font-bold uppercase ${getOfferStatusBadgeClass(offer.status)}`}
                          >
                            {offer.status.replace(/_/g, ' ')}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-300">
                          <span className="fm-tabular font-semibold text-emerald-300">
                            {offer.offerType} · {formatOfferSummary(offer)}
                          </span>
                          <span className="fm-tabular text-slate-400">
                            Round {offer.round}/5 · Patience {offer.patience}%
                          </span>
                        </div>
                        {actionable ? (
                          <div className="flex flex-wrap items-center gap-1.5 pt-1">
                            <button
                              type="button"
                              disabled={transferActionLoading}
                              onClick={() =>
                                void respondTransferOffer(offer.id, { action: 'ACCEPT' })
                              }
                              className="inline-flex items-center gap-1 rounded bg-emerald-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-emerald-500 disabled:opacity-50"
                            >
                              <Check className="h-3 w-3" />
                              <span>Accept</span>
                            </button>
                            <button
                              type="button"
                              disabled={transferActionLoading}
                              onClick={() =>
                                openTransferModal({
                                  offerId: offer.id,
                                  offer,
                                  playerId: offer.playerId,
                                })
                              }
                              className="inline-flex items-center gap-1 rounded border border-sky-500/45 bg-sky-500/15 px-2.5 py-1 text-[11px] font-bold text-sky-200 hover:bg-sky-500/25 disabled:opacity-50"
                            >
                              <Handshake className="h-3 w-3" />
                              <span>Negotiate</span>
                            </button>
                            <button
                              type="button"
                              disabled={transferActionLoading}
                              onClick={() =>
                                void respondTransferOffer(offer.id, { action: 'REJECT' })
                              }
                              className="inline-flex items-center gap-1 rounded border border-rose-500/45 bg-rose-500/15 px-2.5 py-1 text-[11px] font-bold text-rose-200 hover:bg-rose-500/25 disabled:opacity-50"
                            >
                              <X className="h-3 w-3" />
                              <span>Reject</span>
                            </button>
                          </div>
                        ) : null}
                      </div>
                    );
                  })
                )}
              </div>
            </section>

            {/* Outgoing Offers */}
            <section className="fm-panel rounded-lg overflow-hidden">
              <div className="flex items-center justify-between border-b border-[#243045] bg-[#0e131e] px-4 py-2.5">
                <h2 className="text-xs font-bold uppercase tracking-wider text-white">
                  Outgoing Offers ({outgoingOffers.length})
                </h2>
              </div>
              <div className="p-3 space-y-2">
                {outgoingOffers.length === 0 ? (
                  <p className="py-4 text-center text-xs text-slate-500">
                    No outgoing transfer or loan offers submitted.
                  </p>
                ) : (
                  outgoingOffers.map((offer) => (
                    <div
                      key={offer.id}
                      className="rounded-md border border-[#1f293d] bg-[#0c111b] p-3 space-y-2 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span
                            className={`rounded border px-1.5 py-0.5 text-[10px] font-bold uppercase ${getPositionBadgeClass(offer.playerPosition)}`}
                          >
                            {offer.playerPosition}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleInspectPlayer(offer.playerId)}
                            className="font-bold text-white hover:text-emerald-300"
                          >
                            {offer.playerName}
                          </button>
                          <span className="text-slate-400">at {offer.toClubName}</span>
                        </div>
                        <span
                          className={`rounded border px-1.5 py-0.5 text-[10px] font-bold uppercase ${getOfferStatusBadgeClass(offer.status)}`}
                        >
                          {offer.status.replace(/_/g, ' ')}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-300">
                        <span className="fm-tabular font-semibold text-emerald-300">
                          {offer.offerType} · {formatOfferSummary(offer)}
                        </span>
                        <span className="fm-tabular text-slate-400">
                          Round {offer.round}/5 · Patience {offer.patience}%
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 pt-1">
                        {offer.status === 'CONTRACT_STAGE' ? (
                          <button
                            type="button"
                            onClick={() =>
                              openContractModal({
                                playerId: offer.playerId,
                                negotiationType: 'TRANSFER',
                                linkedOfferId: offer.id,
                              })
                            }
                            className="inline-flex items-center gap-1 rounded bg-emerald-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-emerald-500"
                          >
                            <FileSignature className="h-3 w-3" />
                            <span>Proceed to Contract Talks</span>
                          </button>
                        ) : offer.status === 'NEGOTIATING' || offer.status === 'COUNTERED' ? (
                          <>
                            <button
                              type="button"
                              onClick={() =>
                                openTransferModal({
                                  offerId: offer.id,
                                  offer,
                                  playerId: offer.playerId,
                                })
                              }
                              className="inline-flex items-center gap-1 rounded border border-sky-500/45 bg-sky-500/15 px-2.5 py-1 text-[11px] font-bold text-sky-200 hover:bg-sky-500/25"
                            >
                              <Handshake className="h-3 w-3" />
                              <span>Resume</span>
                            </button>
                            <button
                              type="button"
                              disabled={transferActionLoading}
                              onClick={() =>
                                void respondTransferOffer(offer.id, { action: 'WITHDRAW' })
                              }
                              className="inline-flex items-center gap-1 rounded border border-rose-500/45 bg-rose-500/15 px-2.5 py-1 text-[11px] font-bold text-rose-200 hover:bg-rose-500/25 disabled:opacity-50"
                            >
                              <X className="h-3 w-3" />
                              <span>Withdraw</span>
                            </button>
                          </>
                        ) : null}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </section>
          </div>

          {/* Active Contract Negotiations */}
          <section className="fm-panel rounded-lg overflow-hidden">
            <div className="flex items-center justify-between border-b border-[#243045] bg-[#0e131e] px-4 py-2.5">
              <h2 className="text-xs font-bold uppercase tracking-wider text-white">
                Contract Negotiations ({contractNegotiations.length})
              </h2>
            </div>
            <div className="p-3 space-y-2">
              {contractNegotiations.length === 0 ? (
                <p className="py-3 text-center text-xs text-slate-500">
                  No active player contract talks.
                </p>
              ) : (
                contractNegotiations.map((neg) => (
                  <div
                    key={neg.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-[#1f293d] bg-[#0c111b] px-3.5 py-2.5 text-xs"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`rounded border px-1.5 py-0.5 text-[10px] font-bold uppercase ${getPositionBadgeClass(neg.playerPosition)}`}
                      >
                        {neg.playerPosition}
                      </span>
                      <span className="font-bold text-white">{neg.playerName}</span>
                      <span className="rounded border border-[#2c3a54] bg-[#141b29] px-1.5 py-0.5 text-[10px] font-semibold uppercase text-slate-300">
                        {neg.negotiationType.replace(/_/g, ' ')}
                      </span>
                      <span className="fm-tabular text-slate-400">
                        Demand: {formatWeeklyWageUsd(neg.currentDemand.wageWeeklyUsd)} ·{' '}
                        {neg.currentDemand.contractYears}y
                      </span>
                    </div>
                    <div className="flex items-center gap-2.5">
                      <span className="fm-tabular text-[11px] text-slate-400">
                        Round {neg.round}/5 · Patience {neg.patience}%
                      </span>
                      {neg.status === 'OPEN' || neg.status === 'COUNTERED' ? (
                        <button
                          type="button"
                          onClick={() =>
                            openContractModal({
                              playerId: neg.playerId,
                              negotiationType: neg.negotiationType,
                              linkedOfferId: neg.linkedOfferId,
                              negotiationId: neg.id,
                              negotiation: neg,
                            })
                          }
                          className="rounded bg-emerald-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-emerald-500"
                        >
                          Resume Talks
                        </button>
                      ) : (
                        <span className="rounded border border-[#2c3a54] bg-[#141b29] px-2 py-0.5 text-[10px] font-bold uppercase text-slate-300">
                          {neg.status}
                        </span>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </section>

          {/* Active Loans */}
          <section className="fm-panel rounded-lg overflow-hidden">
            <div className="flex items-center justify-between border-b border-[#243045] bg-[#0e131e] px-4 py-2.5">
              <h2 className="text-xs font-bold uppercase tracking-wider text-white">
                Active Loans ({activeLoans.length})
              </h2>
            </div>
            <div className="p-3 space-y-2">
              {activeLoans.length === 0 ? (
                <p className="py-3 text-center text-xs text-slate-500">
                  No active inbound or outbound loan agreements.
                </p>
              ) : (
                activeLoans.map(renderLoanRow)
              )}
            </div>
          </section>

          {/* Pending Transfers */}
          <section className="fm-panel rounded-lg overflow-hidden">
            <div className="flex items-center justify-between border-b border-[#243045] bg-[#0e131e] px-4 py-2.5">
              <h2 className="text-xs font-bold uppercase tracking-wider text-white">
                Pending Future Transfers ({pendingTransfers.length})
              </h2>
            </div>
            <div className="p-3 space-y-2">
              {pendingTransfers.length === 0 ? (
                <p className="py-3 text-center text-xs text-slate-500">
                  No pending pre-agreed or Bosman transfers scheduled.
                </p>
              ) : (
                pendingTransfers.map((pt) => (
                  <div
                    key={pt.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-[#1f293d] bg-[#0c111b] px-3.5 py-2.5 text-xs"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`rounded border px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                          pt.direction === 'IN'
                            ? 'border-emerald-500/45 bg-emerald-500/15 text-emerald-300'
                            : 'border-amber-500/45 bg-amber-500/15 text-amber-300'
                        }`}
                      >
                        {pt.direction === 'IN' ? 'ARRIVING' : 'DEPARTING'}
                      </span>
                      <span
                        className={`rounded border px-1.5 py-0.5 text-[10px] font-bold uppercase ${getPositionBadgeClass(pt.playerPosition)}`}
                      >
                        {pt.playerPosition}
                      </span>
                      <span className="font-bold text-white">{pt.playerName}</span>
                      <span className="inline-flex items-center gap-1 text-slate-400">
                        <span>{pt.fromClubName}</span>
                        <ArrowRight className="h-3 w-3" />
                        <span>{pt.toClubName}</span>
                      </span>
                    </div>
                    <div className="fm-tabular flex items-center gap-2.5 text-[11px]">
                      <span className="rounded border border-violet-500/40 bg-violet-500/15 px-1.5 py-0.5 text-[10px] font-bold uppercase text-violet-300">
                        {pt.transferType}
                      </span>
                      <span className="font-semibold text-emerald-300">
                        {pt.feeUsd > 0 ? formatUsd(pt.feeUsd) : 'Free'}
                      </span>
                      <span className="inline-flex items-center gap-1 text-slate-300">
                        <Clock className="h-3 w-3 text-slate-400" />
                        Effective {pt.effectiveDate}
                      </span>
                    </div>
                  </div>
                ))
              )}
            </div>
          </section>
        </div>
      ) : null}

      {/* TAB 4: SQUAD STATUS */}
      {activeSubTab === 'squad-status' ? (
        <section className="fm-panel rounded-lg overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#243045] bg-[#0e131e] px-4 py-3">
            <div>
              <h2 className="text-xs font-bold uppercase tracking-wider text-white">
                Squad Transfer &amp; Contract Status
              </h2>
              <p className="text-[11px] text-slate-400">
                Set listing status, asking price ($M), offer players to clubs, or renew expiring
                contracts.
              </p>
            </div>
            {expiringSquadCount > 0 ? (
              <span className="rounded border border-amber-500/45 bg-amber-500/15 px-2.5 py-1 text-[11px] font-bold text-amber-200">
                {expiringSquadCount} Expiring ≤ 6m
              </span>
            ) : null}
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#243045] bg-[#0c111b] text-[10px] font-bold uppercase tracking-wider text-slate-400">
                <tr>
                  <th className="px-3 py-2.5">Player</th>
                  <th className="px-3 py-2.5">Pos</th>
                  <th className="px-3 py-2.5 text-right">Value</th>
                  <th className="px-3 py-2.5 text-right">Wage</th>
                  <th className="px-3 py-2.5">Contract Expiry</th>
                  <th className="px-3 py-2.5">Transfer Status</th>
                  <th className="px-3 py-2.5">Asking ($M)</th>
                  <th className="px-3 py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1a2233]">
                {squadLoading && squadPlayers.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-4 py-8 text-center text-slate-400">
                      Loading squad contract roster...
                    </td>
                  </tr>
                ) : squadPlayers.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-4 py-8 text-center text-slate-500">
                      No squad players available.
                    </td>
                  </tr>
                ) : (
                  squadPlayers.map((player) => {
                    const isLoanIn = Boolean(
                      player.loanInfo && userClubId && player.loanInfo.parentClubId !== userClubId,
                    );
                    const daysLeft =
                      currentDate && player.contractExpiry && player.clubId !== FREE_AGENT_CLUB_ID
                        ? diffIsoDays(currentDate, player.contractExpiry)
                        : null;
                    const isExpiring =
                      !isLoanIn &&
                      daysLeft !== null &&
                      Number.isFinite(daysLeft) &&
                      daysLeft >= 0 &&
                      daysLeft <= 183;
                    const askingDefaultM = (player.marketValueUsd / 1_000_000).toFixed(1);
                    const askingVal = askingPricesUsd[player.id] ?? askingDefaultM;

                    return (
                      <tr
                        key={player.id}
                        className={`hover:bg-[#141c2b] ${isExpiring ? 'bg-amber-950/15' : ''}`}
                      >
                        <td className="px-3 py-2">
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => handleInspectPlayer(player.id)}
                              className="font-semibold text-white hover:text-emerald-300 text-left"
                            >
                              {player.name}
                            </button>
                            {isLoanIn ? (
                              <span className="rounded border border-sky-500/45 bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-bold uppercase text-sky-300">
                                LOAN IN
                              </span>
                            ) : null}
                          </div>
                          <div className="text-[10px] text-slate-500">Age {player.age}</div>
                        </td>
                        <td className="px-3 py-2">
                          <span
                            className={`rounded border px-1.5 py-0.5 text-[10px] font-bold uppercase ${getPositionBadgeClass(player.primaryPosition)}`}
                          >
                            {player.primaryPosition}
                          </span>
                        </td>
                        <td className="fm-tabular px-3 py-2 text-right font-semibold text-emerald-300">
                          {formatUsd(player.marketValueUsd)}
                        </td>
                        <td className="fm-tabular px-3 py-2 text-right text-slate-300">
                          {formatWeeklyWageUsd(player.wageWeeklyUsd)}
                        </td>
                        <td className="fm-tabular px-3 py-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-slate-300">{player.contractExpiry}</span>
                            {isExpiring ? (
                              <span className="rounded border border-amber-500/45 bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-bold text-amber-300">
                                Expiring ≤ 6m
                              </span>
                            ) : null}
                          </div>
                        </td>
                        <td className="px-3 py-2">
                          <select
                            aria-label={`Transfer status for ${player.name}`}
                            value={player.transferStatus ?? 'NONE'}
                            disabled={isLoanIn || transferActionLoading}
                            onChange={(e) =>
                              void handleUpdateSquadStatus(
                                player,
                                e.target.value as TransferStatus,
                              )
                            }
                            className="rounded border border-[#2b3952] bg-[#0b0f17] px-2 py-1 text-[11px] text-slate-100 focus:border-emerald-500 focus:outline-none disabled:opacity-45"
                          >
                            <option value="NONE">Default</option>
                            <option value="TRANSFER_LISTED">Transfer Listed</option>
                            <option value="LOAN_LISTED">Loan Listed</option>
                            <option value="NOT_FOR_SALE">Not For Sale</option>
                          </select>
                        </td>
                        <td className="px-3 py-2">
                          <input
                            type="number"
                            aria-label={`Asking price for ${player.name} in millions`}
                            min={0}
                            step={0.5}
                            disabled={isLoanIn}
                            value={askingVal}
                            onChange={(e) =>
                              setAskingPricesUsd((prev) => ({
                                ...prev,
                                [player.id]: e.target.value,
                              }))
                            }
                            className="fm-tabular w-20 rounded border border-[#2b3952] bg-[#0b0f17] px-2 py-1 text-[11px] text-slate-100 focus:border-emerald-500 focus:outline-none disabled:opacity-45"
                          />
                        </td>
                        <td className="px-3 py-2 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={isLoanIn || transferActionLoading}
                              onClick={() => void handleOfferToClubs(player)}
                              className="inline-flex items-center gap-1 rounded border border-amber-500/45 bg-amber-500/15 px-2 py-1 text-[11px] font-semibold text-amber-200 hover:bg-amber-500/25 disabled:opacity-40"
                            >
                              <Megaphone className="h-3 w-3" />
                              <span>Offer to Clubs</span>
                            </button>
                            <button
                              type="button"
                              disabled={isLoanIn}
                              onClick={() =>
                                openContractModal({
                                  playerId: player.id,
                                  player,
                                  negotiationType: 'RENEWAL',
                                })
                              }
                              className="inline-flex items-center gap-1 rounded bg-emerald-600 px-2 py-1 text-[11px] font-bold text-white hover:bg-emerald-500 disabled:opacity-40"
                            >
                              <FileSignature className="h-3 w-3" />
                              <span>Offer New Contract</span>
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      {/* TAB 5: TRANSFER HISTORY */}
      {activeSubTab === 'history' ? (
        <section className="fm-panel rounded-lg overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#243045] bg-[#0e131e] px-4 py-3">
            <h2 className="text-xs font-bold uppercase tracking-wider text-white">
              Transfer History ({filteredHistory.length})
            </h2>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setHistoryScope('ALL')}
                className={`rounded px-2.5 py-1 text-[11px] font-semibold ${
                  historyScope === 'ALL'
                    ? 'bg-emerald-600 text-white'
                    : 'bg-[#141b29] text-slate-300 hover:bg-[#1c2638]'
                }`}
              >
                World Transfers
              </button>
              <button
                type="button"
                onClick={() => setHistoryScope('CLUB')}
                className={`rounded px-2.5 py-1 text-[11px] font-semibold ${
                  historyScope === 'CLUB'
                    ? 'bg-emerald-600 text-white'
                    : 'bg-[#141b29] text-slate-300 hover:bg-[#1c2638]'
                }`}
              >
                My Club Only
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#243045] bg-[#0c111b] text-[10px] font-bold uppercase tracking-wider text-slate-400">
                <tr>
                  <th className="px-3 py-2.5">Season</th>
                  <th className="px-3 py-2.5">Date</th>
                  <th className="px-3 py-2.5">Player</th>
                  <th className="px-3 py-2.5">From Club</th>
                  <th className="px-3 py-2.5">To Club</th>
                  <th className="px-3 py-2.5">Type</th>
                  <th className="px-3 py-2.5 text-right">Fee (USD)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1a2233]">
                {filteredHistory.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                      No completed transfers recorded yet.
                    </td>
                  </tr>
                ) : (
                  filteredHistory.map((entry) => (
                    <tr key={entry.id} className="hover:bg-[#141c2b]">
                      <td className="fm-tabular px-3 py-2 text-slate-400">
                        {formatSeasonLabel(entry.seasonYear)}
                      </td>
                      <td className="fm-tabular px-3 py-2 text-slate-300">{entry.date}</td>
                      <td className="px-3 py-2 font-semibold text-white">{entry.playerName}</td>
                      <td className="px-3 py-2 text-slate-300">{entry.fromClubName}</td>
                      <td className="px-3 py-2 text-slate-200 font-medium">{entry.toClubName}</td>
                      <td className="px-3 py-2">
                        <span
                          className={`rounded border px-1.5 py-0.5 text-[10px] font-bold uppercase ${getHistoryTypeBadgeClass(entry.transferType)}`}
                        >
                          {entry.transferType.replace(/_/g, ' ')}
                        </span>
                      </td>
                      <td className="fm-tabular px-3 py-2 text-right font-bold text-emerald-300">
                        {entry.feeUsd > 0 ? formatUsd(entry.feeUsd) : 'Free'}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}
    </div>
  );
}

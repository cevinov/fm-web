import { useEffect, useMemo, useRef, useState } from 'react';
import type { InboxCategory, InboxMessage, TransferOfferStatus } from '@fm-web/engine';
import {
  Activity,
  AlertCircle,
  CalendarClock,
  Check,
  Clock,
  DollarSign,
  Handshake,
  Inbox as InboxIcon,
  MailOpen,
  Mic,
  ShieldAlert,
  TrendingUp,
  X,
} from 'lucide-react';
import {
  formatCompetitionLabel,
  getCompetitionBadgeClass,
} from '../components/match/matchTypes.js';
import { useGameStore } from '../store/gameStore.js';
import {
  formatFixtureCountdown,
  formatUsd,
  formatWeeklyWageUsd,
  getAttrTierClass,
} from '../utils/format.js';

const INBOX_CATEGORIES: Array<'ALL' | InboxCategory> = [
  'ALL',
  'BOARD',
  'MATCH',
  'INJURY',
  'LEAGUE',
  'TRANSFER',
  'TRAINING',
  'NEWS',
  'SYSTEM',
];

const CATEGORY_COLORS: Record<InboxCategory, string> = {
  BOARD: 'bg-amber-500/15 text-amber-300 border-amber-500/35',
  MATCH: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35',
  INJURY: 'bg-rose-500/15 text-rose-300 border-rose-500/35',
  LEAGUE: 'bg-sky-500/15 text-sky-300 border-sky-500/35',
  TRANSFER: 'bg-violet-500/15 text-violet-300 border-violet-500/35',
  TRAINING: 'bg-teal-500/15 text-teal-300 border-teal-500/35',
  NEWS: 'bg-slate-500/20 text-slate-300 border-slate-500/35',
  SYSTEM: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/35',
};

function FormPills({ form }: { form?: Array<'W' | 'D' | 'L'> }) {
  if (!form || form.length === 0) {
    return <span className="text-[11px] text-slate-500">No matches played</span>;
  }
  return (
    <div className="flex items-center gap-1">
      {form.map((res, idx) => (
        <span
          key={idx}
          className={`fm-tabular inline-flex h-5 w-5 items-center justify-center rounded text-[10px] font-bold ${
            res === 'W'
              ? 'bg-emerald-500/25 text-emerald-300 border border-emerald-500/40'
              : res === 'D'
                ? 'bg-slate-500/25 text-slate-300 border border-slate-500/40'
                : 'bg-rose-500/25 text-rose-300 border border-rose-500/40'
          }`}
        >
          {res}
        </span>
      ))}
    </div>
  );
}

/**
 * Primary Club Hub: shows live club overview cards (position, form, next fixture,
 * USD budgets, facilities/staff readiness) alongside the categorized Inbox reader.
 */
export function InboxPage() {
  const activeSaveId = useGameStore((s) => s.activeSaveId);
  const dashboard = useGameStore((s) => s.dashboard);
  const inboxMessages = useGameStore((s) => s.inboxMessages);
  const inboxLoading = useGameStore((s) => s.inboxLoading);
  const unreadInboxCount = useGameStore((s) => s.unreadInboxCount);
  const loadInbox = useGameStore((s) => s.loadInbox);
  const markInboxRead = useGameStore((s) => s.markInboxRead);
  const setActiveTab = useGameStore((s) => s.setActiveTab);
  const transfersHub = useGameStore((s) => s.transfersHub);
  const transfersHubLoading = useGameStore((s) => s.transfersHubLoading);
  const transferActionLoading = useGameStore((s) => s.transferActionLoading);
  const loadTransfersHub = useGameStore((s) => s.loadTransfersHub);
  const respondTransferOffer = useGameStore((s) => s.respondTransferOffer);
  const openTransferModal = useGameStore((s) => s.openTransferModal);
  const openContractModal = useGameStore((s) => s.openContractModal);
  const openPressModal = useGameStore((s) => s.openPressModal);

  const [categoryFilter, setCategoryFilter] = useState<'ALL' | InboxCategory>('ALL');
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [selectedMsgId, setSelectedMsgId] = useState<string | null>(null);
  const [offerActionStatus, setOfferActionStatus] = useState<Record<string, TransferOfferStatus>>({});
  const hubHydrateKeyRef = useRef<string | null>(null);

  useEffect(() => {
    setSelectedMsgId(null);
    setOfferActionStatus({});
    hubHydrateKeyRef.current = null;
  }, [activeSaveId]);

  useEffect(() => {
    if (!activeSaveId) return;
    void loadInbox({
      category: categoryFilter === 'ALL' ? undefined : categoryFilter,
      unreadOnly,
    });
  }, [activeSaveId, categoryFilter, unreadOnly, loadInbox]);

  const visibleMessages = useMemo(() => {
    return inboxMessages.filter((m) => {
      if (categoryFilter !== 'ALL' && m.category !== categoryFilter) return false;
      if (unreadOnly && m.read) return false;
      return true;
    });
  }, [inboxMessages, categoryFilter, unreadOnly]);

  const selectedMessage: InboxMessage | null = useMemo(() => {
    if (!selectedMsgId) return null;
    return inboxMessages.find((m) => m.id === selectedMsgId) ?? null;
  }, [inboxMessages, selectedMsgId]);

  useEffect(() => {
    if (transfersHub) {
      hubHydrateKeyRef.current = null;
      return;
    }
    if (!activeSaveId || !selectedMessage?.relatedOfferId || transfersHubLoading) return;
    const key = `${activeSaveId}:${selectedMessage.relatedOfferId}`;
    if (hubHydrateKeyRef.current === key) return;
    hubHydrateKeyRef.current = key;
    void loadTransfersHub({ silent: true });
  }, [
    activeSaveId,
    selectedMessage?.relatedOfferId,
    transfersHub,
    transfersHubLoading,
    loadTransfersHub,
  ]);

  const handleSelectMessage = (msg: InboxMessage) => {
    setSelectedMsgId(msg.id);
    if (!msg.read) {
      void markInboxRead(msg.id);
    }
  };

  const linkedHubOffer = useMemo(() => {
    const offerId = selectedMessage?.relatedOfferId;
    if (!offerId || !transfersHub) return null;
    return (
      transfersHub.incomingOffers.find((o) => o.id === offerId) ??
      transfersHub.outgoingOffers.find((o) => o.id === offerId) ??
      null
    );
  }, [selectedMessage, transfersHub]);

  const effectiveOfferStatus: TransferOfferStatus | null = selectedMessage?.relatedOfferId
    ? (linkedHubOffer?.status ?? offerActionStatus[selectedMessage.relatedOfferId] ?? null)
    : null;

  const isOfferActionable =
    selectedMessage?.category === 'TRANSFER' &&
    Boolean(selectedMessage.relatedOfferId) &&
    (effectiveOfferStatus === null ||
      effectiveOfferStatus === 'NEGOTIATING' ||
      effectiveOfferStatus === 'COUNTERED');

  const handleInlineOfferAction = async (
    offerId: string,
    action: 'ACCEPT' | 'REJECT' | 'DEFER',
  ) => {
    const res = await respondTransferOffer(offerId, { action });
    if (res?.offer) {
      setOfferActionStatus((prev) => ({
        ...prev,
        [offerId]: res.offer.status,
      }));
    }
  };

  const club = dashboard?.club;
  const standing = dashboard?.standingSummary;
  const nextFixture = dashboard?.nextFixture;
  const squad = dashboard?.squadSummary;

  const readinessMetrics = club
    ? [
        { label: 'Training', value: club.facilities.training },
        { label: 'Youth', value: club.facilities.youth },
        { label: 'Medical', value: club.facilities.medical },
        { label: 'Coaching', value: club.staffSummary.coaching },
        { label: 'Tactical', value: club.staffSummary.tacticalPrep },
        { label: 'Scouting', value: club.staffSummary.scouting },
      ]
    : [];

  return (
    <div className="space-y-5">
      {/* Club Overview Cards */}
      {dashboard && club ? (
        <section
          aria-label="Club Overview"
          className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3"
        >
          {/* League Position & Form */}
          <div className="fm-panel rounded-lg p-3.5 space-y-2">
            <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              <span>League & Form</span>
              <TrendingUp className="h-3.5 w-3.5 text-emerald-400" />
            </div>
            {standing ? (
              <>
                <div className="flex items-baseline justify-between gap-2">
                  <div className="fm-tabular text-xl font-bold text-white">
                    #{standing.position}
                    <span className="ml-1.5 text-xs font-normal text-slate-400">
                      / {standing.totalTeams}
                    </span>
                  </div>
                  <div className="fm-tabular text-xs font-semibold text-emerald-300">
                    {standing.points} pts ({standing.won}W-{standing.drawn}D-{standing.lost}L)
                  </div>
                </div>
                <div className="truncate text-xs text-slate-400">{standing.leagueName}</div>
                <FormPills form={standing.form} />
              </>
            ) : (
              <div className="text-xs text-slate-400">Standings unavailable</div>
            )}
          </div>

          {/* Next Fixture */}
          <div className="fm-panel rounded-lg p-3.5 space-y-2">
            <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              <span>Next Fixture</span>
              <CalendarClock className="h-3.5 w-3.5 text-sky-400" />
            </div>
            {nextFixture ? (
              <>
                {nextFixture.competitionName ? (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      data-testid="next-fixture-competition-badge"
                      data-competition-kind={nextFixture.competitionKind ?? 'LEAGUE'}
                      className={`inline-block max-w-full truncate rounded border px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide ${getCompetitionBadgeClass(nextFixture.competitionKind)}`}
                    >
                      {formatCompetitionLabel(nextFixture.competitionName, nextFixture.roundName)}
                    </span>
                  </div>
                ) : null}
                <div className="text-sm font-bold text-white truncate">
                  {nextFixture.homeClubId === club.id
                    ? `vs ${nextFixture.awayClubName} (H)`
                    : `@ ${nextFixture.homeClubName} (A)`}
                </div>
                <div className="fm-tabular flex items-center justify-between text-xs text-slate-300">
                  <span>{nextFixture.date}</span>
                  <span className="rounded bg-[#1b2434] px-2 py-0.5 text-[11px] font-semibold text-sky-300">
                    {formatFixtureCountdown(dashboard.currentDate, nextFixture.date)}
                  </span>
                </div>
                <div className="text-[11px] text-slate-400">
                  {nextFixture.roundName ?? `Round ${nextFixture.round}`}
                  {nextFixture.isDerby ? (
                    <span className="ml-2 rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-bold text-amber-300">
                      DERBY
                    </span>
                  ) : null}
                </div>
              </>
            ) : (
              <div className="text-xs text-slate-400">
                {dashboard.seasonComplete
                  ? 'All season fixtures complete. Continue to roll over to next season.'
                  : 'No scheduled fixture remaining.'}
              </div>
            )}
          </div>

          {/* USD Finances */}
          <div className="fm-panel rounded-lg p-3.5 space-y-2">
            <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              <span>Club Finances (USD)</span>
              <DollarSign className="h-3.5 w-3.5 text-emerald-400" />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <div className="text-[10px] uppercase text-slate-500">Transfer Budget</div>
                <div className="fm-tabular text-base font-bold text-emerald-300">
                  {formatUsd(club.transferBudgetUsd)}
                </div>
              </div>
              <div>
                <div className="text-[10px] uppercase text-slate-500">Wage Budget</div>
                <div className="fm-tabular text-sm font-bold text-slate-100">
                  {formatWeeklyWageUsd(club.wageBudgetWeeklyUsd)}
                </div>
              </div>
            </div>
            <div className="fm-tabular flex items-center justify-between border-t border-[#1e2738] pt-1.5 text-[11px] text-slate-400">
              <span>Club Balance</span>
              <span className="font-semibold text-slate-200">{formatUsd(club.balanceUsd)}</span>
            </div>
          </div>

          {/* Facilities, Staff & Squad Readiness */}
          <div className="fm-panel rounded-lg p-3.5 space-y-2">
            <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              <span>Facilities & Staff</span>
              <Activity className="h-3.5 w-3.5 text-amber-400" />
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {readinessMetrics.map((metric) => (
                <div
                  key={metric.label}
                  className="flex items-center justify-between rounded bg-[#0c1018] px-2 py-1 border border-[#1d2638]"
                >
                  <span className="text-[10px] text-slate-400 truncate">{metric.label}</span>
                  <span
                    className={`fm-tabular rounded px-1 text-[11px] font-bold ${getAttrTierClass(metric.value)}`}
                  >
                    {metric.value}
                  </span>
                </div>
              ))}
            </div>
            {squad ? (
              <div className="fm-tabular flex items-center justify-between text-[11px] text-slate-400 pt-0.5">
                <span>
                  Squad Ready: <strong className="text-emerald-300">{squad.available}</strong>/
                  {squad.total}
                </span>
                <span>
                  Inj {squad.injured} · Susp {squad.suspended}
                </span>
              </div>
            ) : null}
          </div>
        </section>
      ) : null}

      {/* Inbox Split Pane */}
      <section className="fm-panel rounded-lg overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#243045] bg-[#0e131e] px-4 py-3">
          <div className="flex items-center gap-2">
            <InboxIcon className="h-4 w-4 text-emerald-400" />
            <h2 className="text-sm font-bold uppercase tracking-wider text-white">Manager Inbox</h2>
            <span className="fm-tabular rounded-full bg-[#1a2436] px-2 py-0.5 text-[11px] font-semibold text-slate-300">
              {unreadInboxCount} unread
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {(dashboard?.pendingConferences ?? 0) > 0 ? (
              <button
                type="button"
                onClick={() => openPressModal()}
                className="inline-flex items-center gap-1.5 rounded-md border border-sky-500/45 bg-sky-500/15 px-2.5 py-1 text-[11px] font-bold text-sky-200 hover:bg-sky-500/25 transition-colors"
              >
                <Mic className="h-3.5 w-3.5" />
                <span>Press Conference ({dashboard?.pendingConferences})</span>
              </button>
            ) : null}
            <label className="flex items-center gap-1.5 text-xs text-slate-300 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={unreadOnly}
                onChange={(e) => setUnreadOnly(e.target.checked)}
                className="h-3.5 w-3.5 accent-emerald-500"
              />
              <span>Unread only</span>
            </label>
          </div>
        </div>

        {/* Category Filter Chips */}
        <div className="flex items-center gap-1.5 overflow-x-auto border-b border-[#1f293d] bg-[#0b0f17] px-4 py-2">
          {INBOX_CATEGORIES.map((cat) => {
            const active = categoryFilter === cat;
            return (
              <button
                key={cat}
                type="button"
                onClick={() => setCategoryFilter(cat)}
                className={`shrink-0 rounded px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wide transition-colors ${
                  active
                    ? 'bg-emerald-600 text-white'
                    : 'bg-[#141b29] text-slate-400 hover:bg-[#1b2436] hover:text-slate-200'
                }`}
              >
                {cat}
              </button>
            );
          })}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 min-h-[420px]">
          {/* Message List */}
          <div className="lg:col-span-5 border-b lg:border-b-0 lg:border-r border-[#243045] max-h-[520px] overflow-y-auto divide-y divide-[#1a2233]">
            {inboxLoading && visibleMessages.length === 0 ? (
              <div className="p-6 text-xs text-slate-400">Loading inbox messages...</div>
            ) : visibleMessages.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                No inbox items match the selected filter.
              </div>
            ) : (
              visibleMessages.map((msg) => {
                const isSelected = selectedMessage?.id === msg.id;
                return (
                  <button
                    key={msg.id}
                    type="button"
                    onClick={() => handleSelectMessage(msg)}
                    className={`w-full text-left px-4 py-3 transition-colors ${
                      isSelected
                        ? 'bg-[#182235]'
                        : 'bg-transparent hover:bg-[#131a27]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <div className="flex items-center gap-1.5 min-w-0">
                        {!msg.read ? (
                          <span
                            aria-label="Unread"
                            className="h-2 w-2 rounded-full bg-emerald-400 shrink-0"
                          />
                        ) : null}
                        <span
                          className={`rounded border px-1.5 py-0.5 text-[10px] font-bold uppercase ${CATEGORY_COLORS[msg.category]}`}
                        >
                          {msg.category}
                        </span>
                        {msg.mandatoryAction && !msg.read ? (
                          <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-bold uppercase text-amber-300 border border-amber-500/40">
                            Action Required
                          </span>
                        ) : null}
                      </div>
                      <span className="fm-tabular text-[11px] text-slate-500 shrink-0">
                        {msg.date}
                      </span>
                    </div>
                    <div
                      className={`truncate text-xs ${
                        msg.read ? 'font-medium text-slate-300' : 'font-bold text-white'
                      }`}
                    >
                      {msg.subject}
                    </div>
                    <div className="truncate text-[11px] text-slate-400 mt-0.5">{msg.sender}</div>
                  </button>
                );
              })
            )}
          </div>

          {/* Reading Pane */}
          <div className="lg:col-span-7 p-5 flex flex-col justify-between bg-[#0c111b]">
            {selectedMessage ? (
              <div className="space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#1f293d] pb-3">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span
                        className={`rounded border px-1.5 py-0.5 text-[10px] font-bold uppercase ${CATEGORY_COLORS[selectedMessage.category]}`}
                      >
                        {selectedMessage.category}
                      </span>
                      <span className="fm-tabular text-xs text-slate-400">
                        {selectedMessage.date}
                      </span>
                    </div>
                    <h3 className="text-base font-bold text-white">{selectedMessage.subject}</h3>
                    <div className="text-xs text-slate-400">
                      From: <span className="text-slate-200">{selectedMessage.sender}</span>
                    </div>
                  </div>
                </div>

                {selectedMessage.mandatoryAction ? (
                  <div className="flex items-center gap-2 rounded border border-amber-500/40 bg-amber-950/30 px-3 py-2 text-xs text-amber-200">
                    <AlertCircle className="h-4 w-4 text-amber-400 shrink-0" />
                    <span>
                      Mandatory board/match notice — reviewing this message clears the advance block.
                    </span>
                  </div>
                ) : null}

                <div className="whitespace-pre-line text-sm leading-relaxed text-slate-200">
                  {selectedMessage.body}
                </div>

                {selectedMessage.category === 'TRANSFER' && selectedMessage.relatedOfferId ? (
                  <div
                    data-testid="inbox-transfer-offer-actions"
                    className="rounded-md border border-violet-500/35 bg-[#121826] p-3 space-y-2.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-bold uppercase tracking-wider text-violet-300">
                        Transfer Offer Decision
                      </span>
                      {effectiveOfferStatus ? (
                        <span className="rounded border border-[#2c3a54] bg-[#0b0f17] px-2 py-0.5 text-[10px] font-bold uppercase text-slate-200">
                          {effectiveOfferStatus.replace(/_/g, ' ')}
                        </span>
                      ) : null}
                    </div>

                    {isOfferActionable ? (
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={transferActionLoading}
                          onClick={() =>
                            void handleInlineOfferAction(selectedMessage.relatedOfferId!, 'ACCEPT')
                          }
                          className="inline-flex items-center gap-1.5 rounded bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-500 disabled:opacity-50 transition-colors"
                        >
                          <Check className="h-3.5 w-3.5" />
                          <span>Accept</span>
                        </button>
                        <button
                          type="button"
                          disabled={transferActionLoading}
                          onClick={() =>
                            openTransferModal({
                              offerId: selectedMessage.relatedOfferId!,
                              offer: linkedHubOffer,
                              playerId: selectedMessage.relatedPlayerId,
                            })
                          }
                          className="inline-flex items-center gap-1.5 rounded border border-sky-500/45 bg-sky-500/15 px-3 py-1.5 text-xs font-bold text-sky-200 hover:bg-sky-500/25 disabled:opacity-50 transition-colors"
                        >
                          <Handshake className="h-3.5 w-3.5" />
                          <span>Negotiate</span>
                        </button>
                        <button
                          type="button"
                          disabled={transferActionLoading}
                          onClick={() =>
                            void handleInlineOfferAction(selectedMessage.relatedOfferId!, 'REJECT')
                          }
                          className="inline-flex items-center gap-1.5 rounded border border-rose-500/45 bg-rose-500/15 px-3 py-1.5 text-xs font-bold text-rose-200 hover:bg-rose-500/25 disabled:opacity-50 transition-colors"
                        >
                          <X className="h-3.5 w-3.5" />
                          <span>Reject</span>
                        </button>
                        <button
                          type="button"
                          disabled={transferActionLoading}
                          onClick={() =>
                            void handleInlineOfferAction(selectedMessage.relatedOfferId!, 'DEFER')
                          }
                          className="inline-flex items-center gap-1.5 rounded border border-[#2d3c56] bg-[#151c28] px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-[#1d2738] disabled:opacity-50 transition-colors"
                        >
                          <Clock className="h-3.5 w-3.5" />
                          <span>Defer</span>
                        </button>
                      </div>
                    ) : effectiveOfferStatus === 'CONTRACT_STAGE' &&
                      selectedMessage.relatedPlayerId ? (
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            openContractModal({
                              playerId: selectedMessage.relatedPlayerId!,
                              negotiationType: 'TRANSFER',
                              linkedOfferId: selectedMessage.relatedOfferId!,
                            })
                          }
                          className="inline-flex items-center gap-1.5 rounded bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-500 transition-colors"
                        >
                          <Handshake className="h-3.5 w-3.5" />
                          <span>Open Contract Talks</span>
                        </button>
                      </div>
                    ) : (
                      <div className="text-xs text-slate-400">
                        This transfer offer is closed ({effectiveOfferStatus?.replace(/_/g, ' ')}).
                      </div>
                    )}
                  </div>
                ) : null}

                <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-[#1c2537]">
                  {selectedMessage.category === 'TRANSFER' ? (
                    <button
                      type="button"
                      onClick={() => setActiveTab('transfers')}
                      className="rounded border border-violet-500/40 bg-violet-500/15 px-3 py-1.5 text-xs font-semibold text-violet-200 hover:bg-violet-500/25"
                    >
                      Open Transfer Hub
                    </button>
                  ) : null}
                  {selectedMessage.relatedPlayerId ? (
                    <button
                      type="button"
                      onClick={() => setActiveTab('squad')}
                      className="rounded border border-[#2d3c56] bg-[#151c28] px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-[#1d2738]"
                    >
                      Inspect Squad
                    </button>
                  ) : null}
                  {selectedMessage.category === 'LEAGUE' ? (
                    <button
                      type="button"
                      onClick={() => setActiveTab('competitions')}
                      className="rounded border border-[#2d3c56] bg-[#151c28] px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-[#1d2738]"
                    >
                      View League Table
                    </button>
                  ) : null}
                  {selectedMessage.relatedFixtureId ? (
                    <button
                      type="button"
                      onClick={() => setActiveTab('match')}
                      className="inline-flex items-center gap-1.5 rounded bg-emerald-600/90 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500"
                    >
                      <ShieldAlert className="h-3.5 w-3.5" />
                      <span>Matchday Hub</span>
                    </button>
                  ) : null}
                </div>
              </div>
            ) : (
              <div className="flex h-full flex-col items-center justify-center py-12 text-center text-slate-500">
                <MailOpen className="h-8 w-8 mb-2 opacity-50" />
                <div className="text-xs">Select a message from the inbox list to read it.</div>
              </div>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}

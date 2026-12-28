import { useEffect, useMemo, useRef, useState } from 'react';
import {
  FREE_AGENT_CLUB_ID,
  POSITION_CODES,
  ROLE_DEFINITIONS,
  computeRoleSuitability,
  diffIsoDays,
  isBosmanEligible,
  type AttributeRef,
  type Club,
  type Player,
  type PlayerConcern,
  type PlayerPromise,
  type PlayerRoleId,
  type PositionCode,
  type TransferStatus,
} from '@fm-web/engine';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  ArrowLeftRight,
  Award,
  Briefcase,
  Binoculars,
  CheckCircle2,
  FileSignature,
  Handshake,
  Megaphone,
  MessageSquare,
  ShieldAlert,
  Sparkles,
  Star,
  TrendingUp,
} from 'lucide-react';
import { apiClient, type ApiPlayerProfile } from '../api/client.js';
import { ClubBadge } from '../components/common/ClubBadge.js';
import { PlayerChatModal } from '../components/dynamics/PlayerChatModal.js';
import { useGameStore } from '../store/gameStore.js';
import { formatUsd, formatWeeklyWageUsd, getAttrTierClass } from '../utils/format.js';
import {
  GK_ATTR_META,
  MENTAL_ATTR_META,
  PHYSICAL_ATTR_META,
  TECHNICAL_ATTR_META,
  formatPlayingTime,
  getConditionBadgeClass,
  getDefaultRoleForPosition,
  getFatigueBadgeClass,
  getFormBadgeClass,
  getMoraleInfo,
  getPositionBadgeClass,
  getPositionFamiliarityStyle,
  getSharpnessBadgeClass,
} from '../utils/playerStyles.js';

export interface PlayerProfilePageProps {
  player: ApiPlayerProfile;
  club?: Club | null;
  activeConcerns?: PlayerConcern[];
  activePromises?: PlayerPromise[];
  onBack?: () => void;
}

type HighlightKind = 'key' | 'secondary' | 'none';

/** Normalized vertical pitch coordinates for all 14 FM positional codes (bottom = GK, top = ST). */
const POSITION_COORDS: Record<PositionCode, { xPct: number; yPct: number }> = {
  ST: { xPct: 50, yPct: 11 },
  AML: { xPct: 20, yPct: 27 },
  AMC: { xPct: 50, yPct: 29 },
  AMR: { xPct: 80, yPct: 27 },
  ML: { xPct: 17, yPct: 47 },
  MC: { xPct: 50, yPct: 48 },
  MR: { xPct: 83, yPct: 47 },
  WBL: { xPct: 17, yPct: 65 },
  DM: { xPct: 50, yPct: 64 },
  WBR: { xPct: 83, yPct: 65 },
  DL: { xPct: 18, yPct: 80 },
  DC: { xPct: 50, yPct: 81 },
  DR: { xPct: 82, yPct: 80 },
  GK: { xPct: 50, yPct: 93 },
};

function formatFoot(foot: Player['preferredFoot']): string {
  switch (foot) {
    case 'LEFT':
      return 'Left';
    case 'RIGHT':
      return 'Right';
    case 'BOTH':
      return 'Either';
  }
}

function makeHighlightLookup(refs: readonly AttributeRef[]): Set<string> {
  return new Set(refs.map((r) => `${r.category}:${r.key}`));
}

interface AttributeTableCardProps {
  title: string;
  subtitle: string;
  category: AttributeRef['category'];
  rows: ReadonlyArray<{ key: string; label: string; value: number | null; rangeLabel?: string }>;
  keySet: Set<string>;
  secondarySet: Set<string>;
  compactGrid?: boolean;
}

function AttributeTableCard({
  title,
  subtitle,
  category,
  rows,
  keySet,
  secondarySet,
  compactGrid = false,
}: AttributeTableCardProps) {
  return (
    <section className="fm-panel rounded-lg overflow-hidden">
      <div className="flex items-center justify-between border-b border-[#243045] bg-[#0d121c] px-3.5 py-2.5">
        <h3 className="text-xs font-bold uppercase tracking-wider text-white">{title}</h3>
        <span className="fm-tabular text-[11px] text-slate-400">{subtitle}</span>
      </div>
      <div
        className={
          compactGrid
            ? 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 divide-y sm:divide-y-0 gap-px bg-[#1b2333]'
            : 'divide-y divide-[#1a2233]'
        }
      >
        {rows.map((row) => {
          const refId = `${category}:${row.key}`;
          const highlight: HighlightKind = keySet.has(refId)
            ? 'key'
            : secondarySet.has(refId)
              ? 'secondary'
              : 'none';

          const rowBg =
            highlight === 'key'
              ? 'bg-emerald-500/12 border-l-2 border-l-emerald-400'
              : highlight === 'secondary'
                ? 'bg-sky-500/10 border-l-2 border-l-sky-400'
                : 'bg-[#111621]';

          return (
            <div
              key={refId}
              data-testid={`attribute-row-${category}-${row.key}`}
              data-role-highlight={highlight}
              className={`flex items-center justify-between gap-2 px-3 py-1.5 text-xs ${rowBg}`}
            >
              <div className="flex items-center gap-1.5 min-w-0">
                <span
                  className={`truncate ${
                    highlight === 'key'
                      ? 'font-semibold text-emerald-200'
                      : highlight === 'secondary'
                        ? 'font-medium text-sky-200'
                        : 'text-slate-300'
                  }`}
                >
                  {row.label}
                </span>
                {highlight === 'key' ? (
                  <span className="rounded bg-emerald-500/20 px-1 py-0.5 text-[9px] font-bold uppercase text-emerald-300">
                    Key
                  </span>
                ) : highlight === 'secondary' ? (
                  <span className="rounded bg-sky-500/20 px-1 py-0.5 text-[9px] font-bold uppercase text-sky-300">
                    Sec
                  </span>
                ) : null}
              </div>
              <span
                data-testid={`attr-${category}-${row.key}`}
                className={`fm-tabular inline-flex min-w-7 items-center justify-center rounded px-1.5 py-0.5 text-xs font-bold ${
                  row.value !== null ? getAttrTierClass(row.value) : 'bg-[#1a2233] text-slate-300 border border-[#2c3b55]'
                }`}
              >
                {row.value !== null ? row.value : (row.rangeLabel ?? '?')}
              </span>
            </div>
          );
        })}
      </div>
    </section>
  );
}

/**
 * Full Football Manager player dossier displaying all 46 visible 1-20 attributes,
 * role-key attribute highlighting, 14-position familiarity pitch diagram,
 * fitness/morale/injury readout, USD contract terms, and season performance stats.
 */
export function PlayerProfilePage({
  player,
  club,
  activeConcerns: propConcerns,
  activePromises: propPromises,
  onBack,
}: PlayerProfilePageProps) {
  const activeSaveId = useGameStore((s) => s.activeSaveId);
  const dashboard = useGameStore((s) => s.dashboard);
  const transfersHub = useGameStore((s) => s.transfersHub);
  const transfersHubLoading = useGameStore((s) => s.transfersHubLoading);
  const shortlistIds = useGameStore((s) => s.shortlistIds);
  const transferActionLoading = useGameStore((s) => s.transferActionLoading);
  const loadTransfersHub = useGameStore((s) => s.loadTransfersHub);
  const openTransferModal = useGameStore((s) => s.openTransferModal);
  const openContractModal = useGameStore((s) => s.openContractModal);
  const toggleShortlist = useGameStore((s) => s.toggleShortlist);
  const updatePlayerTransferStatus = useGameStore((s) => s.updatePlayerTransferStatus);

  const [selectedRole, setSelectedRole] = useState<PlayerRoleId | 'NONE'>(() =>
    getDefaultRoleForPosition(player.primaryPosition),
  );
  const [localTransferStatus, setLocalTransferStatus] = useState<TransferStatus>(
    player.transferStatus ?? 'NONE',
  );
  const [chatOpen, setChatOpen] = useState(false);
  const [scoutingBusy, setScoutingBusy] = useState(false);
  const [scoutStatusNotice, setScoutStatusNotice] = useState<{
    kind: 'ok' | 'warn';
    text: string;
  } | null>(null);
  const [loadedConcerns, setLoadedConcerns] = useState<PlayerConcern[]>(propConcerns ?? []);
  const [loadedPromises, setLoadedPromises] = useState<PlayerPromise[]>(propPromises ?? []);
  const hubHydrateKeyRef = useRef<string | null>(null);

  useEffect(() => {
    setLoadedConcerns(propConcerns ?? []);
  }, [propConcerns, player.id]);

  useEffect(() => {
    setLoadedPromises(propPromises ?? []);
  }, [propPromises, player.id]);

  useEffect(() => {
    setSelectedRole(getDefaultRoleForPosition(player.primaryPosition));
  }, [player.id, player.primaryPosition]);

  useEffect(() => {
    setLocalTransferStatus(player.transferStatus ?? 'NONE');
    setScoutStatusNotice(null);
  }, [player.id, player.transferStatus]);

  const userClubId = dashboard?.club.id ?? null;
  const currentDate = dashboard?.currentDate ?? null;
  const isFreeAgent = player.clubId === FREE_AGENT_CLUB_ID;
  const isLoanIn = Boolean(
    player.loanInfo &&
      userClubId &&
      player.clubId === userClubId &&
      player.loanInfo.parentClubId !== userClubId,
  );
  const isLoanOut = Boolean(
    player.loanInfo &&
      userClubId &&
      player.loanInfo.parentClubId === userClubId &&
      player.clubId !== userClubId,
  );
  const isOwnPermanentPlayer = Boolean(
    userClubId && player.clubId === userClubId && !player.loanInfo,
  );
  const isOwnClubPlayer = Boolean(userClubId && player.clubId === userClubId);
  const isOtherClubPlayer = Boolean(
    userClubId && !isFreeAgent && player.clubId !== userClubId && !isLoanOut,
  );
  const canBosmanApproach = Boolean(
    isOtherClubPlayer && currentDate && isBosmanEligible(player, currentDate),
  );
  const canShortlist = Boolean(userClubId && !isOwnPermanentPlayer && !isLoanOut);
  const isShortlisted = shortlistIds.includes(player.id);

  useEffect(() => {
    if (transfersHub) {
      hubHydrateKeyRef.current = null;
      return;
    }
    if (!activeSaveId || !canShortlist || transfersHubLoading) return;
    const key = `${activeSaveId}:${player.id}`;
    if (hubHydrateKeyRef.current === key) return;
    hubHydrateKeyRef.current = key;
    void loadTransfersHub({ silent: true });
  }, [activeSaveId, canShortlist, player.id, transfersHub, transfersHubLoading, loadTransfersHub]);

  const daysToExpiry =
    currentDate && player.contractExpiry && !isFreeAgent
      ? diffIsoDays(currentDate, player.contractExpiry)
      : null;
  const isExpiringSoon =
    daysToExpiry !== null && Number.isFinite(daysToExpiry) && daysToExpiry >= 0 && daysToExpiry <= 183;

  const handleTransferStatusChange = async (nextStatus: TransferStatus) => {
    setLocalTransferStatus(nextStatus);
    if (!activeSaveId) return;
    const res = await updatePlayerTransferStatus(player.id, { transferStatus: nextStatus });
    if (!res) {
      setLocalTransferStatus(player.transferStatus ?? 'NONE');
    }
  };

  const handleOfferToClubs = async () => {
    setLocalTransferStatus('TRANSFER_LISTED');
    if (!activeSaveId) return;
    const res = await updatePlayerTransferStatus(player.id, {
      transferStatus: 'TRANSFER_LISTED',
      offerToClubs: true,
    });
    if (!res) {
      setLocalTransferStatus(player.transferStatus ?? 'NONE');
    }
  };

  const roleDef = selectedRole === 'NONE' ? null : ROLE_DEFINITIONS[selectedRole];
  const isMasked = Boolean(player.scouting?.isMasked);
  const scoutingInfo = player.scouting;
  const setActiveTab = useGameStore((s) => s.setActiveTab);

  const roleSuitability = useMemo(() => {
    if (!roleDef || isMasked || !player.technical) return null;
    return computeRoleSuitability(player, roleDef.id);
  }, [player, roleDef, isMasked]);

  const handleAssignScout = async () => {
    if (!activeSaveId || scoutingBusy) return;
    setScoutingBusy(true);
    setScoutStatusNotice(null);
    try {
      const hub = await apiClient.getScoutingHub(activeSaveId);
      const existingActive = hub.assignments.find(
        (a) => a.status === 'ACTIVE' && a.targetType === 'PLAYER' && a.targetId === player.id,
      );
      if (existingActive) {
        setScoutStatusNotice({
          kind: 'ok',
          text: `${existingActive.scoutName} is already scouting ${player.shortName}.`,
        });
        return;
      }

      if (hub.scouts.length === 0) {
        setScoutStatusNotice({
          kind: 'warn',
          text: 'No scouts employed at your club — hire a Scout in the Staff menu first.',
        });
        return;
      }

      const busyScoutIds = new Set(
        hub.assignments.filter((a) => a.status === 'ACTIVE').map((a) => a.scoutStaffId),
      );
      const rankedScouts = [...hub.scouts].sort((a, b) => {
        const aIdle = busyScoutIds.has(a.id) ? 0 : 1;
        const bIdle = busyScoutIds.has(b.id) ? 0 : 1;
        if (bIdle !== aIdle) return bIdle - aIdle;
        const aScore = a.attributes.judgingPlayerAbility + a.attributes.judgingPlayerPotential;
        const bScore = b.attributes.judgingPlayerAbility + b.attributes.judgingPlayerPotential;
        return bScore - aScore;
      });
      const chosenScout = rankedScouts[0];

      await apiClient.createScoutingAssignment(activeSaveId, {
        scoutStaffId: chosenScout.id,
        targetType: 'PLAYER',
        targetId: player.id,
      });
      setScoutStatusNotice({
        kind: 'ok',
        text: `${chosenScout.name} assigned to scout ${player.shortName}.`,
      });
    } catch (err) {
      setScoutStatusNotice({
        kind: 'warn',
        text: err instanceof Error ? err.message : 'Unable to assign scout.',
      });
    } finally {
      setScoutingBusy(false);
    }
  };

  const keySet = useMemo(
    () => (roleDef ? makeHighlightLookup(roleDef.keyAttributes) : new Set<string>()),
    [roleDef],
  );
  const secondarySet = useMemo(
    () => (roleDef ? makeHighlightLookup(roleDef.secondaryAttributes) : new Set<string>()),
    [roleDef],
  );

  const isGk = player.primaryPosition === 'GK';
  const moraleInfo = getMoraleInfo(player.morale);

  const formatMaskedCell = (
    group: 'technical' | 'mental' | 'physical' | 'goalkeeping',
    key: string,
    rawVal: number | undefined,
  ): { value: number | null; rangeLabel?: string } => {
    if (isMasked && scoutingInfo) {
      const rng = (scoutingInfo[group] as unknown as Record<string, { min: number; max: number; exact: number | null }>)[key];
      if (rng) {
        return { value: rng.exact, rangeLabel: `${rng.min}-${rng.max}` };
      }
    }
    return { value: rawVal ?? 0 };
  };

  const technicalRows = TECHNICAL_ATTR_META.map((m) => ({
    key: m.key,
    label: m.label,
    ...formatMaskedCell('technical', m.key, player.technical?.[m.key]),
  }));
  const mentalRows = MENTAL_ATTR_META.map((m) => ({
    key: m.key,
    label: m.label,
    ...formatMaskedCell('mental', m.key, player.mental?.[m.key]),
  }));
  const physicalRows = PHYSICAL_ATTR_META.map((m) => ({
    key: m.key,
    label: m.label,
    ...formatMaskedCell('physical', m.key, player.physical?.[m.key]),
  }));
  const gkRows = GK_ATTR_META.map((m) => ({
    key: m.key,
    label: m.label,
    ...formatMaskedCell('goalkeeping', m.key, player.goalkeeping?.[m.key]),
  }));

  const competentPositions = useMemo(() => {
    return POSITION_CODES.filter((pos) => (player.positions[pos] ?? 0) >= 14).sort(
      (a, b) => (player.positions[b] ?? 0) - (player.positions[a] ?? 0),
    );
  }, [player.positions]);

  return (
    <div className="space-y-5">
      {/* Top Profile Header */}
      <section className="fm-panel rounded-lg p-4 lg:p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex flex-wrap items-start gap-3.5 min-w-0">
            {onBack ? (
              <button
                type="button"
                onClick={onBack}
                className="inline-flex items-center gap-1.5 rounded-md border border-[#2a3852] bg-[#141b29] px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-[#1b2436] hover:text-white transition-colors"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span>Back to Squad</span>
              </button>
            ) : null}

            <div className="flex items-center gap-3 min-w-0">
              <div className="fm-display fm-tabular flex h-12 w-12 shrink-0 items-center justify-center rounded-lg border border-[#32425e] bg-[#171e2c] text-xl font-bold text-white">
                #{player.shirtNumber}
              </div>

              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="text-lg sm:text-xl font-bold tracking-tight text-white truncate">
                    {player.name}
                  </h1>
                  <span
                    className={`rounded border px-2 py-0.5 text-[11px] font-bold uppercase ${getPositionBadgeClass(player.primaryPosition)}`}
                  >
                    {player.primaryPosition}
                  </span>
                  {club ? (
                    <span className="inline-flex items-center gap-1.5 rounded border border-[#26334a] bg-[#0e131e] px-2 py-0.5 text-[11px] text-slate-300">
                      <ClubBadge
                        name={club.name}
                        shortName={club.shortName}
                        primaryColor={club.primaryColor}
                        secondaryColor={club.secondaryColor}
                        size="sm"
                      />
                      <span>{club.name}</span>
                    </span>
                  ) : isFreeAgent ? (
                    <span className="rounded border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 text-[11px] font-bold uppercase text-emerald-300">
                      Free Agent
                    </span>
                  ) : null}
                  {isLoanIn ? (
                    <span className="rounded border border-sky-500/45 bg-sky-500/15 px-2 py-0.5 text-[10px] font-bold uppercase text-sky-300">
                      LOAN IN
                    </span>
                  ) : null}
                  {isLoanOut ? (
                    <span className="rounded border border-violet-500/45 bg-violet-500/15 px-2 py-0.5 text-[10px] font-bold uppercase text-violet-300">
                      LOAN OUT
                    </span>
                  ) : null}
                  {isExpiringSoon ? (
                    <span className="rounded border border-amber-500/45 bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-amber-300">
                      Expiring ≤ 6m
                    </span>
                  ) : null}
                </div>

                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-400">
                  <span>{player.nationality}</span>
                  <span>·</span>
                  <span className="fm-tabular">
                    Age {player.age} ({player.dateOfBirth})
                  </span>
                  <span>·</span>
                  <span>Preferred Foot: {formatFoot(player.preferredFoot)}</span>
                  {competentPositions.length > 0 ? (
                    <>
                      <span>·</span>
                      <span>
                        Natural/Accomplished:{' '}
                        <span className="text-slate-200 font-medium">
                          {competentPositions.join(', ')}
                        </span>
                      </span>
                    </>
                  ) : null}
                </div>
              </div>
            </div>
          </div>

          {/* Availability & Role Highlight Selector */}
          <div className="flex flex-wrap items-center gap-2.5">
            {scoutingInfo && !isOwnPermanentPlayer && !isLoanIn ? (
              <div className="flex items-center gap-2 rounded-md border border-[#2c3b55] bg-[#0c111b] px-2.5 py-1.5 text-xs">
                <Binoculars className="h-3.5 w-3.5 text-sky-400" />
                <span className="fm-tabular font-semibold text-slate-200">
                  Knowledge {scoutingInfo.knowledgePct}%
                </span>
                {isMasked ? (
                  <button
                    type="button"
                    disabled={scoutingBusy}
                    onClick={() => void handleAssignScout()}
                    className="rounded bg-sky-600/80 px-2 py-0.5 text-[10px] font-bold uppercase text-white hover:bg-sky-500 disabled:opacity-50"
                  >
                    {scoutingBusy ? 'Assigning...' : 'Assign Scout'}
                  </button>
                ) : null}
              </div>
            ) : null}
            {player.injuryDaysRemaining > 0 ? (
              <span className="inline-flex items-center gap-1.5 rounded-md border border-rose-500/50 bg-rose-950/60 px-3 py-1.5 text-xs font-semibold text-rose-200">
                <AlertTriangle className="h-3.5 w-3.5 text-rose-400" />
                <span>
                  Injured: {player.injuryType ?? 'Injury'} ({player.injuryDaysRemaining}d)
                </span>
              </span>
            ) : player.suspendedMatches > 0 ? (
              <span className="inline-flex items-center gap-1.5 rounded-md border border-amber-500/50 bg-amber-950/60 px-3 py-1.5 text-xs font-semibold text-amber-200">
                <ShieldAlert className="h-3.5 w-3.5 text-amber-400" />
                <span>
                  Suspended ({player.suspendedMatches} match
                  {player.suspendedMatches === 1 ? '' : 'es'})
                </span>
              </span>
            ) : player.knockSeverity > 0 ? (
              <span className="inline-flex items-center gap-1.5 rounded-md border border-amber-500/40 bg-amber-500/15 px-3 py-1.5 text-xs font-semibold text-amber-200">
                <AlertTriangle className="h-3.5 w-3.5 text-amber-400" />
                <span>{player.knockSeverity === 2 ? 'Heavy Knock' : 'Minor Knock'}</span>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded-md border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-xs font-semibold text-emerald-300">
                <CheckCircle2 className="h-3.5 w-3.5" />
                <span>Fit & Available</span>
              </span>
            )}
          </div>
        </div>

        {/* Direct Transfer, Contract & Shortlist Action Controls */}
        {userClubId ? (
          <div
            data-testid="player-profile-actions"
            className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-[#1f293d] pt-3"
          >
            <div className="flex flex-wrap items-center gap-2">
              {isOtherClubPlayer ? (
                <button
                  type="button"
                  onClick={() => openTransferModal(player)}
                  className="inline-flex items-center gap-1.5 rounded-md bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-500 transition-colors"
                >
                  <ArrowLeftRight className="h-3.5 w-3.5" />
                  <span>Make Transfer / Loan Offer</span>
                </button>
              ) : null}

              {!isOwnPermanentPlayer && !isLoanIn && isMasked ? (
                <button
                  type="button"
                  disabled={scoutingBusy || scoutStatusNotice?.kind === 'ok'}
                  onClick={() => void handleAssignScout()}
                  className="inline-flex items-center gap-1.5 rounded-md border border-sky-500/45 bg-sky-500/15 px-3 py-1.5 text-xs font-bold text-sky-200 hover:bg-sky-500/25 disabled:opacity-60 transition-colors"
                >
                  <Binoculars className="h-3.5 w-3.5" />
                  <span>
                    {scoutStatusNotice?.kind === 'ok'
                      ? 'Scout Assigned'
                      : scoutingBusy
                        ? 'Assigning...'
                        : 'Scout Player'}
                  </span>
                </button>
              ) : null}

              {isFreeAgent || canBosmanApproach ? (
                <button
                  type="button"
                  onClick={() =>
                    openContractModal({
                      playerId: player.id,
                      player,
                      negotiationType: isFreeAgent ? 'FREE_AGENT' : 'BOSMAN',
                    })
                  }
                  className="inline-flex items-center gap-1.5 rounded-md border border-sky-500/50 bg-sky-600/20 px-3 py-1.5 text-xs font-bold text-sky-200 hover:bg-sky-600/35 transition-colors"
                >
                  <FileSignature className="h-3.5 w-3.5" />
                  <span>Approach to Sign</span>
                </button>
              ) : null}

              {isOwnClubPlayer ? (
                <button
                  type="button"
                  onClick={() => setChatOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded-md border border-sky-500/45 bg-sky-500/15 px-3 py-1.5 text-xs font-bold text-sky-200 hover:bg-sky-500/25 transition-colors"
                >
                  <MessageSquare className="h-3.5 w-3.5" />
                  <span>1-on-1 Chat</span>
                </button>
              ) : null}

              {isOwnPermanentPlayer ? (
                <>
                  <button
                    type="button"
                    onClick={() =>
                      openContractModal({
                        playerId: player.id,
                        player,
                        negotiationType: 'RENEWAL',
                      })
                    }
                    className="inline-flex items-center gap-1.5 rounded-md bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-500 transition-colors"
                  >
                    <FileSignature className="h-3.5 w-3.5" />
                    <span>Offer New Contract</span>
                  </button>

                  <label className="inline-flex items-center gap-2 text-xs text-slate-300">
                    <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                      Status
                    </span>
                    <select
                      aria-label="Transfer status"
                      value={localTransferStatus}
                      disabled={transferActionLoading}
                      onChange={(e) =>
                        void handleTransferStatusChange(e.target.value as TransferStatus)
                      }
                      className="rounded-md border border-[#2b3952] bg-[#0b0f17] px-2.5 py-1.5 text-xs font-medium text-slate-100 focus:border-emerald-500 focus:outline-none disabled:opacity-50"
                    >
                      <option value="NONE">Available / Default</option>
                      <option value="TRANSFER_LISTED">Transfer Listed</option>
                      <option value="LOAN_LISTED">Loan Listed</option>
                      <option value="NOT_FOR_SALE">Not For Sale</option>
                    </select>
                  </label>

                  <button
                    type="button"
                    disabled={transferActionLoading}
                    onClick={() => void handleOfferToClubs()}
                    className="inline-flex items-center gap-1.5 rounded-md border border-amber-500/45 bg-amber-500/15 px-3 py-1.5 text-xs font-semibold text-amber-200 hover:bg-amber-500/25 disabled:opacity-50 transition-colors"
                  >
                    <Megaphone className="h-3.5 w-3.5" />
                    <span>Offer to Clubs</span>
                  </button>
                </>
              ) : null}
            </div>

            {canShortlist ? (
              <button
                type="button"
                aria-pressed={isShortlisted}
                onClick={() => void toggleShortlist(player.id)}
                className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-semibold transition-colors ${
                  isShortlisted
                    ? 'border-amber-400/55 bg-amber-500/20 text-amber-200 hover:bg-amber-500/30'
                    : 'border-[#2b3952] bg-[#141b29] text-slate-200 hover:bg-[#1b2436] hover:text-white'
                }`}
              >
                <Star
                  className={`h-3.5 w-3.5 ${isShortlisted ? 'fill-amber-400 text-amber-400' : 'text-slate-400'}`}
                />
                <span>{isShortlisted ? 'Shortlisted' : 'Shortlist'}</span>
              </button>
            ) : null}
          </div>
        ) : null}

        {scoutStatusNotice ? (
          <div
            role="status"
            className={`mt-3 flex items-center gap-2 rounded-md border px-3 py-2 text-xs ${
              scoutStatusNotice.kind === 'ok'
                ? 'border-sky-500/45 bg-sky-950/40 text-sky-200'
                : 'border-amber-500/45 bg-amber-950/40 text-amber-200'
            }`}
          >
            <Binoculars className="h-3.5 w-3.5 shrink-0" />
            <span>{scoutStatusNotice.text}</span>
          </div>
        ) : null}
      </section>

      {/* Status, Contract, Season Stats & Role Highlighting Controls */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {/* Condition, Fitness, Morale & Form */}
        <section className="fm-panel rounded-lg p-4 space-y-3">
          <div className="flex items-center justify-between text-xs font-bold uppercase tracking-wider text-slate-300">
            <span>Condition & Readiness</span>
            <Activity className="h-4 w-4 text-emerald-400" />
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            <div className="rounded border border-[#1f293c] bg-[#0c111b] p-2.5">
              <div className="text-[10px] uppercase text-slate-500">Condition</div>
              <span
                className={`fm-tabular mt-1 inline-block rounded border px-1.5 py-0.5 text-xs font-bold ${getConditionBadgeClass(player.condition)}`}
              >
                {Math.round(player.condition)}%
              </span>
            </div>
            <div className="rounded border border-[#1f293c] bg-[#0c111b] p-2.5">
              <div className="text-[10px] uppercase text-slate-500">Sharpness</div>
              <span
                className={`fm-tabular mt-1 inline-block rounded border px-1.5 py-0.5 text-xs font-bold ${getSharpnessBadgeClass(player.sharpness)}`}
              >
                {Math.round(player.sharpness)}%
              </span>
            </div>
            <div className="rounded border border-[#1f293c] bg-[#0c111b] p-2.5">
              <div className="text-[10px] uppercase text-slate-500">Fatigue</div>
              <span
                className={`fm-tabular mt-1 inline-block rounded border px-1.5 py-0.5 text-xs font-bold ${getFatigueBadgeClass(player.fatigue)}`}
              >
                {Math.round(player.fatigue)}%
              </span>
            </div>
            <div className="rounded border border-[#1f293c] bg-[#0c111b] p-2.5">
              <div className="text-[10px] uppercase text-slate-500">Morale</div>
              <span
                className={`mt-1 inline-block rounded border px-1.5 py-0.5 text-[11px] font-bold ${moraleInfo.className}`}
              >
                {moraleInfo.label} ({Math.round(player.morale)})
              </span>
            </div>
            <div className="rounded border border-[#1f293c] bg-[#0c111b] p-2.5">
              <div className="text-[10px] uppercase text-slate-500">Form</div>
              <span
                className={`fm-tabular mt-1 inline-block rounded border px-1.5 py-0.5 text-xs font-bold ${getFormBadgeClass(player.form)}`}
              >
                {player.form.toFixed(2)}
              </span>
            </div>
            {player.happiness !== undefined ? (
              <div className="rounded border border-[#1f293c] bg-[#0c111b] p-2.5">
                <div className="text-[10px] uppercase text-slate-500">Happiness</div>
                <div className="fm-tabular mt-1 text-xs font-bold text-slate-100">
                  {Math.round(player.happiness)}%
                </div>
              </div>
            ) : null}
          </div>

          {(loadedConcerns.some((c) => c.status !== 'RESOLVED') ||
            loadedPromises.some((p) => p.status === 'ACTIVE')) ? (
            <div
              data-testid="player-dynamics-pills"
              className="flex flex-wrap gap-1.5"
            >
              {loadedConcerns
                .filter((c) => c.status !== 'RESOLVED')
                .map((c) => (
                  <span
                    key={c.id}
                    className="inline-flex items-center gap-1 rounded border border-amber-500/45 bg-amber-950/40 px-2 py-0.5 text-[10px] font-semibold text-amber-200"
                  >
                    <AlertTriangle className="h-3 w-3 text-amber-400" />
                    <span>{c.summary}</span>
                  </span>
                ))}
              {loadedPromises
                .filter((p) => p.status === 'ACTIVE')
                .map((p) => (
                  <span
                    key={p.id}
                    className="inline-flex items-center gap-1 rounded border border-sky-500/45 bg-sky-950/40 px-2 py-0.5 text-[10px] font-semibold text-sky-200"
                  >
                    <Handshake className="h-3 w-3 text-sky-400" />
                    <span>
                      Promise: {p.description} (due {p.targetDate})
                    </span>
                  </span>
                ))}
            </div>
          ) : null}

          {player.concerns && player.concerns.length > 0 ? (
            <div className="rounded border border-amber-500/35 bg-amber-950/30 px-2.5 py-1.5 text-[11px] text-amber-200">
              Concerns: {player.concerns.join(' · ')}
            </div>
          ) : null}
        </section>

        {/* Contract & Valuation (USD) */}
        <section className="fm-panel rounded-lg p-4 space-y-3">
          <div className="flex items-center justify-between text-xs font-bold uppercase tracking-wider text-slate-300">
            <span>Contract & Value (USD)</span>
            <Briefcase className="h-4 w-4 text-sky-400" />
          </div>

          <div className="grid grid-cols-2 gap-2.5 text-xs">
            <div className="rounded border border-[#1f293c] bg-[#0c111b] p-2.5">
              <div className="text-[10px] uppercase text-slate-500">Market Value</div>
              <div className="fm-tabular mt-0.5 text-sm font-bold text-emerald-300">
                {formatUsd(player.marketValueUsd)}
              </div>
            </div>
            <div className="rounded border border-[#1f293c] bg-[#0c111b] p-2.5">
              <div className="text-[10px] uppercase text-slate-500">Weekly Wage</div>
              <div className="fm-tabular mt-0.5 text-sm font-bold text-slate-100">
                {formatWeeklyWageUsd(player.wageWeeklyUsd)}
              </div>
            </div>
            <div className="rounded border border-[#1f293c] bg-[#0c111b] p-2.5">
              <div className="text-[10px] uppercase text-slate-500">Contract Expiry</div>
              <div className="fm-tabular mt-0.5 font-semibold text-slate-200">
                {player.contractExpiry}
              </div>
            </div>
            <div className="rounded border border-[#1f293c] bg-[#0c111b] p-2.5">
              <div className="text-[10px] uppercase text-slate-500">Playing Time</div>
              <div className="mt-0.5 font-semibold text-slate-200 truncate">
                {formatPlayingTime(player.agreedPlayingTime)}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400 border-t border-[#1c2537] pt-2">
            <span>
              Release Clause:{' '}
              <strong className="fm-tabular text-slate-200">
                {player.releaseClauseUsd ? formatUsd(player.releaseClauseUsd) : 'None'}
              </strong>
            </span>
            {player.internationalCaps !== undefined ? (
              <span className="fm-tabular">
                Int&apos;l: {player.internationalCaps} caps / {player.internationalGoals ?? 0} goals
              </span>
            ) : null}
          </div>
        </section>

        {/* Season Stats */}
        <section className="fm-panel rounded-lg p-4 space-y-3 md:col-span-2 xl:col-span-1">
          <div className="flex items-center justify-between text-xs font-bold uppercase tracking-wider text-slate-300">
            <span>Season Statistics</span>
            <TrendingUp className="h-4 w-4 text-amber-400" />
          </div>

          <div className="grid grid-cols-3 sm:grid-cols-6 xl:grid-cols-3 gap-2">
            <div className="rounded border border-[#1f293c] bg-[#0c111b] p-2">
              <div className="text-[10px] uppercase text-slate-500">Apps</div>
              <div className="fm-tabular text-sm font-bold text-white">
                {player.seasonStats.appearances}
              </div>
            </div>
            <div className="rounded border border-[#1f293c] bg-[#0c111b] p-2">
              <div className="text-[10px] uppercase text-slate-500">Minutes</div>
              <div className="fm-tabular text-sm font-bold text-white">
                {player.seasonStats.minutes}
              </div>
            </div>
            <div className="rounded border border-[#1f293c] bg-[#0c111b] p-2">
              <div className="text-[10px] uppercase text-slate-500">Goals</div>
              <div className="fm-tabular text-sm font-bold text-emerald-300">
                {player.seasonStats.goals}
              </div>
            </div>
            <div className="rounded border border-[#1f293c] bg-[#0c111b] p-2">
              <div className="text-[10px] uppercase text-slate-500">Assists</div>
              <div className="fm-tabular text-sm font-bold text-sky-300">
                {player.seasonStats.assists}
              </div>
            </div>
            <div className="rounded border border-[#1f293c] bg-[#0c111b] p-2">
              <div className="text-[10px] uppercase text-slate-500">Avg Rtg</div>
              <div className="fm-tabular text-sm font-bold text-amber-300">
                {player.seasonStats.avgRating > 0 ? player.seasonStats.avgRating.toFixed(2) : '—'}
              </div>
            </div>
            <div className="rounded border border-[#1f293c] bg-[#0c111b] p-2">
              <div className="text-[10px] uppercase text-slate-500">Yel / Red</div>
              <div className="fm-tabular text-sm font-bold text-slate-200">
                {player.seasonStats.yellowCards} / {player.seasonStats.redCards}
              </div>
            </div>
          </div>

          {player.recentRatings && player.recentRatings.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5 border-t border-[#1c2537] pt-2">
              <span className="text-[11px] text-slate-400">Last 5:</span>
              {player.recentRatings.slice(-5).map((rtg, idx) => (
                <span
                  key={idx}
                  className={`fm-tabular rounded border px-1.5 py-0.5 text-[11px] font-bold ${getFormBadgeClass(rtg)}`}
                >
                  {rtg.toFixed(1)}
                </span>
              ))}
            </div>
          ) : (
            <div className="text-[11px] text-slate-500 border-t border-[#1c2537] pt-2">
              No recent match ratings recorded yet this season.
            </div>
          )}
        </section>
      </div>

      {/* Role Key Attribute Highlighter + 14-Position Diagram + 46 Attributes */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        {/* Left: 14-Position Familiarity Pitch + Role Selector */}
        <div className="xl:col-span-4 space-y-4">
          <section className="fm-panel rounded-lg p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-white">
                <Sparkles className="h-4 w-4 text-emerald-400" />
                <span>Role Attribute Focus</span>
              </div>
              {roleSuitability !== null ? (
                <span className="fm-tabular inline-flex items-center gap-1 rounded border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 text-xs font-bold text-emerald-300">
                  <Award className="h-3.5 w-3.5" />
                  <span>{roleSuitability.toFixed(1)} / 20</span>
                </span>
              ) : null}
            </div>

            <div>
              <label
                htmlFor="profile-highlight-role"
                className="block text-[11px] font-semibold uppercase tracking-wide text-slate-400 mb-1"
              >
                Highlight Role
              </label>
              <select
                id="profile-highlight-role"
                value={selectedRole}
                onChange={(e) => setSelectedRole(e.target.value as PlayerRoleId | 'NONE')}
                className="w-full rounded-md border border-[#2b3952] bg-[#0b0f17] px-3 py-2 text-xs font-medium text-slate-100 focus:border-emerald-500 focus:outline-none"
              >
                <option value="NONE">No Role Highlighting</option>
                {Object.values(ROLE_DEFINITIONS).map((def) => (
                  <option key={def.id} value={def.id}>
                    {def.name} ({def.shortName}) — {def.naturalPositions.join('/')}
                  </option>
                ))}
              </select>
            </div>

            {roleDef ? (
              <div className="space-y-2 rounded-md border border-[#1f293c] bg-[#0c111b] p-3 text-xs">
                <p className="text-slate-300 leading-relaxed">{roleDef.description}</p>
                <div className="flex flex-wrap items-center gap-3 pt-1 text-[11px]">
                  <span className="inline-flex items-center gap-1.5 text-emerald-300">
                    <span className="h-2.5 w-2.5 rounded-xs bg-emerald-400" />
                    Key Attributes
                  </span>
                  <span className="inline-flex items-center gap-1.5 text-sky-300">
                    <span className="h-2.5 w-2.5 rounded-xs bg-sky-400" />
                    Secondary Attributes
                  </span>
                </div>
              </div>
            ) : null}
          </section>

          {/* 14-Position Familiarity Pitch */}
          <section className="fm-panel rounded-lg p-4 space-y-3">
            <div className="flex items-center justify-between text-xs font-bold uppercase tracking-wider text-white">
              <span>Positional Familiarity (14)</span>
              <span className="text-[11px] font-normal text-slate-400">0–20 Proficiency</span>
            </div>

            <div
              data-testid="position-pitch-diagram"
              className="relative mx-auto w-full max-w-[320px] aspect-[3/4] rounded-lg border border-emerald-500/30 bg-gradient-to-b from-[#0b2a1d] via-[#0e3424] to-[#0b2a1d] overflow-hidden shadow-inner"
            >
              {/* Pitch markings */}
              <div className="pointer-events-none absolute inset-2 rounded border border-white/20">
                <div className="absolute left-0 right-0 top-1/2 border-t border-white/20" />
                <div className="absolute left-1/2 top-1/2 h-16 w-16 -translate-x-1/2 -translate-y-1/2 rounded-full border border-white/20" />
                <div className="absolute left-1/4 right-1/4 top-0 h-10 border-b border-x border-white/20" />
                <div className="absolute left-1/4 right-1/4 bottom-0 h-10 border-t border-x border-white/20" />
              </div>

              {POSITION_CODES.map((pos) => {
                const coords = POSITION_COORDS[pos];
                const score = player.positions[pos] ?? 1;
                const famStyle = getPositionFamiliarityStyle(score);
                const isPrimary = player.primaryPosition === pos;

                return (
                  <div
                    key={pos}
                    data-testid={`pos-badge-${pos}`}
                    title={`${pos}: ${score}/20 (${famStyle.label})`}
                    style={{ left: `${coords.xPct}%`, top: `${coords.yPct}%` }}
                    className={`absolute -translate-x-1/2 -translate-y-1/2 flex flex-col items-center justify-center rounded-md border px-1.5 py-0.5 text-[10px] font-bold shadow-sm min-w-[38px] ${famStyle.className} ${
                      isPrimary ? 'ring-2 ring-white ring-offset-1 ring-offset-[#0b2a1d]' : ''
                    }`}
                  >
                    <span className="leading-none">{pos}</span>
                    <span className="fm-tabular text-[9px] leading-tight opacity-90">{score}</span>
                  </div>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-[10px] text-slate-300">
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-full bg-emerald-500" />
                Natural (18–20)
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-full bg-lime-500" />
                Accomplished (14–17)
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-full bg-amber-500" />
                Competent (9–13)
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-full bg-slate-500" />
                Unfamiliar (&lt;9)
              </span>
            </div>
          </section>
        </div>

        {/* Right: All 46 Visible 1-20 Attributes */}
        <div className="xl:col-span-8 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-[11px] text-slate-400">
            <span>
              {isMasked
                ? `Scouted Attribute Ranges (Knowledge ${scoutingInfo?.knowledgePct ?? 0}%)`
                : 'All 46 Visible Attributes (1–20 Scale)'}
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <span className="fm-tabular rounded px-1.5 py-0.5 font-bold fm-attr-low">1–5</span>
              <span className="fm-tabular rounded px-1.5 py-0.5 font-bold fm-attr-mid">6–10</span>
              <span className="fm-tabular rounded px-1.5 py-0.5 font-bold fm-attr-good">11–15</span>
              <span className="fm-tabular rounded px-1.5 py-0.5 font-bold fm-attr-elite">16–20</span>
            </div>
          </div>

          {scoutingInfo && scoutingInfo.isFullyScouted && (scoutingInfo.pros.length > 0 || scoutingInfo.cons.length > 0) ? (
            <div className="fm-panel rounded-lg p-3 flex flex-wrap gap-2 text-[11px]">
              {scoutingInfo.pros.map((pro) => (
                <span key={pro} className="rounded border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 font-semibold text-emerald-300">
                  + {pro}
                </span>
              ))}
              {scoutingInfo.cons.map((con) => (
                <span key={con} className="rounded border border-rose-500/40 bg-rose-500/15 px-2 py-0.5 font-semibold text-rose-300">
                  − {con}
                </span>
              ))}
            </div>
          ) : null}

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-start">
            {isGk ? (
              <AttributeTableCard
                title="Goalkeeping"
                subtitle="10 attrs"
                category="gk"
                rows={gkRows}
                keySet={keySet}
                secondarySet={secondarySet}
              />
            ) : (
              <AttributeTableCard
                title="Technical"
                subtitle="14 attrs"
                category="technical"
                rows={technicalRows}
                keySet={keySet}
                secondarySet={secondarySet}
              />
            )}

            <AttributeTableCard
              title="Mental"
              subtitle="14 attrs"
              category="mental"
              rows={mentalRows}
              keySet={keySet}
              secondarySet={secondarySet}
            />

            <AttributeTableCard
              title="Physical"
              subtitle="8 attrs"
              category="physical"
              rows={physicalRows}
              keySet={keySet}
              secondarySet={secondarySet}
            />
          </div>

          {isGk ? (
            <AttributeTableCard
              title="Outfield Technical"
              subtitle="14 attrs"
              category="technical"
              rows={technicalRows}
              keySet={keySet}
              secondarySet={secondarySet}
              compactGrid
            />
          ) : (
            <AttributeTableCard
              title="Goalkeeping"
              subtitle="10 attrs"
              category="gk"
              rows={gkRows}
              keySet={keySet}
              secondarySet={secondarySet}
              compactGrid
            />
          )}
        </div>
      </div>
      {chatOpen ? (
        <PlayerChatModal
          playerId={player.id}
          playerName={player.name}
          onClose={() => setChatOpen(false)}
          onCompleted={(res) => {
            if (res.promiseCreated) {
              setLoadedPromises((prev) => [res.promiseCreated!, ...prev]);
            }
            if (res.concernUpdated) {
              setLoadedConcerns((prev) => {
                const exists = prev.some((c) => c.id === res.concernUpdated!.id);
                return exists
                  ? prev.map((c) => (c.id === res.concernUpdated!.id ? res.concernUpdated! : c))
                  : [res.concernUpdated!, ...prev];
              });
            }
          }}
        />
      ) : null}
    </div>
  );
}

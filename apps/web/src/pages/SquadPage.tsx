import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import {
  flexRender,
  getCoreRowModel,
  getSortedRowModel,
  useReactTable,
  type ColumnDef,
  type SortingState,
} from '@tanstack/react-table';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  FREE_AGENT_CLUB_ID,
  diffIsoDays,
  type Club,
  type Player,
  type Tactic,
} from '@fm-web/engine';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Search,
  ShieldAlert,
  Users,
} from 'lucide-react';
import { useGameStore } from '../store/gameStore.js';
import { formatUsd, formatWeeklyWageUsd, getAttrTierClass } from '../utils/format.js';
import {
  formatPlayingTime,
  getConditionBadgeClass,
  getFatigueBadgeClass,
  getFormBadgeClass,
  getMoraleInfo,
  getPositionBadgeClass,
  getPositionGroup,
  getSharpnessBadgeClass,
  type PositionGroup,
} from '../utils/playerStyles.js';

const PlayerProfilePage = lazy(() =>
  import('./PlayerProfilePage.js').then((m) => ({ default: m.PlayerProfilePage })),
);

export type SquadViewPreset = 'general' | 'fitness' | 'attributes' | 'stats';

export interface SquadPageProps {
  players?: Player[];
  tactic?: Tactic | null;
  club?: Club | null;
  currentDate?: string;
  onSelectPlayer?: (player: Player) => void;
}

const PRESET_VIEWS: ReadonlyArray<{ id: SquadViewPreset; label: string }> = [
  { id: 'general', label: 'General' },
  { id: 'fitness', label: 'Fitness & Morale' },
  { id: 'attributes', label: 'Key Attributes' },
  { id: 'stats', label: 'Season Stats' },
];

const POSITION_GROUP_FILTERS: ReadonlyArray<{ id: PositionGroup; label: string }> = [
  { id: 'ALL', label: 'All' },
  { id: 'GK', label: 'GK' },
  { id: 'DEF', label: 'DEF' },
  { id: 'MID', label: 'MID' },
  { id: 'ATT', label: 'ATT' },
];

interface PickedInfo {
  orderRank: number;
  label: string;
  badgeClass: string;
}

function getAvailabilityBadge(player: Player): { label: string; className: string } {
  if (player.injuryDaysRemaining > 0) {
    return {
      label: `INJ ${player.injuryDaysRemaining}d`,
      className: 'bg-rose-500/20 text-rose-300 border-rose-500/45',
    };
  }
  if (player.suspendedMatches > 0) {
    return {
      label: `SUSP ${player.suspendedMatches}m`,
      className: 'bg-amber-500/20 text-amber-300 border-amber-500/45',
    };
  }
  if (player.knockSeverity > 0) {
    return {
      label: player.knockSeverity === 2 ? 'KNOCK!' : 'KNOCK',
      className: 'bg-orange-500/20 text-orange-300 border-orange-500/45',
    };
  }
  return {
    label: 'Fit',
    className: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35',
  };
}

/**
 * High-density Football Manager squad management grid powered by @tanstack/react-table
 * and @tanstack/react-virtual, with preset column views, position/search filters,
 * sortable metrics, sticky player column on narrow screens, and profile drilldown.
 */
export function SquadPage({
  players: propPlayers,
  tactic: propTactic,
  club: propClub,
  currentDate: propCurrentDate,
  onSelectPlayer,
}: SquadPageProps = {}) {
  const isControlled = propPlayers !== undefined;

  const activeSaveId = useGameStore((s) => s.activeSaveId);
  const storePlayers = useGameStore((s) => s.squadPlayers);
  const storeClub = useGameStore((s) => s.squadClub);
  const storeTactic = useGameStore((s) => s.squadTactic);
  const dashboard = useGameStore((s) => s.dashboard);
  const squadLoading = useGameStore((s) => s.squadLoading);
  const loadSquad = useGameStore((s) => s.loadSquad);
  const storeSelectPlayer = useGameStore((s) => s.selectPlayer);

  const [viewPreset, setViewPreset] = useState<SquadViewPreset>('general');
  const [posFilter, setPosFilter] = useState<PositionGroup>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [availableOnly, setAvailableOnly] = useState(false);
  const [sorting, setSorting] = useState<SortingState>([]);
  const [localSelectedPlayer, setLocalSelectedPlayer] = useState<Player | null>(null);

  const scrollParentRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!isControlled && activeSaveId) {
      void loadSquad();
    }
  }, [isControlled, activeSaveId, loadSquad]);

  const players = propPlayers ?? storePlayers;
  const tactic = propTactic !== undefined ? propTactic : (storeTactic ?? dashboard?.tactic ?? null);
  const club = propClub !== undefined ? propClub : (storeClub ?? dashboard?.club ?? null);
  const effectiveCurrentDate = propCurrentDate ?? dashboard?.currentDate ?? null;

  const pickedMap = useMemo(() => {
    const map = new Map<string, PickedInfo>();
    if (!tactic) return map;
    tactic.slots.forEach((slot, idx) => {
      if (slot.playerId) {
        map.set(slot.playerId, {
          orderRank: idx,
          label: `XI · ${slot.position}`,
          badgeClass: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/45',
        });
      }
    });
    tactic.benchIds.forEach((id, idx) => {
      if (!map.has(id)) {
        map.set(id, {
          orderRank: 20 + idx,
          label: `S${idx + 1}`,
          badgeClass: 'bg-sky-500/20 text-sky-300 border-sky-500/45',
        });
      }
    });
    return map;
  }, [tactic]);

  const groupCounts = useMemo(() => {
    const counts: Record<PositionGroup, number> = {
      ALL: players.length,
      GK: 0,
      DEF: 0,
      MID: 0,
      ATT: 0,
    };
    for (const p of players) {
      counts[getPositionGroup(p.primaryPosition)]++;
    }
    return counts;
  }, [players]);

  const filteredPlayers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return players.filter((p) => {
      if (posFilter !== 'ALL' && getPositionGroup(p.primaryPosition) !== posFilter) {
        return false;
      }
      if (availableOnly && (p.injuryDaysRemaining > 0 || p.suspendedMatches > 0)) {
        return false;
      }
      if (q) {
        const matchesText =
          p.name.toLowerCase().includes(q) ||
          p.shortName.toLowerCase().includes(q) ||
          p.primaryPosition.toLowerCase().includes(q) ||
          p.nationality.toLowerCase().includes(q);
        if (!matchesText) return false;
      }
      return true;
    });
  }, [players, posFilter, availableOnly, searchQuery]);

  const handleOpenPlayer = (player: Player) => {
    if (onSelectPlayer) {
      onSelectPlayer(player);
      return;
    }
    if (!isControlled) {
      void storeSelectPlayer(player.id);
      return;
    }
    setLocalSelectedPlayer(player);
  };

  const columns = useMemo<Array<ColumnDef<Player>>>(() => {
    const pickedCol: ColumnDef<Player> = {
      id: 'picked',
      header: 'Pick',
      accessorFn: (row) => pickedMap.get(row.id)?.orderRank ?? 99,
      cell: ({ row }) => {
        const pick = pickedMap.get(row.original.id);
        return pick ? (
          <span
            className={`fm-tabular inline-block rounded border px-1.5 py-0.5 text-[10px] font-bold whitespace-nowrap ${pick.badgeClass}`}
          >
            {pick.label}
          </span>
        ) : (
          <span className="fm-tabular text-[10px] font-medium text-slate-500">RES</span>
        );
      },
    };

    const playerCol: ColumnDef<Player> = {
      id: 'name',
      header: 'Player',
      accessorFn: (row) => row.name,
      meta: { sticky: true },
      cell: ({ row }) => {
        const p = row.original;
        const isLoanIn = Boolean(
          p.loanInfo &&
            (!club || p.clubId === club.id) &&
            p.loanInfo.parentClubId !== (club?.id ?? p.clubId),
        );
        const isLoanOut = Boolean(
          p.loanInfo && club && p.loanInfo.parentClubId === club.id && p.clubId !== club.id,
        );
        const daysToExpiry =
          effectiveCurrentDate && p.contractExpiry && p.clubId !== FREE_AGENT_CLUB_ID
            ? diffIsoDays(effectiveCurrentDate, p.contractExpiry)
            : null;
        const isExpiringSoon =
          daysToExpiry !== null && Number.isFinite(daysToExpiry) && daysToExpiry >= 0 && daysToExpiry <= 183;

        return (
          <div className="flex items-center gap-2 min-w-[190px] max-w-[260px]">
            <span className="fm-tabular inline-flex h-6 w-6 shrink-0 items-center justify-center rounded border border-[#2c3a54] bg-[#161e2e] text-[11px] font-bold text-slate-200">
              {p.shirtNumber}
            </span>
            <div className="min-w-0 flex-1">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  handleOpenPlayer(p);
                }}
                className="block max-w-full truncate text-left text-xs font-bold text-white hover:text-emerald-300 transition-colors"
              >
                {p.name}
              </button>
              <div className="flex flex-wrap items-center gap-1 mt-0.5">
                <span className="truncate text-[10px] text-slate-400">{p.nationality}</span>
                {isLoanIn ? (
                  <span className="rounded border border-sky-500/45 bg-sky-500/15 px-1 py-px text-[9px] font-bold uppercase text-sky-300 whitespace-nowrap">
                    LOAN IN
                  </span>
                ) : null}
                {isLoanOut ? (
                  <span className="rounded border border-violet-500/45 bg-violet-500/15 px-1 py-px text-[9px] font-bold uppercase text-violet-300 whitespace-nowrap">
                    LOAN OUT
                  </span>
                ) : null}
                {isExpiringSoon ? (
                  <span className="rounded border border-amber-500/45 bg-amber-500/15 px-1 py-px text-[9px] font-bold text-amber-300 whitespace-nowrap">
                    Expiring ≤ 6m
                  </span>
                ) : null}
                {p.transferStatus === 'TRANSFER_LISTED' ? (
                  <span className="rounded border border-rose-500/40 bg-rose-500/15 px-1 py-px text-[9px] font-bold uppercase text-rose-300 whitespace-nowrap">
                    Listed
                  </span>
                ) : p.transferStatus === 'LOAN_LISTED' ? (
                  <span className="rounded border border-teal-500/40 bg-teal-500/15 px-1 py-px text-[9px] font-bold uppercase text-teal-300 whitespace-nowrap">
                    Loan List
                  </span>
                ) : null}
              </div>
            </div>
          </div>
        );
      },
    };

    const posCol: ColumnDef<Player> = {
      id: 'position',
      header: 'Pos',
      accessorFn: (row) => row.primaryPosition,
      cell: ({ row }) => (
        <span
          className={`inline-block rounded border px-1.5 py-0.5 text-[10px] font-bold ${getPositionBadgeClass(row.original.primaryPosition)}`}
        >
          {row.original.primaryPosition}
        </span>
      ),
    };

    const ageCol: ColumnDef<Player> = {
      id: 'age',
      header: 'Age',
      accessorFn: (row) => row.age,
      cell: ({ row }) => <span className="fm-tabular text-slate-200">{row.original.age}</span>,
    };

    const statusCol: ColumnDef<Player> = {
      id: 'status',
      header: 'Status',
      accessorFn: (row) =>
        row.injuryDaysRemaining > 0
          ? 2
          : row.suspendedMatches > 0
            ? 1
            : row.knockSeverity > 0
              ? 0.5
              : 0,
      cell: ({ row }) => {
        const badge = getAvailabilityBadge(row.original);
        return (
          <span
            className={`fm-tabular inline-block rounded border px-1.5 py-0.5 text-[10px] font-bold whitespace-nowrap ${badge.className}`}
          >
            {badge.label}
          </span>
        );
      },
    };

    const conditionCol: ColumnDef<Player> = {
      id: 'condition',
      header: 'Cond',
      accessorFn: (row) => row.condition,
      cell: ({ row }) => (
        <span
          className={`fm-tabular inline-block rounded border px-1.5 py-0.5 text-[11px] font-bold ${getConditionBadgeClass(row.original.condition)}`}
        >
          {Math.round(row.original.condition)}%
        </span>
      ),
    };

    const sharpnessCol: ColumnDef<Player> = {
      id: 'sharpness',
      header: 'Sharp',
      accessorFn: (row) => row.sharpness,
      cell: ({ row }) => (
        <span
          className={`fm-tabular inline-block rounded border px-1.5 py-0.5 text-[11px] font-bold ${getSharpnessBadgeClass(row.original.sharpness)}`}
        >
          {Math.round(row.original.sharpness)}%
        </span>
      ),
    };

    const moraleCol: ColumnDef<Player> = {
      id: 'morale',
      header: 'Morale',
      accessorFn: (row) => row.morale,
      cell: ({ row }) => {
        const info = getMoraleInfo(row.original.morale);
        return (
          <span
            className={`inline-block rounded border px-1.5 py-0.5 text-[10px] font-semibold whitespace-nowrap ${info.className}`}
          >
            {info.label}
          </span>
        );
      },
    };

    const formCol: ColumnDef<Player> = {
      id: 'form',
      header: 'Form',
      accessorFn: (row) => row.form,
      cell: ({ row }) => (
        <span
          className={`fm-tabular inline-block rounded border px-1.5 py-0.5 text-[11px] font-bold ${getFormBadgeClass(row.original.form)}`}
        >
          {row.original.form.toFixed(2)}
        </span>
      ),
    };

    const wageCol: ColumnDef<Player> = {
      id: 'wage',
      header: 'Wage',
      accessorFn: (row) => row.wageWeeklyUsd,
      cell: ({ row }) => (
        <span className="fm-tabular text-slate-200 whitespace-nowrap">
          {formatWeeklyWageUsd(row.original.wageWeeklyUsd)}
        </span>
      ),
    };

    const valueCol: ColumnDef<Player> = {
      id: 'value',
      header: 'Value',
      accessorFn: (row) => row.marketValueUsd,
      cell: ({ row }) => (
        <span className="fm-tabular font-semibold text-emerald-300 whitespace-nowrap">
          {formatUsd(row.original.marketValueUsd)}
        </span>
      ),
    };

    if (viewPreset === 'fitness') {
      return [
        pickedCol,
        playerCol,
        posCol,
        ageCol,
        statusCol,
        conditionCol,
        sharpnessCol,
        {
          id: 'fatigue',
          header: 'Fatigue',
          accessorFn: (row) => row.fatigue,
          cell: ({ row }) => (
            <span
              className={`fm-tabular inline-block rounded border px-1.5 py-0.5 text-[11px] font-bold ${getFatigueBadgeClass(row.original.fatigue)}`}
            >
              {Math.round(row.original.fatigue)}%
            </span>
          ),
        },
        moraleCol,
        formCol,
        {
          id: 'playingTime',
          header: 'Playing Time',
          accessorFn: (row) => row.agreedPlayingTime,
          cell: ({ row }) => (
            <span className="text-[11px] text-slate-300 whitespace-nowrap">
              {formatPlayingTime(row.original.agreedPlayingTime)}
            </span>
          ),
        },
      ];
    }

    if (viewPreset === 'attributes') {
      const attrCol = (
        id: string,
        header: string,
        getter: (p: Player) => number,
      ): ColumnDef<Player> => ({
        id,
        header,
        accessorFn: getter,
        cell: ({ row }) => {
          const val = getter(row.original);
          return (
            <span
              className={`fm-tabular inline-flex min-w-6 items-center justify-center rounded px-1 py-0.5 text-[11px] font-bold ${getAttrTierClass(val)}`}
            >
              {val}
            </span>
          );
        },
      });

      return [
        pickedCol,
        playerCol,
        posCol,
        attrCol('pas', 'Pas', (p) => p.technical.passing),
        attrCol('fin', 'Fin', (p) => p.technical.finishing),
        attrCol('dri', 'Dri', (p) => p.technical.dribbling),
        attrCol('tac', 'Tac', (p) => p.technical.tackling),
        attrCol('mar', 'Mar', (p) => p.technical.marking),
        attrCol('vis', 'Vis', (p) => p.mental.vision),
        attrCol('dec', 'Dec', (p) => p.mental.decisions),
        attrCol('otb', 'OtB', (p) => p.mental.offTheBall),
        attrCol('wor', 'Wor', (p) => p.mental.workRate),
        attrCol('sta', 'Sta', (p) => p.physical.stamina),
        attrCol('pac', 'Pac', (p) => p.physical.pace),
        attrCol('str', 'Str', (p) => p.physical.strength),
        attrCol('ref', 'Ref', (p) => p.goalkeeping.reflexes),
      ];
    }

    if (viewPreset === 'stats') {
      return [
        pickedCol,
        playerCol,
        posCol,
        {
          id: 'apps',
          header: 'Apps',
          accessorFn: (row) => row.seasonStats.appearances,
          cell: ({ row }) => (
            <span className="fm-tabular text-slate-200">{row.original.seasonStats.appearances}</span>
          ),
        },
        {
          id: 'mins',
          header: 'Mins',
          accessorFn: (row) => row.seasonStats.minutes,
          cell: ({ row }) => (
            <span className="fm-tabular text-slate-300">{row.original.seasonStats.minutes}</span>
          ),
        },
        {
          id: 'goals',
          header: 'Gls',
          accessorFn: (row) => row.seasonStats.goals,
          cell: ({ row }) => (
            <span className="fm-tabular font-semibold text-emerald-300">
              {row.original.seasonStats.goals}
            </span>
          ),
        },
        {
          id: 'assists',
          header: 'Ast',
          accessorFn: (row) => row.seasonStats.assists,
          cell: ({ row }) => (
            <span className="fm-tabular font-semibold text-sky-300">
              {row.original.seasonStats.assists}
            </span>
          ),
        },
        {
          id: 'avgRating',
          header: 'Avg Rtg',
          accessorFn: (row) => row.seasonStats.avgRating,
          cell: ({ row }) => (
            <span className="fm-tabular font-semibold text-amber-300">
              {row.original.seasonStats.avgRating > 0
                ? row.original.seasonStats.avgRating.toFixed(2)
                : '—'}
            </span>
          ),
        },
        {
          id: 'yellowCards',
          header: 'Yel',
          accessorFn: (row) => row.seasonStats.yellowCards,
          cell: ({ row }) => (
            <span className="fm-tabular text-amber-300">
              {row.original.seasonStats.yellowCards}
            </span>
          ),
        },
        {
          id: 'redCards',
          header: 'Red',
          accessorFn: (row) => row.seasonStats.redCards,
          cell: ({ row }) => (
            <span className="fm-tabular text-rose-300">{row.original.seasonStats.redCards}</span>
          ),
        },
        {
          id: 'contract',
          header: 'Contract',
          accessorFn: (row) => row.contractExpiry,
          cell: ({ row }) => {
            const p = row.original;
            const daysLeft =
              effectiveCurrentDate && p.contractExpiry && p.clubId !== FREE_AGENT_CLUB_ID
                ? diffIsoDays(effectiveCurrentDate, p.contractExpiry)
                : null;
            const expiring =
              daysLeft !== null && Number.isFinite(daysLeft) && daysLeft >= 0 && daysLeft <= 183;
            return (
              <span
                className={`fm-tabular whitespace-nowrap ${
                  expiring ? 'font-semibold text-amber-300' : 'text-slate-300'
                }`}
              >
                {p.contractExpiry || '—'}
              </span>
            );
          },
        },
        valueCol,
      ];
    }

    return [
      pickedCol,
      playerCol,
      posCol,
      ageCol,
      statusCol,
      conditionCol,
      sharpnessCol,
      moraleCol,
      formCol,
      wageCol,
      valueCol,
    ];
  }, [pickedMap, viewPreset, club, effectiveCurrentDate]);

  const table = useReactTable({
    data: filteredPlayers,
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  });

  const rows = table.getRowModel().rows;

  const rowVirtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollParentRef.current,
    estimateSize: () => 46,
    overscan: 8,
  });

  const virtualItems = rowVirtualizer.getVirtualItems();
  const useFallback = virtualItems.length === 0 && rows.length > 0;
  const paddingTop = !useFallback && virtualItems.length > 0 ? virtualItems[0].start : 0;
  const paddingBottom =
    !useFallback && virtualItems.length > 0
      ? rowVirtualizer.getTotalSize() - virtualItems[virtualItems.length - 1].end
      : 0;

  if (localSelectedPlayer) {
    return (
      <Suspense
        fallback={
          <div className="fm-panel rounded-lg p-8 text-center text-xs text-slate-400">
            Loading player dossier...
          </div>
        }
      >
        <PlayerProfilePage
          player={localSelectedPlayer}
          club={club}
          onBack={() => setLocalSelectedPlayer(null)}
        />
      </Suspense>
    );
  }

  const injuredCount = players.filter((p) => p.injuryDaysRemaining > 0).length;
  const suspendedCount = players.filter((p) => p.suspendedMatches > 0).length;
  const availableCount = players.filter(
    (p) => p.injuryDaysRemaining <= 0 && p.suspendedMatches <= 0,
  ).length;

  const renderTableRow = (row: (typeof rows)[number]) => {
    const p = row.original;
    const isInjured = p.injuryDaysRemaining > 0;
    const isSuspended = p.suspendedMatches > 0;
    return (
      <tr
        key={row.id}
        data-testid={`squad-row-${p.id}`}
        data-age={p.age}
        onClick={() => handleOpenPlayer(p)}
        className={`group cursor-pointer border-b border-[#1b2333] transition-colors hover:bg-[#172133] ${
          isInjured ? 'bg-rose-950/15' : isSuspended ? 'bg-amber-950/15' : 'bg-[#111621]'
        }`}
      >
        {row.getVisibleCells().map((cell) => {
          const isSticky = Boolean((cell.column.columnDef.meta as { sticky?: boolean } | undefined)?.sticky);
          return (
            <td
              key={cell.id}
              className={`px-3 py-2 text-xs align-middle ${
                isSticky
                  ? 'sticky left-0 z-10 bg-[#111621] group-hover:bg-[#172133] shadow-[2px_0_6px_rgba(0,0,0,0.35)] transition-colors'
                  : ''
              }`}
            >
              {flexRender(cell.column.columnDef.cell, cell.getContext())}
            </td>
          );
        })}
      </tr>
    );
  };

  return (
    <div className="space-y-4">
      {/* Header & Controls */}
      <section className="fm-panel rounded-lg p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <Users className="h-4 w-4 text-emerald-400" />
            <h1 className="text-sm font-bold uppercase tracking-wider text-white">
              First Team Squad {club ? `— ${club.name}` : ''}
            </h1>
            <span className="fm-tabular rounded bg-[#182235] px-2 py-0.5 text-[11px] font-semibold text-slate-300">
              {filteredPlayers.length} / {players.length} players
            </span>
          </div>

          <div className="fm-tabular flex flex-wrap items-center gap-2 text-[11px]">
            <span className="rounded border border-emerald-500/35 bg-emerald-500/10 px-2 py-0.5 text-emerald-300">
              {availableCount} Fit
            </span>
            {injuredCount > 0 ? (
              <span className="inline-flex items-center gap-1 rounded border border-rose-500/40 bg-rose-500/15 px-2 py-0.5 text-rose-300">
                <AlertTriangle className="h-3 w-3" />
                {injuredCount} Injured
              </span>
            ) : null}
            {suspendedCount > 0 ? (
              <span className="inline-flex items-center gap-1 rounded border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-amber-300">
                <ShieldAlert className="h-3 w-3" />
                {suspendedCount} Suspended
              </span>
            ) : null}
          </div>
        </div>

        {/* Preset Views + Position Group Tabs + Search */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#1e2739] pt-3">
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Squad View">
            {PRESET_VIEWS.map((view) => {
              const active = viewPreset === view.id;
              return (
                <button
                  key={view.id}
                  type="button"
                  onClick={() => setViewPreset(view.id)}
                  className={`rounded px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                    active
                      ? 'bg-emerald-600 text-white'
                      : 'border border-[#243045] bg-[#0c111b] text-slate-300 hover:bg-[#161f30] hover:text-white'
                  }`}
                >
                  {view.label}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 rounded-md border border-[#243045] bg-[#0b0f17] p-0.5">
              {POSITION_GROUP_FILTERS.map((group) => {
                const active = posFilter === group.id;
                return (
                  <button
                    key={group.id}
                    type="button"
                    onClick={() => setPosFilter(group.id)}
                    className={`rounded px-2.5 py-1 text-[11px] font-bold transition-colors ${
                      active
                        ? 'bg-[#1f2c42] text-white'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {group.label}
                  </button>
                );
              })}
            </div>

            <label className="flex items-center gap-1.5 text-xs text-slate-300 cursor-pointer select-none px-1">
              <input
                type="checkbox"
                checked={availableOnly}
                onChange={(e) => setAvailableOnly(e.target.checked)}
                className="h-3.5 w-3.5 accent-emerald-500"
              />
              <span>Available only</span>
            </label>

            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
              <input
                type="search"
                aria-label="Search squad"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search player, pos, nation..."
                className="w-48 sm:w-56 rounded-md border border-[#26334a] bg-[#0b0f17] py-1.5 pl-8 pr-2.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
              />
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
          <span>
            Breakdown: GK {groupCounts.GK} · DEF {groupCounts.DEF} · MID {groupCounts.MID} · ATT{' '}
            {groupCounts.ATT}
          </span>
          <span>Click any player row to open full 46-attribute profile</span>
        </div>
      </section>

      {/* Virtualized Squad Table */}
      <section className="fm-panel rounded-lg overflow-hidden">
        {squadLoading && players.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-400">Loading squad roster...</div>
        ) : rows.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-400">
            No players match the current position or search filters.
          </div>
        ) : (
          <div
            ref={scrollParentRef}
            className="max-h-[68vh] min-h-[320px] overflow-auto"
          >
            <table className="w-full text-left border-collapse">
              <thead className="sticky top-0 z-20 border-b border-[#243045] bg-[#0d121c] text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                {table.getHeaderGroups().map((headerGroup) => (
                  <tr key={headerGroup.id}>
                    {headerGroup.headers.map((header) => {
                      const isSticky = Boolean(
                        (header.column.columnDef.meta as { sticky?: boolean } | undefined)?.sticky,
                      );
                      const sorted = header.column.getIsSorted();
                      const headerLabel = String(header.column.columnDef.header ?? header.id);
                      return (
                        <th
                          key={header.id}
                          aria-sort={
                            sorted === 'asc'
                              ? 'ascending'
                              : sorted === 'desc'
                                ? 'descending'
                                : 'none'
                          }
                          className={`px-3 py-2.5 whitespace-nowrap ${
                            isSticky ? 'sticky left-0 z-30 bg-[#0d121c]' : ''
                          }`}
                        >
                          {header.isPlaceholder ? null : (
                            <button
                              type="button"
                              aria-label={`Sort by ${headerLabel}`}
                              onClick={header.column.getToggleSortingHandler()}
                              className="inline-flex items-center gap-1 hover:text-white transition-colors"
                            >
                              <span>
                                {flexRender(header.column.columnDef.header, header.getContext())}
                              </span>
                              {sorted === 'asc' ? (
                                <ArrowUp className="h-3 w-3 text-emerald-400" />
                              ) : sorted === 'desc' ? (
                                <ArrowDown className="h-3 w-3 text-emerald-400" />
                              ) : (
                                <ArrowUpDown className="h-3 w-3 opacity-35" />
                              )}
                            </button>
                          )}
                        </th>
                      );
                    })}
                  </tr>
                ))}
              </thead>
              <tbody>
                {paddingTop > 0 ? (
                  <tr>
                    <td colSpan={columns.length} style={{ height: `${paddingTop}px`, padding: 0 }} />
                  </tr>
                ) : null}

                {useFallback
                  ? rows.map((row) => renderTableRow(row))
                  : virtualItems.map((virtualRow) => renderTableRow(rows[virtualRow.index]))}

                {paddingBottom > 0 ? (
                  <tr>
                    <td
                      colSpan={columns.length}
                      style={{ height: `${paddingBottom}px`, padding: 0 }}
                    />
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

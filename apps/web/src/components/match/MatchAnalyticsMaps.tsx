import { useMemo, useState } from 'react';
import {
  buildMatchAnalytics,
  type HeatGridCell,
  type MatchAnalyticsSummary,
  type MatchReport,
  type MatchShotOutcome,
  type MatchShotPoint,
} from '@fm-web/engine';
import { Crosshair, Flame } from 'lucide-react';

export interface MatchAnalyticsMapsProps {
  report: MatchReport;
  homeClubName: string;
  awayClubName: string;
  homeColor: string;
  awayColor: string;
  precomputedAnalytics?: MatchAnalyticsSummary;
}

type SideFilter = 'all' | 'home' | 'away';

const PITCH_W = 105;
const PITCH_H = 68;
const HEAT_COLS = 6;
const HEAT_ROWS = 4;

const COL_LABELS = [
  'Left Box',
  'Left Third',
  'Left Mid',
  'Right Mid',
  'Right Third',
  'Right Box',
] as const;

const ROW_LABELS = ['Top Flank', 'Upper Center', 'Lower Center', 'Bottom Flank'] as const;

function formatOutcomeLabel(outcome: MatchShotOutcome): string {
  switch (outcome) {
    case 'GOAL':
      return 'GOAL';
    case 'SAVED':
      return 'SAVED';
    case 'WOODWORK':
      return 'WOODWORK';
    case 'OFF_TARGET':
      return 'OFF TARGET';
    case 'PENALTY_MISSED':
      return 'PEN MISSED';
  }
}

function getShotRadius(xg: number): number {
  const scaled = 1.45 + Math.sqrt(Math.max(0.01, xg)) * 2.85;
  return Math.max(1.5, Math.min(4.2, Math.round(scaled * 100) / 100));
}

function PitchMarkingsSvg() {
  return (
    <g
      fill="none"
      stroke="rgba(226, 232, 240, 0.3)"
      strokeWidth={0.45}
      className="pointer-events-none"
    >
      {/* Outer touchline & goal lines */}
      <rect x={0.4} y={0.4} width={PITCH_W - 0.8} height={PITCH_H - 0.8} rx={0.4} />
      {/* Halfway line & center circle */}
      <line x1={PITCH_W / 2} y1={0.4} x2={PITCH_W / 2} y2={PITCH_H - 0.4} />
      <circle cx={PITCH_W / 2} cy={PITCH_H / 2} r={9.15} />
      <circle cx={PITCH_W / 2} cy={PITCH_H / 2} r={0.55} fill="rgba(226, 232, 240, 0.45)" />

      {/* Left penalty box, 6-yard box, spot, goal */}
      <rect x={0.4} y={13.84} width={16.5} height={40.32} />
      <rect x={0.4} y={24.84} width={5.5} height={18.32} />
      <circle cx={11} cy={34} r={0.45} fill="rgba(226, 232, 240, 0.45)" />
      <path d="M 16.9 26.7 A 9.15 9.15 0 0 1 16.9 41.3" />
      <rect
        x={0}
        y={30.34}
        width={0.9}
        height={7.32}
        fill="rgba(255,255,255,0.22)"
        stroke="rgba(255,255,255,0.65)"
        strokeWidth={0.4}
      />

      {/* Right penalty box, 6-yard box, spot, goal */}
      <rect x={PITCH_W - 16.9} y={13.84} width={16.5} height={40.32} />
      <rect x={PITCH_W - 5.9} y={24.84} width={5.5} height={18.32} />
      <circle cx={PITCH_W - 11} cy={34} r={0.45} fill="rgba(226, 232, 240, 0.45)" />
      <path d={`M ${PITCH_W - 16.9} 26.7 A 9.15 9.15 0 0 0 ${PITCH_W - 16.9} 41.3`} />
      <rect
        x={PITCH_W - 0.9}
        y={30.34}
        width={0.9}
        height={7.32}
        fill="rgba(255,255,255,0.22)"
        stroke="rgba(255,255,255,0.65)"
        strokeWidth={0.4}
      />
    </g>
  );
}

/**
 * Interactive post-match tactical visualizations:
 * 1) 105×68 SVG Shot & xG Map with club filters, outcome styling, and click/hover shot inspector
 * 2) 6×4 SVG Territorial Heat Map with side toggle and cell pressure readout
 */
export function MatchAnalyticsMaps({
  report,
  homeClubName,
  awayClubName,
  homeColor,
  awayColor,
  precomputedAnalytics,
}: MatchAnalyticsMapsProps) {
  const analytics = useMemo<MatchAnalyticsSummary>(
    () => precomputedAnalytics ?? buildMatchAnalytics(report),
    [precomputedAnalytics, report],
  );

  const [shotFilter, setShotFilter] = useState<SideFilter>('all');
  const [heatFilter, setHeatFilter] = useState<SideFilter>('all');
  const [selectedShotId, setSelectedShotId] = useState<string | null>(null);
  const [hoveredCell, setHoveredCell] = useState<HeatGridCell | null>(null);

  const resolvedHomeColor = homeColor || '#10b981';
  const resolvedAwayColor =
    !awayColor || awayColor.trim().toLowerCase() === resolvedHomeColor.trim().toLowerCase()
      ? '#38bdf8'
      : awayColor;

  const filteredShots = useMemo(() => {
    if (shotFilter === 'all') return analytics.shots;
    return analytics.shots.filter((s) => s.side === shotFilter);
  }, [analytics.shots, shotFilter]);

  const activeShot: MatchShotPoint | null = useMemo(() => {
    if (!selectedShotId) return null;
    return filteredShots.find((s) => s.id === selectedShotId) ?? null;
  }, [filteredShots, selectedShotId]);

  const cellWidth = PITCH_W / HEAT_COLS;
  const cellHeight = PITCH_H / HEAT_ROWS;

  return (
    <section
      className="fm-panel rounded-lg p-4 space-y-4"
      data-testid="match-analytics-maps"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1f293d] pb-2.5">
        <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-white">
          <Crosshair className="h-4 w-4 text-emerald-400" />
          <span>Post-Match Tactical Analytics</span>
        </div>
        <div className="flex items-center gap-3 text-[11px] text-slate-300">
          <span className="inline-flex items-center gap-1.5">
            <span
              className="h-2.5 w-2.5 rounded-full border border-white/30"
              style={{ backgroundColor: resolvedHomeColor }}
            />
            <span>{homeClubName} →</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span
              className="h-2.5 w-2.5 rounded-full border border-white/30"
              style={{ backgroundColor: resolvedAwayColor }}
            />
            <span>← {awayClubName}</span>
          </span>
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        {/* 1. Shot & xG Map */}
        <div className="rounded-lg border border-[#1f293d] bg-[#0b1019] p-3.5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-200">
              <Crosshair className="h-3.5 w-3.5 text-emerald-400" />
              <span>Shot &amp; xG Map</span>
              <span className="fm-tabular text-[11px] font-semibold text-slate-400">
                ({filteredShots.length})
              </span>
            </div>

            <div
              className="inline-flex rounded border border-[#27354d] bg-[#090c12] p-0.5 text-[11px]"
              role="group"
              aria-label="Shot map club filter"
            >
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'home', label: homeClubName },
                  { id: 'away', label: awayClubName },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  data-testid={`shot-filter-${opt.id}`}
                  aria-pressed={shotFilter === opt.id}
                  onClick={() => setShotFilter(opt.id)}
                  className={`max-w-[110px] truncate rounded px-2 py-0.5 font-semibold transition-colors ${
                    shotFilter === opt.id
                      ? 'bg-emerald-600 text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="relative overflow-hidden rounded-md border border-[#1e2d25] bg-[#0b1c14]">
            <svg
              viewBox={`0 0 ${PITCH_W} ${PITCH_H}`}
              role="img"
              aria-label="Shot and expected goals map"
              data-testid="shot-map-svg"
              className="block w-full h-auto select-none"
            >
              {/* Subtle alternating pitch turf stripes */}
              {Array.from({ length: 10 }, (_, idx) => (
                <rect
                  key={idx}
                  x={idx * (PITCH_W / 10)}
                  y={0}
                  width={PITCH_W / 10}
                  height={PITCH_H}
                  fill={idx % 2 === 0 ? '#0c2017' : '#0a1b13'}
                />
              ))}

              <PitchMarkingsSvg />

              {/* Shot markers */}
              {filteredShots.map((shot) => {
                const r = getShotRadius(shot.xg);
                const clubFill = shot.side === 'home' ? resolvedHomeColor : resolvedAwayColor;
                const isSelected = activeShot?.id === shot.id;
                const isGoal = shot.outcome === 'GOAL';
                const isSaved = shot.outcome === 'SAVED';
                const isWoodwork = shot.outcome === 'WOODWORK';
                const isPenMiss = shot.outcome === 'PENALTY_MISSED';

                return (
                  <g
                    key={shot.id}
                    role="button"
                    tabIndex={0}
                    data-testid={`shot-point-${shot.id}`}
                    data-side={shot.side}
                    data-outcome={shot.outcome}
                    aria-label={`Min ${shot.minute}' ${formatOutcomeLabel(shot.outcome)} xG ${shot.xg.toFixed(2)}`}
                    onClick={() => setSelectedShotId(shot.id)}
                    onMouseEnter={() => setSelectedShotId(shot.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setSelectedShotId(shot.id);
                      }
                    }}
                    className="cursor-pointer outline-none"
                  >
                    {isSelected ? (
                      <circle
                        cx={shot.x}
                        cy={shot.y}
                        r={r + 1.4}
                        fill="none"
                        stroke="#ffffff"
                        strokeWidth={0.55}
                        strokeDasharray="1.2 0.8"
                      />
                    ) : null}

                    {isGoal ? (
                      <>
                        <circle
                          cx={shot.x}
                          cy={shot.y}
                          r={r + 0.85}
                          fill="none"
                          stroke="#10b981"
                          strokeWidth={0.75}
                        />
                        <circle
                          cx={shot.x}
                          cy={shot.y}
                          r={r}
                          fill="#facc15"
                          stroke="#064e3b"
                          strokeWidth={0.45}
                        />
                        <circle cx={shot.x} cy={shot.y} r={Math.max(0.55, r * 0.34)} fill="#ffffff" />
                      </>
                    ) : isSaved ? (
                      <circle
                        cx={shot.x}
                        cy={shot.y}
                        r={r}
                        fill={clubFill}
                        fillOpacity={0.9}
                        stroke="#ffffff"
                        strokeWidth={0.45}
                      />
                    ) : isWoodwork ? (
                      <circle
                        cx={shot.x}
                        cy={shot.y}
                        r={r}
                        fill="#f59e0b"
                        fillOpacity={0.85}
                        stroke="#fef3c7"
                        strokeWidth={0.55}
                      />
                    ) : (
                      <circle
                        cx={shot.x}
                        cy={shot.y}
                        r={r}
                        fill="rgba(13, 17, 23, 0.55)"
                        stroke={isPenMiss ? '#fb7185' : clubFill}
                        strokeWidth={0.75}
                      />
                    )}
                  </g>
                );
              })}
            </svg>
          </div>

          {/* Interactive Shot Detail Strip */}
          <div
            data-testid="shot-detail-strip"
            className="rounded border border-[#223047] bg-[#0f1624] px-3 py-2 text-xs min-h-[38px] flex items-center"
          >
            {activeShot ? (
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-slate-200">
                <span className="fm-tabular font-bold text-white">Min {activeShot.minute}&apos;</span>
                <span className="text-slate-500">•</span>
                <span className="fm-tabular font-semibold text-emerald-300">
                  xG {activeShot.xg.toFixed(2)}
                </span>
                <span className="text-slate-500">•</span>
                <span
                  className={`rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                    activeShot.outcome === 'GOAL'
                      ? 'bg-amber-400/20 text-amber-200 border border-amber-400/40'
                      : activeShot.outcome === 'SAVED'
                        ? 'bg-sky-500/20 text-sky-200 border border-sky-400/40'
                        : activeShot.outcome === 'WOODWORK'
                          ? 'bg-orange-500/20 text-orange-200 border border-orange-400/40'
                          : 'bg-slate-600/30 text-slate-300 border border-slate-500/40'
                  }`}
                >
                  {formatOutcomeLabel(activeShot.outcome)}
                </span>
                <span className="text-slate-500">•</span>
                <span className="text-slate-300">{activeShot.text}</span>
              </div>
            ) : (
              <span className="text-slate-400">
                Click or hover a shot marker to inspect minute, xG, outcome, and commentary.
              </span>
            )}
          </div>

          {/* Legend */}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-slate-400">
            <span className="inline-flex items-center gap-1">
              <span className="h-2.5 w-2.5 rounded-full bg-yellow-400 ring-2 ring-emerald-500" />
              Goal
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2.5 w-2.5 rounded-full bg-sky-400 border border-white" />
              Saved
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2.5 w-2.5 rounded-full bg-amber-500 border border-amber-100" />
              Woodwork
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2.5 w-2.5 rounded-full border-2 border-slate-300 bg-transparent" />
              Off Target / Missed
            </span>
            <span className="ml-auto text-slate-500">Circle size = xG</span>
          </div>

          {/* Compact Shot Quality Summary */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1 border-t border-[#1c2638] text-[11px]">
            {(
              [
                {
                  name: homeClubName,
                  color: resolvedHomeColor,
                  avgXg: analytics.summary.homeAvgXgPerShot,
                  conv: analytics.summary.homeBigChanceConversionPct,
                  zones: analytics.summary.homeShotsByZone,
                },
                {
                  name: awayClubName,
                  color: resolvedAwayColor,
                  avgXg: analytics.summary.awayAvgXgPerShot,
                  conv: analytics.summary.awayBigChanceConversionPct,
                  zones: analytics.summary.awayShotsByZone,
                },
              ] as const
            ).map((team) => (
              <div
                key={team.name}
                className="rounded border border-[#1d273a] bg-[#0e1522] p-2.5 space-y-1.5"
              >
                <div className="flex items-center gap-1.5 font-bold text-slate-100 truncate">
                  <span
                    className="h-2 w-2 rounded-full shrink-0"
                    style={{ backgroundColor: team.color }}
                  />
                  <span className="truncate">{team.name}</span>
                </div>
                <div className="fm-tabular flex items-center justify-between text-slate-300">
                  <span>Avg xG/Shot</span>
                  <strong className="text-white">{team.avgXg.toFixed(2)}</strong>
                </div>
                <div className="fm-tabular flex items-center justify-between text-slate-300">
                  <span>Big Chance Conv.</span>
                  <strong className="text-emerald-300">{Math.round(team.conv)}%</strong>
                </div>
                <div className="fm-tabular flex items-center justify-between text-[10px] text-slate-400 border-t border-[#1b2436] pt-1">
                  <span>6-Yd: {team.zones.sixYard}</span>
                  <span>Box: {team.zones.penaltyBox}</span>
                  <span>Out: {team.zones.outsideBox}</span>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* 2. Territorial Heat Map (6x4 Grid) */}
        <div className="rounded-lg border border-[#1f293d] bg-[#0b1019] p-3.5 space-y-3 flex flex-col">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-200">
              <Flame className="h-3.5 w-3.5 text-amber-400" />
              <span>Territorial Heat Map</span>
              <span className="text-[11px] font-semibold text-slate-400">(6×4 Zones)</span>
            </div>

            <div
              className="inline-flex rounded border border-[#27354d] bg-[#090c12] p-0.5 text-[11px]"
              role="group"
              aria-label="Heat map club filter"
            >
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'home', label: homeClubName },
                  { id: 'away', label: awayClubName },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  data-testid={`heat-filter-${opt.id}`}
                  aria-pressed={heatFilter === opt.id}
                  onClick={() => setHeatFilter(opt.id)}
                  className={`max-w-[110px] truncate rounded px-2 py-0.5 font-semibold transition-colors ${
                    heatFilter === opt.id
                      ? 'bg-emerald-600 text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="relative overflow-hidden rounded-md border border-[#1e2d25] bg-[#0a1711]">
            <svg
              viewBox={`0 0 ${PITCH_W} ${PITCH_H}`}
              role="img"
              aria-label="Territorial heat map"
              data-testid="heat-map-svg"
              className="block w-full h-auto select-none"
            >
              <rect x={0} y={0} width={PITCH_W} height={PITCH_H} fill="#0a1912" />

              {/* 6x4 Heat Grid Cells */}
              {analytics.heatGrid.map((cell) => {
                const intensity =
                  heatFilter === 'home'
                    ? cell.homeIntensity
                    : heatFilter === 'away'
                      ? cell.awayIntensity
                      : cell.totalIntensity;
                const fillColor =
                  heatFilter === 'home'
                    ? resolvedHomeColor
                    : heatFilter === 'away'
                      ? resolvedAwayColor
                      : '#10b981';
                const opacity = Number((0.08 + intensity * 0.68).toFixed(2));
                const x = cell.col * cellWidth;
                const y = cell.row * cellHeight;
                const pct = Math.round(intensity * 100);
                const isHovered =
                  hoveredCell?.col === cell.col && hoveredCell?.row === cell.row;

                return (
                  <g
                    key={`${cell.col}-${cell.row}`}
                    data-testid={`heat-cell-${cell.col}-${cell.row}`}
                    data-intensity={pct}
                    onMouseEnter={() => setHoveredCell(cell)}
                    onMouseLeave={() => setHoveredCell(null)}
                    className="cursor-pointer"
                  >
                    <rect
                      x={x}
                      y={y}
                      width={cellWidth}
                      height={cellHeight}
                      fill={fillColor}
                      fillOpacity={opacity}
                      stroke={isHovered ? 'rgba(255,255,255,0.7)' : 'rgba(255,255,255,0.08)'}
                      strokeWidth={isHovered ? 0.55 : 0.25}
                    />
                    <text
                      x={x + cellWidth / 2}
                      y={y + cellHeight / 2 + 1.2}
                      textAnchor="middle"
                      fontSize={3.1}
                      fontWeight={700}
                      fill={pct >= 55 ? 'rgba(255,255,255,0.92)' : 'rgba(203,213,225,0.72)'}
                      className="pointer-events-none select-none"
                    >
                      {pct}%
                    </text>
                  </g>
                );
              })}

              <PitchMarkingsSvg />
            </svg>
          </div>

          <div
            data-testid="heat-detail-strip"
            className="rounded border border-[#223047] bg-[#0f1624] px-3 py-2 text-xs min-h-[38px] flex items-center"
          >
            {hoveredCell ? (
              <div className="fm-tabular flex flex-wrap items-center gap-x-2.5 gap-y-1 text-slate-200">
                <span className="font-bold text-white">
                  {COL_LABELS[hoveredCell.col]} · {ROW_LABELS[hoveredCell.row]}
                </span>
                <span className="text-slate-500">|</span>
                <span>
                  {homeClubName}: <strong>{Math.round(hoveredCell.homeIntensity * 100)}%</strong>
                </span>
                <span>
                  {awayClubName}: <strong>{Math.round(hoveredCell.awayIntensity * 100)}%</strong>
                </span>
                <span className="text-emerald-300">
                  Combined: <strong>{Math.round(hoveredCell.totalIntensity * 100)}%</strong>
                </span>
              </div>
            ) : (
              <span className="text-slate-400">
                Hover any pitch zone to compare territorial pressure between both clubs.
              </span>
            )}
          </div>

          {/* Heat intensity scale */}
          <div className="mt-auto flex items-center justify-between gap-2 text-[10px] text-slate-400 pt-1">
            <span>Low Activity</span>
            <div className="flex-1 h-1.5 rounded-full bg-gradient-to-r from-emerald-950/80 via-emerald-600/70 to-emerald-400" />
            <span>Peak Territory</span>
          </div>
        </div>
      </div>
    </section>
  );
}

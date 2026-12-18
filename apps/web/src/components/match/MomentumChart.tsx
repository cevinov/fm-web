import type { MatchClubSummary } from './matchTypes.js';

export interface MomentumChartProps {
  timeline: Array<{ minute: number; homeMomentum: number }>;
  currentMinute: number;
  homeClub: MatchClubSummary;
  awayClub: MatchClubSummary;
}

function resolveAwayChartColor(homeHex: string, awayHex: string): string {
  const norm = (h: string) => h.trim().toLowerCase();
  if (norm(homeHex) !== norm(awayHex)) return awayHex;
  return '#38bdf8';
}

/**
 * Live 1'-90' match momentum bar graph showing home (+100) vs away (-100) pressure swings.
 */
export function MomentumChart({
  timeline,
  currentMinute,
  homeClub,
  awayClub,
}: MomentumChartProps) {
  const byMinute = new Map<number, number>();
  for (const pt of timeline) {
    byMinute.set(Math.max(1, Math.min(90, pt.minute)), pt.homeMomentum);
  }

  const latestVal =
    timeline.length > 0 ? timeline[timeline.length - 1].homeMomentum : 0;

  const pressureLabel =
    latestVal >= 12
      ? `${homeClub.shortName} Pressure`
      : latestVal <= -12
        ? `${awayClub.shortName} Pressure`
        : 'Balanced';

  const homeColor = homeClub.primaryColor || '#10b981';
  const awayColor = resolveAwayChartColor(homeColor, awayClub.primaryColor || '#f43f5e');

  const width = 450;
  const height = 74;
  const midY = height / 2;
  const barWidth = width / 90;

  return (
    <div className="fm-panel rounded-lg px-3.5 py-2.5 space-y-1.5" data-testid="momentum-chart">
      <div className="flex items-center justify-between gap-2 text-[11px]">
        <div className="flex items-center gap-2 font-semibold uppercase tracking-wider text-slate-400">
          <span>Match Momentum</span>
          <span className="inline-flex items-center gap-1 text-[10px] text-slate-300">
            <span className="h-2 w-2 rounded-xs" style={{ backgroundColor: homeColor }} />
            {homeClub.shortName}
          </span>
          <span className="inline-flex items-center gap-1 text-[10px] text-slate-300">
            <span className="h-2 w-2 rounded-xs" style={{ backgroundColor: awayColor }} />
            {awayClub.shortName}
          </span>
        </div>
        <span className="fm-tabular rounded bg-[#182235] px-2 py-0.5 text-[10px] font-bold text-slate-200">
          {pressureLabel}
        </span>
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-16 overflow-visible rounded bg-[#0a0e16] border border-[#1d273a]"
        role="img"
        aria-label="Match momentum timeline"
      >
        {/* Half-time vertical divider */}
        <line
          x1={width / 2}
          y1={2}
          x2={width / 2}
          y2={height - 2}
          stroke="#25324a"
          strokeDasharray="3 3"
          strokeWidth={1}
        />
        {/* Neutral centerline */}
        <line x1={0} y1={midY} x2={width} y2={midY} stroke="#334155" strokeWidth={1} />

        {Array.from({ length: 90 }, (_, idx) => {
          const minute = idx + 1;
          const val = byMinute.get(minute);
          if (val === undefined || Math.abs(val) < 0.5) return null;
          const clamped = Math.max(-100, Math.min(100, val));
          const barH = Math.max(2, (Math.abs(clamped) / 100) * (midY - 4));
          const x = idx * barWidth + 0.5;
          const y = clamped >= 0 ? midY - barH : midY;
          return (
            <rect
              key={minute}
              x={x}
              y={y}
              width={Math.max(2, barWidth - 1)}
              height={barH}
              rx={0.8}
              fill={clamped >= 0 ? homeColor : awayColor}
              opacity={0.9}
            />
          );
        })}

        {/* Current minute indicator */}
        {currentMinute > 0 ? (
          <line
            x1={Math.min(width - 1, ((Math.min(90, currentMinute) - 0.5) / 90) * width)}
            y1={0}
            x2={Math.min(width - 1, ((Math.min(90, currentMinute) - 0.5) / 90) * width)}
            y2={height}
            stroke="#fbbf24"
            strokeWidth={1.3}
            opacity={0.75}
          />
        ) : null}
      </svg>

      <div className="fm-tabular flex items-center justify-between text-[10px] text-slate-500">
        <span>1&apos;</span>
        <span>HT (45&apos;)</span>
        <span>90&apos;</span>
      </div>
    </div>
  );
}

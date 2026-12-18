import { useState } from 'react';
import {
  BookOpen,
  Check,
  Copy,
  Database,
  ExternalLink,
  FolderOpen,
  RefreshCw,
  Upload,
} from 'lucide-react';

export interface DataGuidePageProps {
  onOpenPackManager?: () => void;
}

interface DataSourceCard {
  id: string;
  badge: string;
  title: string;
  url: string;
  description: string;
  tip: string;
}

const PRIMARY_SOURCES: readonly DataSourceCard[] = [
  {
    id: 'kaggle-fc27-mikedpad',
    badge: 'Latest · FC 27 (1-Click Sync)',
    title: 'Kaggle — EA SPORTS FC™ 27 Player Ratings (mikedpad)',
    url: 'https://www.kaggle.com/datasets/mikedpad/ea-sports-fc27-player-ratings',
    description:
      '19,789 real players directly from EA’s official FC 27 ratings API (60 columns: overall, positions, club, league, birthdate, detailed sub-attributes & GK stats). Men’s Football is auto-filtered cleanly.',
    tip: 'Use the 1-click "EA SPORTS FC 27" preset under Pack Manager → Kaggle Auto-Sync (slug: mikedpad/ea-sports-fc27-player-ratings).',
  },
  {
    id: 'kaggle-fc26-rovnez',
    badge: '25/26 · 1-Click Sync',
    title: 'Kaggle — FC 26 (FIFA 26) Player Data',
    url: 'https://www.kaggle.com/datasets/rovnez/fc-26-fifa-26-player-data',
    description:
      '18,000+ real players scraped from SoFIFA with 110+ attributes (Overall, Potential, Pace, Shooting, Passing, Dribbling, Defending, GK stats, wages, values, clubs, and leagues).',
    tip: 'Pull in one click via Kaggle Auto-Sync (slug: rovnez/fc-26-fifa-26-player-data) or upload the extracted .csv.',
  },
  {
    id: 'kaggle-eafc26-szelee',
    badge: 'Clean Men’s Split · 25/26',
    title: 'Kaggle — EAFC26 Player Database (EAFC26-Men.csv)',
    url: 'https://www.kaggle.com/datasets/szelee/eafc26-player-database',
    description:
      'Complete database split cleanly into men’s and women’s CSV files with full attribute breakdowns across all major European 1st and 2nd divisions.',
    tip: 'Pull via Kaggle Auto-Sync (slug: szelee/eafc26-player-database) — FM-Web auto-picks EAFC26-Men.csv from the ZIP.',
  },
];

const FUTURE_SEASON_SOURCES: readonly DataSourceCard[] = [
  {
    id: 'kaggle-search',
    badge: 'Next Season · 26/27+',
    title: 'Kaggle Search — Latest SoFIFA / EA FC CSVs',
    url: 'https://www.kaggle.com/datasets?search=sofifa+players+csv',
    description:
      'After summer or winter transfer windows (or when Season 26/27 launches), search here for "FC 27 player data" or "sofifa players csv" to grab the updated squad dump.',
    tip: 'Upload it as a new season pack (e.g. "Real World 26/27") and start a fresh career with updated transfers & promoted/relegated clubs.',
  },
  {
    id: 'sofifa-live',
    badge: 'Source Database',
    title: 'SoFIFA — Live Squad & Rating Updates',
    url: 'https://sofifa.com/',
    description:
      'Upstream database tracking live EA FC weekly squad updates, transfers, loans, and rating adjustments across 1st and 2nd divisions.',
    tip: 'Pair with open-source CSV exporters like github.com/prashantghimire/sofifa-web-scraper if you want to pull updates immediately after deadline day.',
  },
  {
    id: 'sofifa-scraper',
    badge: 'DIY CSV Exporter',
    title: 'GitHub — sofifa-web-scraper',
    url: 'https://github.com/prashantghimire/sofifa-web-scraper',
    description:
      'Open-source Playwright script that exports 70+ SoFIFA player columns straight to snake_case CSV compatible with FM-Web.',
    tip: 'Handy if a transfer window just closed and no Kaggle CSV has been published yet.',
  },
  {
    id: 'api-football',
    badge: 'Milestone 5 Planned',
    title: 'API-Football (api-sports.io)',
    url: 'https://www.api-football.com/',
    description:
      'Free tier (100 requests/day) covers all 10 Top-5 1st & 2nd division squads and transfers—planned for Milestone 5’s resumable live transfer patcher.',
    tip: 'No API key needed today; CSV packs already include real transfers and real 1–99 attributes.',
  },
];

const SUPPORTED_LEAGUES = [
  { nation: 'England', tier1: 'Premier League (20)', tier2: 'EFL Championship (24)' },
  { nation: 'Spain', tier1: 'La Liga / Primera (20)', tier2: 'La Liga 2 / Segunda (22)' },
  { nation: 'France', tier1: 'Ligue 1 (18)', tier2: 'Ligue 2 (18)' },
  { nation: 'Italy', tier1: 'Serie A (20)', tier2: 'Serie B (20)' },
  { nation: 'Germany', tier1: 'Bundesliga (18)', tier2: '2. Bundesliga (18)' },
] as const;

/**
 * In-game reference page listing real-world CSV/JSON data pack sources,
 * season refresh workflow, and supported 1st & 2nd division leagues.
 */
export function DataGuidePage({ onOpenPackManager }: DataGuidePageProps) {
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const handleCopy = async (id: string, url: string) => {
    try {
      await navigator.clipboard?.writeText(url);
      setCopiedId(id);
      window.setTimeout(() => {
        setCopiedId((prev) => (prev === id ? null : prev));
      }, 1800);
    } catch {
      // Clipboard may be unavailable in non-HTTPS contexts
    }
  };

  const renderSourceCard = (item: DataSourceCard) => (
    <div
      key={item.id}
      className="rounded-lg border border-[#243045] bg-[#111723] p-4 flex flex-col justify-between gap-3"
    >
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="rounded bg-emerald-500/15 border border-emerald-500/30 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-emerald-300">
            {item.badge}
          </span>
          <button
            type="button"
            onClick={() => void handleCopy(item.id, item.url)}
            className="inline-flex items-center gap-1 rounded border border-[#2a3850] bg-[#161e2d] px-2 py-0.5 text-[11px] text-slate-300 hover:bg-[#1e293d] hover:text-white"
            title="Copy URL"
          >
            {copiedId === item.id ? (
              <>
                <Check className="h-3 w-3 text-emerald-400" />
                <span className="text-emerald-300">Copied</span>
              </>
            ) : (
              <>
                <Copy className="h-3 w-3" />
                <span>Copy URL</span>
              </>
            )}
          </button>
        </div>

        <h3 className="text-sm font-bold text-white">{item.title}</h3>
        <p className="text-xs leading-relaxed text-slate-300">{item.description}</p>
        <p className="text-[11px] leading-relaxed text-slate-400">
          <strong className="text-slate-200">Tip:</strong> {item.tip}
        </p>
      </div>

      <div className="pt-2 border-t border-[#1e283b] flex items-center justify-between gap-2">
        <code className="truncate text-[11px] text-sky-300/90">{item.url}</code>
        <a
          href={item.url}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex shrink-0 items-center gap-1 rounded-md bg-sky-600/20 border border-sky-500/40 px-2.5 py-1 text-xs font-semibold text-sky-200 hover:bg-sky-600/35 hover:text-white"
        >
          <span>Open</span>
          <ExternalLink className="h-3 w-3" />
        </a>
      </div>
    </div>
  );

  return (
    <div className="space-y-6">
      <section className="fm-panel rounded-lg p-5 flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1.5 max-w-2xl">
          <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-widest text-emerald-400">
            <BookOpen className="h-3.5 w-3.5" />
            <span>Real-World Data Packs Guide</span>
          </div>
          <h2 className="text-lg font-bold text-white">
            Where to Download Real-World Squad & Transfer Packs
          </h2>
          <p className="text-xs leading-relaxed text-slate-300">
            FM-Web imports standard <strong>EA FC / SoFIFA CSV</strong> exports (up to 50 MB) and
            native <code>fm-pack-v1</code> JSON files. It automatically maps clubs into all 10
            European 1st &amp; 2nd divisions, converts 1–99 stats onto FM’s 1–20 scale, and
            normalizes <code>€</code>/<code>£</code> wages and valuations to <strong>USD ($)</strong>.
          </p>
        </div>
        {onOpenPackManager ? (
          <button
            type="button"
            onClick={onOpenPackManager}
            className="inline-flex items-center gap-2 rounded-md bg-emerald-600 px-3.5 py-2 text-xs font-bold uppercase tracking-wider text-white hover:bg-emerald-500"
          >
            <FolderOpen className="h-4 w-4" />
            <span>Open Save &amp; Pack Manager</span>
          </button>
        ) : null}
      </section>

      <section className="space-y-3">
        <div className="flex items-center gap-2">
          <Database className="h-4 w-4 text-emerald-400" />
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-200">
            Ready-to-Download Real-World Packs (Kaggle — Free)
          </h3>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {PRIMARY_SOURCES.map(renderSourceCard)}
        </div>
      </section>

      <section className="space-y-3">
        <div className="flex items-center gap-2">
          <RefreshCw className="h-4 w-4 text-sky-400" />
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-200">
            Future Seasons (26/27+) &amp; Post-Transfer-Window Updates
          </h3>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {FUTURE_SEASON_SOURCES.map(renderSourceCard)}
        </div>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <section className="lg:col-span-6 fm-panel rounded-lg p-4 space-y-3">
          <div className="flex items-center gap-2">
            <Upload className="h-4 w-4 text-emerald-400" />
            <h3 className="text-xs font-bold uppercase tracking-wider text-white">
              How to Upload &amp; Start a New Real-World Season
            </h3>
          </div>
          <ol className="space-y-2 text-xs text-slate-300 list-decimal list-inside">
            <li>
              <strong>One-time Kaggle token setup:</strong> Visit{' '}
              <a
                href="https://www.kaggle.com/settings"
                target="_blank"
                rel="noopener noreferrer"
                className="text-sky-300 underline hover:text-sky-200"
              >
                kaggle.com/settings
              </a>{' '}
              → scroll to <strong>API</strong> → click <strong>Create New Token</strong> to download{' '}
              <code>kaggle.json</code>.
            </li>
            <li>
              Open <strong>Save &amp; Pack Manager</strong> → <strong>Kaggle Auto-Sync</strong>,
              enter your Kaggle username &amp; key (or paste <code>kaggle.json</code>), and click{' '}
              <strong>Save Kaggle Key</strong>.
            </li>
            <li>
              Pick a 1-click preset (e.g. <strong>EA SPORTS FC 27</strong>) or paste any future
              Kaggle dataset slug, then click <strong>Pull &amp; Import from Kaggle</strong>—FM-Web
              downloads, unzips, converts attributes, and saves the pack automatically.
            </li>
            <li>
              In <strong>Start New Career</strong>, choose your synced pack, pick your nation &amp;
              division (Tier 1 or Tier 2), choose your club (e.g. Chelsea), and click{' '}
              <strong>Launch Career</strong>.
            </li>
          </ol>
        </section>

        <section className="lg:col-span-6 fm-panel rounded-lg p-4 space-y-3">
          <h3 className="text-xs font-bold uppercase tracking-wider text-white">
            Auto-Mapped 1st &amp; 2nd Divisions (198 Playable Clubs)
          </h3>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[#243045] text-[11px] uppercase text-slate-400">
                  <th className="py-1.5 pr-3">Nation</th>
                  <th className="py-1.5 pr-3">1st Division (Tier 1)</th>
                  <th className="py-1.5">2nd Division (Tier 2)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1b2435] text-slate-200">
                {SUPPORTED_LEAGUES.map((row) => (
                  <tr key={row.nation}>
                    <td className="py-1.5 pr-3 font-semibold text-white">{row.nation}</td>
                    <td className="py-1.5 pr-3">{row.tier1}</td>
                    <td className="py-1.5 text-slate-300">{row.tier2}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-[11px] text-slate-400">
            Clubs outside these 10 divisions are skipped cleanly with row warnings; clubs with fewer
            than 18 imported players are automatically padded with generated youth/reserve depth.
          </p>
        </section>
      </div>
    </div>
  );
}

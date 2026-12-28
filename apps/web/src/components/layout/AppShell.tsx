import { useEffect, useState, type ReactNode } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  Award,
  Binoculars,
  BookmarkPlus,
  BookOpen,
  Briefcase,
  Building2,
  Calendar,
  ChevronRight,
  Dumbbell,
  Flame,
  FolderOpen,
  GraduationCap,
  Inbox,
  Landmark,
  LogOut,
  Menu,
  MessagesSquare,
  Mic,
  Palmtree,
  Play,
  Search,
  Shield,
  Stethoscope,
  Trophy,
  Tv,
  UserCog,
  Users,
  X,
} from 'lucide-react';
import type { TransferWindowStatus } from '@fm-web/engine';
import type {
  EnrichedFixture,
  GlobalSearchResponse,
  ManagerPerformanceSummary,
} from '../../api/client.js';
import type { NavTab } from '../../store/gameStore.js';
import { formatFixtureCountdown } from '../../utils/format.js';
import { ClubBadge } from '../common/ClubBadge.js';
import { getCompetitionBadgeClass } from '../match/matchTypes.js';

export interface AppShellProps {
  clubName: string;
  clubShortName?: string;
  primaryColor: string;
  secondaryColor?: string;
  managerName?: string;
  saveName?: string;
  currentDate: string;
  nextFixture?: EnrichedFixture | null;
  unreadCount: number;
  activeTransferAlertsCount?: number;
  criticalMedicalCount?: number;
  pendingIntakeCount?: number;
  openConcerns?: number;
  pendingConferences?: number;
  openJobs?: number;
  hasUltimatum?: boolean;
  onOpenPress?: () => void;
  managerPerformance?: ManagerPerformanceSummary | null;
  transferWindow?: TransferWindowStatus | null;
  activeTab: NavTab;
  isMatchday?: boolean;
  onSelectTab: (tab: NavTab) => void;
  onContinue: () => void;
  onOpenHoliday?: () => void;
  continueLabel?: string;
  continueDisabled?: boolean;
  isContinuing?: boolean;
  onOpenSaves?: () => void;
  onQuickCheckpoint?: () => void;
  checkpointSaving?: boolean;
  onLogout?: () => void;
  onGlobalSearch?: (q: string) => Promise<GlobalSearchResponse>;
  onSelectSearchPlayer?: (playerId: string) => void;
  onSelectSearchClub?: (leagueId: string) => void;
  onSelectSearchStaff?: () => void;
  statusBanner?: ReactNode;
  children: ReactNode;
}

interface NavItemConfig {
  id: NavTab;
  label: string;
  icon: typeof Inbox;
  badge?: number;
  highlight?: boolean;
  alertDot?: boolean;
}

/**
 * Responsive FM broadcast shell with desktop pinned sidebar, mobile slide-out drawer,
 * club color accent bar, date & next fixture readout, checkpoint save, and Continue CTA.
 */
export function AppShell({
  clubName,
  clubShortName,
  primaryColor,
  secondaryColor = '#ffffff',
  managerName,
  saveName,
  currentDate,
  nextFixture,
  unreadCount,
  activeTransferAlertsCount = 0,
  criticalMedicalCount = 0,
  pendingIntakeCount = 0,
  openConcerns = 0,
  pendingConferences = 0,
  openJobs = 0,
  hasUltimatum = false,
  onOpenPress,
  managerPerformance,
  transferWindow,
  activeTab,
  isMatchday = false,
  onSelectTab,
  onContinue,
  onOpenHoliday,
  continueLabel = 'Continue',
  continueDisabled = false,
  isContinuing = false,
  onOpenSaves,
  onQuickCheckpoint,
  checkpointSaving = false,
  onLogout,
  onGlobalSearch,
  onSelectSearchPlayer,
  onSelectSearchClub,
  onSelectSearchStaff,
  statusBanner,
  children,
}: AppShellProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<GlobalSearchResponse | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);

  useEffect(() => {
    if (!onGlobalSearch || searchQuery.trim().length < 2) {
      setSearchResults(null);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void onGlobalSearch(searchQuery.trim()).then((res) => {
        if (!cancelled) {
          setSearchResults(res);
          setSearchOpen(true);
        }
      });
    }, 180);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [onGlobalSearch, searchQuery]);

  const navItems: NavItemConfig[] = [
    { id: 'inbox', label: 'Inbox', icon: Inbox, badge: unreadCount > 0 ? unreadCount : undefined },
    { id: 'squad', label: 'Squad', icon: Users },
    { id: 'tactics', label: 'Tactics', icon: Shield },
    {
      id: 'dynamics',
      label: 'Dynamics',
      icon: MessagesSquare,
      badge: openConcerns > 0 ? openConcerns : undefined,
    },
    {
      id: 'transfers',
      label: 'Transfers',
      icon: ArrowLeftRight,
      badge: activeTransferAlertsCount > 0 ? activeTransferAlertsCount : undefined,
      highlight: Boolean(transferWindow?.isDeadlineDay),
    },
    { id: 'scouting', label: 'Scouting', icon: Binoculars },
    { id: 'staff', label: 'Staff', icon: UserCog },
    { id: 'training', label: 'Training', icon: Dumbbell },
    {
      id: 'medical',
      label: 'Medical',
      icon: Stethoscope,
      badge: criticalMedicalCount > 0 ? criticalMedicalCount : undefined,
    },
    {
      id: 'academy',
      label: 'Academy',
      icon: GraduationCap,
      badge: pendingIntakeCount > 0 ? pendingIntakeCount : undefined,
    },
    {
      id: 'board',
      label: 'Board',
      icon: Building2,
      badge: pendingConferences > 0 ? pendingConferences : undefined,
      alertDot: hasUltimatum || Boolean(managerPerformance?.ultimatum),
    },
    { id: 'finances', label: 'Finances', icon: Landmark },
    {
      id: 'jobs',
      label: 'Jobs',
      icon: Briefcase,
      badge: openJobs > 0 ? openJobs : undefined,
    },
    { id: 'competitions', label: 'Competitions', icon: Trophy },
  ];

  if (isMatchday || activeTab === 'match') {
    navItems.push({ id: 'match', label: 'Match', icon: Tv, highlight: isMatchday });
  }

  navItems.push({ id: 'data-guide', label: 'Data Packs Guide', icon: BookOpen });

  const handleNavClick = (tab: NavTab) => {
    onSelectTab(tab);
    setMobileMenuOpen(false);
  };

  const renderSidebarNav = () => (
    <div className="flex h-full flex-col bg-[#0d121c] border-r border-[#243045]">
      <div
        className="h-1.5 w-full shrink-0"
        style={{
          background: `linear-gradient(90deg, ${primaryColor} 0%, ${primaryColor} 72%, ${secondaryColor} 100%)`,
        }}
      />
      <div className="flex items-center gap-3 px-4 py-4 border-b border-[#1d2638]">
        <ClubBadge
          name={clubName}
          shortName={clubShortName}
          primaryColor={primaryColor}
          secondaryColor={secondaryColor}
          size="md"
        />
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-bold tracking-tight text-slate-100">{clubName}</div>
          <div className="truncate text-xs text-slate-400">
            {managerName ? `Mgr. ${managerName}` : 'FM-Web Career'}
          </div>
          {saveName ? <div className="truncate text-[11px] text-slate-500">{saveName}</div> : null}
        </div>
      </div>

      <nav className="flex-1 space-y-1 px-2.5 py-3" aria-label="Primary Navigation">
        {navItems.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => handleNavClick(item.id)}
              aria-current={isActive ? 'page' : undefined}
              className={`group flex w-full items-center justify-between rounded-md px-3 py-2 text-sm font-medium transition-colors ${
                isActive
                  ? 'bg-[#1a2436] text-white border border-[#32425e]'
                  : 'text-slate-300 hover:bg-[#141b29] hover:text-white border border-transparent'
              }`}
              style={
                isActive
                  ? { boxShadow: `inset 3px 0 0 ${primaryColor}` }
                  : undefined
              }
            >
              <span className="flex items-center gap-2.5">
                <Icon
                  className={`h-4 w-4 ${
                    item.highlight
                      ? 'text-emerald-400'
                      : isActive
                        ? 'text-emerald-400'
                        : 'text-slate-400 group-hover:text-slate-200'
                  }`}
                />
                <span>{item.label}</span>
              </span>
              <span className="flex items-center gap-1.5">
                {item.alertDot ? (
                  <span
                    aria-label="Board alert"
                    data-testid="board-ultimatum-dot"
                    className="h-2 w-2 rounded-full bg-rose-500 animate-pulse"
                  />
                ) : null}
                {item.badge !== undefined ? (
                  <span className="fm-tabular inline-flex min-w-5 items-center justify-center rounded-full bg-emerald-500/20 px-1.5 py-0.5 text-[11px] font-semibold text-emerald-300 border border-emerald-500/40">
                    {item.badge}
                  </span>
                ) : null}
              </span>
            </button>
          );
        })}
      </nav>

      <div className="space-y-1 border-t border-[#1d2638] p-2.5">
        {onOpenSaves ? (
          <button
            type="button"
            onClick={() => {
              setMobileMenuOpen(false);
              onOpenSaves();
            }}
            className="flex w-full items-center gap-2.5 rounded-md px-3 py-2 text-xs font-medium text-slate-300 hover:bg-[#141b29] hover:text-white transition-colors"
          >
            <FolderOpen className="h-4 w-4 text-slate-400" />
            <span>Save Manager / Checkpoints</span>
          </button>
        ) : null}
        {onLogout ? (
          <button
            type="button"
            onClick={() => {
              setMobileMenuOpen(false);
              onLogout();
            }}
            className="flex w-full items-center gap-2.5 rounded-md px-3 py-2 text-xs font-medium text-slate-400 hover:bg-rose-950/40 hover:text-rose-200 transition-colors"
          >
            <LogOut className="h-4 w-4" />
            <span>Logout</span>
          </button>
        ) : null}
      </div>
    </div>
  );

  const countdownLabel = nextFixture
    ? formatFixtureCountdown(currentDate, nextFixture.date)
    : null;

  const managerSeverity: 'healthy' | 'warning' | 'danger' | null = managerPerformance
    ? managerPerformance.status === 'SACKED' ||
      managerPerformance.ultimatum !== null ||
      managerPerformance.boardConfidence < 40
      ? 'danger'
      : managerPerformance.boardConfidence < 55
        ? 'warning'
        : 'healthy'
    : null;

  const managerPillClass =
    managerSeverity === 'danger'
      ? 'border-rose-500/55 bg-rose-950/60 text-rose-200 hover:bg-rose-900/60'
      : managerSeverity === 'warning'
        ? 'border-amber-500/50 bg-amber-950/50 text-amber-200 hover:bg-amber-900/50'
        : 'border-emerald-500/40 bg-emerald-950/40 text-emerald-300 hover:bg-emerald-900/40';

  return (
    <div className="min-h-screen flex bg-[#090c12] text-[#e7edf7]">
      {/* Desktop & Landscape Tablet Pinned Sidebar */}
      <aside className="hidden md:block w-60 shrink-0">{renderSidebarNav()}</aside>

      {/* Mobile Slide-Out Drawer */}
      {mobileMenuOpen ? (
        <div className="fixed inset-0 z-50 flex md:hidden">
          <div
            className="fixed inset-0 bg-black/70 backdrop-blur-xs"
            onClick={() => setMobileMenuOpen(false)}
          />
          <div className="relative z-10 w-64 max-w-[80vw] h-full shadow-2xl">
            <button
              type="button"
              aria-label="Close navigation menu"
              onClick={() => setMobileMenuOpen(false)}
              className="absolute top-3 right-3 z-20 rounded-md p-1.5 text-slate-400 hover:bg-[#1b2434] hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
            {renderSidebarNav()}
          </div>
        </div>
      ) : null}

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 border-b border-[#243045] bg-[#0f141e]/95 backdrop-blur-sm">
          <div
            className="h-0.5 w-full md:hidden"
            style={{
              background: `linear-gradient(90deg, ${primaryColor} 0%, ${secondaryColor} 100%)`,
            }}
          />
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 lg:px-6">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                aria-label="Open navigation menu"
                onClick={() => setMobileMenuOpen(true)}
                className="md:hidden rounded-md border border-[#253145] bg-[#151c28] p-1.5 text-slate-300 hover:text-white"
              >
                <Menu className="h-5 w-5" />
              </button>

              <div className="flex items-center gap-2 md:hidden">
                <ClubBadge
                  name={clubName}
                  shortName={clubShortName}
                  primaryColor={primaryColor}
                  secondaryColor={secondaryColor}
                  size="sm"
                />
              </div>

              <div className="flex items-center gap-2 rounded-md border border-[#243045] bg-[#151c28] px-2.5 py-1.5 text-xs">
                <Calendar className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
                <span className="fm-tabular font-semibold text-slate-100">{currentDate}</span>
              </div>

              {nextFixture ? (
                <div className="hidden sm:flex items-center gap-2 rounded-md border border-[#243045] bg-[#121824] px-2.5 py-1.5 text-xs text-slate-300">
                  <span
                    className={`rounded px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider ${
                      countdownLabel === 'Matchday'
                        ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                        : 'bg-[#1d2638] text-slate-300'
                    }`}
                  >
                    {countdownLabel}
                  </span>
                  {nextFixture.competitionName &&
                  nextFixture.competitionKind &&
                  nextFixture.competitionKind !== 'LEAGUE' ? (
                    <span
                      data-testid="topbar-competition-badge"
                      className={`hidden xl:inline-block max-w-[140px] truncate rounded border px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide ${getCompetitionBadgeClass(nextFixture.competitionKind)}`}
                    >
                      {nextFixture.competitionName}
                    </span>
                  ) : null}
                  <span className="truncate max-w-[230px]">
                    <span className="font-semibold text-white">{nextFixture.homeShortName}</span>
                    <span className="mx-1 text-slate-500">v</span>
                    <span className="font-semibold text-white">{nextFixture.awayShortName}</span>
                  </span>
                  <span className="fm-tabular text-[11px] text-slate-400 hidden lg:inline">
                    {nextFixture.date}
                  </span>
                </div>
              ) : null}

              {onGlobalSearch ? (
                <div className="relative hidden md:block">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
                  <input
                    type="search"
                    aria-label="Global search"
                    placeholder="Search player, club, staff..."
                    value={searchQuery}
                    onFocus={() => searchResults && setSearchOpen(true)}
                    onBlur={() => window.setTimeout(() => setSearchOpen(false), 180)}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="w-52 lg:w-64 rounded-md border border-[#243045] bg-[#0c111b] pl-8 pr-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
                  />
                  {searchOpen && searchResults ? (
                    <div
                      data-testid="global-search-dropdown"
                      className="absolute left-0 right-0 top-full z-50 mt-1.5 max-h-80 overflow-y-auto rounded-lg border border-[#2c3b55] bg-[#0f1521] p-2 shadow-2xl space-y-2 text-xs"
                    >
                      {searchResults.players.length === 0 &&
                      searchResults.clubs.length === 0 &&
                      searchResults.staff.length === 0 ? (
                        <div className="px-2 py-2 text-center text-slate-500">No matches found</div>
                      ) : null}
                      {searchResults.players.length > 0 ? (
                        <div>
                          <div className="px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                            Players
                          </div>
                          {searchResults.players.map((p) => (
                            <button
                              key={p.id}
                              type="button"
                              onMouseDown={(e) => {
                                e.preventDefault();
                                setSearchOpen(false);
                                setSearchQuery('');
                                onSelectSearchPlayer?.(p.id);
                              }}
                              className="flex w-full items-center justify-between gap-2 rounded px-2 py-1.5 text-left hover:bg-[#192335]"
                            >
                              <span className="truncate font-medium text-slate-100">
                                {p.name}{' '}
                                <span className="text-slate-400">({p.primaryPosition}, {p.age})</span>
                              </span>
                              <span className="shrink-0 text-[10px] text-slate-400">
                                {p.clubName}
                                {p.isMasked ? ` · ${p.knowledgePct}%` : ''}
                              </span>
                            </button>
                          ))}
                        </div>
                      ) : null}
                      {searchResults.clubs.length > 0 ? (
                        <div>
                          <div className="px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                            Clubs
                          </div>
                          {searchResults.clubs.map((c) => (
                            <button
                              key={c.id}
                              type="button"
                              onMouseDown={(e) => {
                                e.preventDefault();
                                setSearchOpen(false);
                                setSearchQuery('');
                                onSelectSearchClub?.(c.leagueId);
                              }}
                              className="flex w-full items-center justify-between gap-2 rounded px-2 py-1.5 text-left hover:bg-[#192335]"
                            >
                              <span className="truncate font-medium text-slate-100">{c.name}</span>
                              <span className="shrink-0 text-[10px] text-slate-400">{c.shortName}</span>
                            </button>
                          ))}
                        </div>
                      ) : null}
                      {searchResults.staff.length > 0 ? (
                        <div>
                          <div className="px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                            Staff
                          </div>
                          {searchResults.staff.map((s) => (
                            <button
                              key={s.id}
                              type="button"
                              onMouseDown={(e) => {
                                e.preventDefault();
                                setSearchOpen(false);
                                setSearchQuery('');
                                onSelectSearchStaff?.();
                              }}
                              className="flex w-full items-center justify-between gap-2 rounded px-2 py-1.5 text-left hover:bg-[#192335]"
                            >
                              <span className="truncate font-medium text-slate-100">{s.name}</span>
                              <span className="shrink-0 text-[10px] text-slate-400">
                                {s.role.replace(/_/g, ' ')}
                              </span>
                            </button>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>

            <div className="flex items-center gap-2">
              {onOpenPress && pendingConferences > 0 ? (
                <button
                  type="button"
                  onClick={onOpenPress}
                  className="inline-flex items-center gap-1.5 rounded-md border border-sky-500/50 bg-sky-950/50 px-2.5 py-1.5 text-xs font-semibold text-sky-200 hover:bg-sky-900/50 transition-colors"
                >
                  <Mic className="h-3.5 w-3.5 shrink-0 text-sky-400" />
                  <span className="hidden sm:inline">Press</span>
                  <span className="fm-tabular rounded-full bg-sky-500/25 px-1.5 text-[10px] font-bold">
                    {pendingConferences}
                  </span>
                </button>
              ) : null}

              {managerPerformance && managerSeverity ? (
                <button
                  type="button"
                  data-testid="manager-confidence-pill"
                  data-severity={managerSeverity}
                  onClick={() => handleNavClick('finances')}
                  title={`Board Target: ${managerPerformance.boardTarget} (${managerPerformance.expectationStatus.replace(/_/g, ' ')})`}
                  className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-semibold transition-colors ${managerPillClass}`}
                >
                  {managerSeverity === 'danger' ? (
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-rose-400" />
                  ) : (
                    <Award className="h-3.5 w-3.5 shrink-0" />
                  )}
                  <span className="fm-tabular whitespace-nowrap">
                    Grade {managerPerformance.grade} · {Math.round(managerPerformance.boardConfidence)}%
                  </span>
                  {managerPerformance.status === 'SACKED' ? (
                    <span className="rounded bg-rose-500/30 px-1 py-0.5 text-[10px] font-bold uppercase tracking-wider text-rose-100">
                      Dismissed
                    </span>
                  ) : managerPerformance.ultimatum ? (
                    <span className="rounded bg-rose-500/30 px-1 py-0.5 text-[10px] font-bold uppercase tracking-wider text-rose-100">
                      Ultimatum
                    </span>
                  ) : null}
                </button>
              ) : null}

              {onQuickCheckpoint ? (
                <button
                  type="button"
                  onClick={onQuickCheckpoint}
                  disabled={checkpointSaving}
                  title="Create manual SQLite checkpoint"
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#2b3952] bg-[#151c28] px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-[#1d2638] hover:border-[#3b4d6d] disabled:opacity-50 transition-colors"
                >
                  <BookmarkPlus className="h-3.5 w-3.5 text-amber-400" />
                  <span className="hidden sm:inline">
                    {checkpointSaving ? 'Saving...' : 'Checkpoint'}
                  </span>
                </button>
              ) : null}

              {onOpenHoliday ? (
                <button
                  type="button"
                  onClick={onOpenHoliday}
                  disabled={isContinuing}
                  title="Go on Holiday (Assistant Manager takes charge)"
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#2b3952] bg-[#151c28] px-2.5 py-1.5 text-xs font-semibold text-slate-200 hover:bg-[#1d2638] hover:border-emerald-500/40 disabled:opacity-50 transition-colors"
                >
                  <Palmtree className="h-3.5 w-3.5 text-emerald-400" />
                  <span className="hidden sm:inline">Holiday</span>
                </button>
              ) : null}

              <button
                type="button"
                onClick={onContinue}
                disabled={continueDisabled || isContinuing}
                className={`inline-flex items-center gap-1.5 rounded-md px-4 py-1.5 text-xs sm:text-sm font-bold tracking-wide text-white shadow-sm transition-all disabled:opacity-50 ${
                  isMatchday
                    ? 'bg-amber-600 hover:bg-amber-500 border border-amber-400/50'
                    : 'bg-emerald-600 hover:bg-emerald-500 border border-emerald-400/50'
                }`}
              >
                <Play className="h-3.5 w-3.5 fill-current" />
                <span>{isContinuing ? 'Simulating...' : continueLabel}</span>
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {transferWindow?.isDeadlineDay ? (
            <div
              role="status"
              data-testid="deadline-day-banner"
              className="flex flex-wrap items-center justify-between gap-2 border-t border-amber-500/45 bg-gradient-to-r from-amber-950/90 via-rose-950/85 to-amber-950/90 px-4 py-2 text-xs lg:px-6"
            >
              <div className="flex items-center gap-2 text-amber-100">
                <Flame className="h-4 w-4 shrink-0 text-amber-400 animate-pulse" />
                <span className="rounded bg-amber-500/25 px-1.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-amber-200 border border-amber-400/40">
                  Transfer Deadline Day
                </span>
                <span className="text-amber-100/95">
                  {transferWindow.windowName === 'WINTER' ? 'Winter' : 'Summer'} window closes
                  tonight ({transferWindow.closeDate ?? currentDate}). Finalize pending bids and
                  contracts before midnight!
                </span>
              </div>
              <button
                type="button"
                onClick={() => handleNavClick('transfers')}
                className="rounded border border-amber-400/50 bg-amber-500/20 px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide text-amber-100 hover:bg-amber-500/35 transition-colors"
              >
                Open Deal Room
              </button>
            </div>
          ) : null}

          {managerPerformance?.status === 'SACKED' ? (
            <div
              role="alert"
              data-testid="unemployed-recovery-banner"
              className="flex flex-wrap items-center justify-between gap-2 border-t border-rose-500/50 bg-gradient-to-r from-rose-950/95 via-[#28121b] to-rose-950/95 px-4 py-2 text-xs lg:px-6"
            >
              <div className="flex items-center gap-2 text-rose-100">
                <AlertTriangle className="h-4 w-4 shrink-0 text-rose-400" />
                <span className="rounded bg-rose-500/25 px-1.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-rose-200 border border-rose-400/40">
                  {managerPerformance.sackReason === 'RESIGNED' ? 'Resigned' : 'Sacked'}
                </span>
                <span className="text-rose-100/95">
                  {managerPerformance.sackReason === 'RESIGNED'
                    ? 'You stepped down from your club. Browse open vacancies to start your next spell.'
                    : 'You are currently without a club. Browse open vacancies to continue your career.'}
                </span>
              </div>
              <button
                type="button"
                onClick={() => handleNavClick('jobs')}
                className="rounded border border-rose-400/50 bg-rose-500/25 px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide text-rose-100 hover:bg-rose-500/40 transition-colors"
              >
                Browse Open Jobs
              </button>
            </div>
          ) : null}
        </header>

        {statusBanner ? <div className="px-4 pt-3 lg:px-6">{statusBanner}</div> : null}

        <main className="flex-1 p-4 lg:p-6 min-w-0">{children}</main>
      </div>
    </div>
  );
}

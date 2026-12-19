import { useEffect } from 'react';
import { FREE_AGENT_CLUB_ID } from '@fm-web/engine';
import { StatusBanner } from './components/common/StatusBanner.js';
import { AppShell } from './components/layout/AppShell.js';
import { CompetitionsPage } from './pages/CompetitionsPage.js';
import { DataGuidePage } from './pages/DataGuidePage.js';
import { InboxPage } from './pages/InboxPage.js';
import { LoginPage } from './pages/LoginPage.js';
import { MatchDayPage } from './pages/MatchDayPage.js';
import { PlayerProfilePage } from './pages/PlayerProfilePage.js';
import { SaveManagerPage } from './pages/SaveManagerPage.js';
import { SquadPage } from './pages/SquadPage.js';
import { TacticsPage } from './pages/TacticsPage.js';
import { useGameStore } from './store/gameStore.js';
import { formatUsd, formatWeeklyWageUsd } from './utils/format.js';

/**
 * Root FM-Web SPA router coordinating authentication gate, Save/Pack Manager,
 * and the authenticated club management shell.
 */
export function App() {
  const auth = useGameStore((s) => s.auth);
  const saves = useGameStore((s) => s.saves);
  const activeSaveId = useGameStore((s) => s.activeSaveId);
  const showSaveManager = useGameStore((s) => s.showSaveManager);
  const activeTab = useGameStore((s) => s.activeTab);
  const dashboard = useGameStore((s) => s.dashboard);
  const unreadInboxCount = useGameStore((s) => s.unreadInboxCount);
  const isContinuing = useGameStore((s) => s.isContinuing);
  const checkpointSaving = useGameStore((s) => s.checkpointSaving);
  const statusBanner = useGameStore((s) => s.statusBanner);
  const selectedPlayerId = useGameStore((s) => s.selectedPlayerId);
  const selectedPlayerProfile = useGameStore((s) => s.selectedPlayerProfile);
  const selectedPlayerClub = useGameStore((s) => s.selectedPlayerClub);
  const playerProfileLoading = useGameStore((s) => s.playerProfileLoading);

  const checkAuth = useGameStore((s) => s.checkAuth);
  const setActiveTab = useGameStore((s) => s.setActiveTab);
  const selectPlayer = useGameStore((s) => s.selectPlayer);
  const continueGame = useGameStore((s) => s.continueGame);
  const openSaveManager = useGameStore((s) => s.openSaveManager);
  const createQuickCheckpoint = useGameStore((s) => s.createQuickCheckpoint);
  const logout = useGameStore((s) => s.logout);
  const clearStatusBanner = useGameStore((s) => s.clearStatusBanner);

  useEffect(() => {
    void checkAuth();
  }, [checkAuth]);

  if (auth.loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#090c12] text-slate-300 text-sm">
        <div className="fm-panel rounded-lg px-6 py-4 flex items-center gap-3">
          <span className="h-2.5 w-2.5 rounded-full bg-emerald-400 animate-pulse" />
          <span>Connecting to FM-Web server...</span>
        </div>
      </div>
    );
  }

  if (!auth.authenticated) {
    return <LoginPage />;
  }

  if (showSaveManager || !activeSaveId) {
    return <SaveManagerPage />;
  }

  const activeSave = saves.find((s) => s.id === activeSaveId);
  const clubName = dashboard?.club.name ?? activeSave?.clubName ?? 'Loading Club...';
  const clubShortName = dashboard?.club.shortName;
  const primaryColor = dashboard?.club.primaryColor ?? '#034694';
  const secondaryColor = dashboard?.club.secondaryColor ?? '#ffffff';
  const currentDate = dashboard?.currentDate ?? activeSave?.currentDate ?? '—';
  const managerName = dashboard?.managerName ?? activeSave?.managerName ?? auth.username ?? undefined;

  const isMatchday = Boolean(
    dashboard?.nextFixture &&
      dashboard.nextFixture.status === 'SCHEDULED' &&
      dashboard.nextFixture.date <= dashboard.currentDate,
  );

  const continueLabel = dashboard?.seasonComplete
    ? 'Start Next Season'
    : isMatchday
      ? 'Go to Match'
      : 'Continue';

  const bannerNode = statusBanner ? (
    <StatusBanner
      kind={statusBanner.kind}
      text={statusBanner.text}
      onDismiss={clearStatusBanner}
    />
  ) : null;

  return (
    <AppShell
      clubName={clubName}
      clubShortName={clubShortName}
      primaryColor={primaryColor}
      secondaryColor={secondaryColor}
      managerName={managerName}
      saveName={activeSave?.name}
      currentDate={currentDate}
      nextFixture={dashboard?.nextFixture}
      unreadCount={unreadInboxCount}
      activeTransferAlertsCount={dashboard?.activeTransferAlertsCount ?? 0}
      managerPerformance={dashboard?.managerPerformance ?? null}
      transferWindow={dashboard?.transferWindow ?? null}
      activeTab={activeTab}
      isMatchday={isMatchday}
      onSelectTab={setActiveTab}
      onContinue={() => void continueGame()}
      continueLabel={continueLabel}
      isContinuing={isContinuing}
      onOpenSaves={openSaveManager}
      onQuickCheckpoint={() => void createQuickCheckpoint()}
      checkpointSaving={checkpointSaving}
      onLogout={() => void logout()}
      statusBanner={bannerNode}
    >
      {activeTab === 'inbox' ? <InboxPage /> : null}
      {activeTab === 'competitions' ? <CompetitionsPage /> : null}

      {activeTab === 'squad' ? (
        selectedPlayerId && selectedPlayerProfile ? (
          <PlayerProfilePage
            player={selectedPlayerProfile}
            club={
              selectedPlayerProfile.clubId === FREE_AGENT_CLUB_ID
                ? null
                : (selectedPlayerClub ??
                  (selectedPlayerProfile.clubId === dashboard?.club.id
                    ? (dashboard?.club ?? null)
                    : null))
            }
            onBack={() => void selectPlayer(null)}
          />
        ) : selectedPlayerId && playerProfileLoading ? (
          <div className="fm-panel rounded-lg p-8 text-center text-xs text-slate-400">
            Loading player dossier...
          </div>
        ) : (
          <SquadPage />
        )
      ) : null}

      {activeTab === 'tactics' ? <TacticsPage /> : null}

      {activeTab === 'transfers' ? (
        <section className="fm-panel rounded-lg p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#243045] pb-3">
            <div>
              <h1 className="text-base font-bold uppercase tracking-wider text-white">
                Transfer Center
              </h1>
              <p className="text-xs text-slate-400">
                Scouting search, live club bids, contract talks, loans, and shortlist hub.
              </p>
            </div>
            {dashboard?.transferWindow ? (
              <span className="fm-tabular rounded border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1 text-xs font-semibold text-emerald-300">
                {dashboard.transferWindow.isOpen
                  ? `${dashboard.transferWindow.windowName} Window Open (${dashboard.transferWindow.daysRemaining}d left)`
                  : `Window Closed · Opens ${dashboard.transferWindow.nextOpenDate}`}
              </span>
            ) : null}
          </div>
          {dashboard?.club ? (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <div className="rounded border border-[#243045] bg-[#0c111b] p-3">
                <div className="text-[10px] uppercase text-slate-500">Transfer Budget</div>
                <div className="fm-tabular mt-1 text-base font-bold text-emerald-300">
                  {formatUsd(dashboard.club.transferBudgetUsd)}
                </div>
              </div>
              <div className="rounded border border-[#243045] bg-[#0c111b] p-3">
                <div className="text-[10px] uppercase text-slate-500">Wage Budget</div>
                <div className="fm-tabular mt-1 text-base font-bold text-slate-100">
                  {formatWeeklyWageUsd(dashboard.club.wageBudgetWeeklyUsd)}
                </div>
              </div>
              <div className="rounded border border-[#243045] bg-[#0c111b] p-3">
                <div className="text-[10px] uppercase text-slate-500">Active Alerts</div>
                <div className="fm-tabular mt-1 text-base font-bold text-amber-300">
                  {dashboard.activeTransferAlertsCount ?? 0}
                </div>
              </div>
            </div>
          ) : null}
        </section>
      ) : null}

      {activeTab === 'finances' ? (
        <section className="fm-panel rounded-lg p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#243045] pb-3">
            <div>
              <h1 className="text-base font-bold uppercase tracking-wider text-white">
                Club Finances &amp; Board Confidence
              </h1>
              <p className="text-xs text-slate-400">
                USD club balance, budget allocation, FFP compliance, and manager performance.
              </p>
            </div>
            {dashboard?.ffpStatus ? (
              <span className="rounded border border-sky-500/40 bg-sky-500/15 px-2.5 py-1 text-xs font-semibold text-sky-300">
                FFP: {dashboard.ffpStatus.status.replace(/_/g, ' ')}
              </span>
            ) : null}
          </div>
          {dashboard?.club ? (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <div className="rounded border border-[#243045] bg-[#0c111b] p-3">
                <div className="text-[10px] uppercase text-slate-500">Club Balance</div>
                <div className="fm-tabular mt-1 text-base font-bold text-white">
                  {formatUsd(dashboard.club.balanceUsd)}
                </div>
              </div>
              <div className="rounded border border-[#243045] bg-[#0c111b] p-3">
                <div className="text-[10px] uppercase text-slate-500">Transfer Budget</div>
                <div className="fm-tabular mt-1 text-base font-bold text-emerald-300">
                  {formatUsd(dashboard.club.transferBudgetUsd)}
                </div>
              </div>
              <div className="rounded border border-[#243045] bg-[#0c111b] p-3">
                <div className="text-[10px] uppercase text-slate-500">Board Confidence</div>
                <div className="fm-tabular mt-1 text-base font-bold text-amber-300">
                  {dashboard.managerPerformance
                    ? `Grade ${dashboard.managerPerformance.grade} · ${Math.round(dashboard.managerPerformance.boardConfidence)}%`
                    : '—'}
                </div>
              </div>
            </div>
          ) : null}
        </section>
      ) : null}

      {activeTab === 'match' ? <MatchDayPage /> : null}

      {activeTab === 'data-guide' ? <DataGuidePage onOpenPackManager={openSaveManager} /> : null}
    </AppShell>
  );
}
export default App;

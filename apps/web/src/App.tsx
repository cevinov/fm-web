import { Suspense, lazy, useEffect, useState } from 'react';
import { FREE_AGENT_CLUB_ID } from '@fm-web/engine';
import { apiClient } from './api/client.js';
import { StatusBanner } from './components/common/StatusBanner.js';
import { HolidayModal } from './components/holiday/HolidayModal.js';
import { AppShell } from './components/layout/AppShell.js';
import { PressConferenceModal } from './components/media/PressConferenceModal.js';
import { ContractNegotiationModal } from './components/transfers/ContractNegotiationModal.js';
import { TransferNegotiationModal } from './components/transfers/TransferNegotiationModal.js';
import { SackedModal } from './components/manager/SackedModal.js';
import { InboxPage } from './pages/InboxPage.js';
import { LoginPage } from './pages/LoginPage.js';
import { SaveManagerPage } from './pages/SaveManagerPage.js';
import { SquadPage } from './pages/SquadPage.js';
import { useGameStore } from './store/gameStore.js';

const AcademyPage = lazy(() =>
  import('./pages/AcademyPage.js').then((m) => ({ default: m.AcademyPage })),
);
const BoardPage = lazy(() =>
  import('./pages/BoardPage.js').then((m) => ({ default: m.BoardPage })),
);
const CompetitionsPage = lazy(() =>
  import('./pages/CompetitionsPage.js').then((m) => ({ default: m.CompetitionsPage })),
);
const DataGuidePage = lazy(() =>
  import('./pages/DataGuidePage.js').then((m) => ({ default: m.DataGuidePage })),
);
const DynamicsPage = lazy(() =>
  import('./pages/DynamicsPage.js').then((m) => ({ default: m.DynamicsPage })),
);
const FinancesPage = lazy(() =>
  import('./pages/FinancesPage.js').then((m) => ({ default: m.FinancesPage })),
);
const JobsPage = lazy(() =>
  import('./pages/JobsPage.js').then((m) => ({ default: m.JobsPage })),
);
const MatchDayPage = lazy(() =>
  import('./pages/MatchDayPage.js').then((m) => ({ default: m.MatchDayPage })),
);
const MedicalPage = lazy(() =>
  import('./pages/MedicalPage.js').then((m) => ({ default: m.MedicalPage })),
);
const PlayerProfilePage = lazy(() =>
  import('./pages/PlayerProfilePage.js').then((m) => ({ default: m.PlayerProfilePage })),
);
const ScoutingPage = lazy(() =>
  import('./pages/ScoutingPage.js').then((m) => ({ default: m.ScoutingPage })),
);
const StaffPage = lazy(() =>
  import('./pages/StaffPage.js').then((m) => ({ default: m.StaffPage })),
);
const TacticsPage = lazy(() =>
  import('./pages/TacticsPage.js').then((m) => ({ default: m.TacticsPage })),
);
const TrainingPage = lazy(() =>
  import('./pages/TrainingPage.js').then((m) => ({ default: m.TrainingPage })),
);
const TransfersPage = lazy(() =>
  import('./pages/TransfersPage.js').then((m) => ({ default: m.TransfersPage })),
);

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
  const selectedPlayerConcerns = useGameStore((s) => s.selectedPlayerConcerns);
  const selectedPlayerPromises = useGameStore((s) => s.selectedPlayerPromises);
  const playerProfileLoading = useGameStore((s) => s.playerProfileLoading);
  const transferModalTarget = useGameStore((s) => s.transferModalTarget);
  const contractModalTarget = useGameStore((s) => s.contractModalTarget);
  const pressModalOpen = useGameStore((s) => s.pressModalOpen);
  const pressModalConferenceId = useGameStore((s) => s.pressModalConferenceId);

  const checkAuth = useGameStore((s) => s.checkAuth);
  const setActiveTab = useGameStore((s) => s.setActiveTab);
  const selectLeague = useGameStore((s) => s.selectLeague);
  const selectPlayer = useGameStore((s) => s.selectPlayer);
  const continueGame = useGameStore((s) => s.continueGame);
  const openSaveManager = useGameStore((s) => s.openSaveManager);
  const createQuickCheckpoint = useGameStore((s) => s.createQuickCheckpoint);
  const logout = useGameStore((s) => s.logout);
  const clearStatusBanner = useGameStore((s) => s.clearStatusBanner);
  const openPressModal = useGameStore((s) => s.openPressModal);
  const closePressModal = useGameStore((s) => s.closePressModal);
  const refreshDashboard = useGameStore((s) => s.refreshDashboard);
  const loadInbox = useGameStore((s) => s.loadInbox);
  const loadSavesAndPacks = useGameStore((s) => s.loadSavesAndPacks);
  const loadCompetitions = useGameStore((s) => s.loadCompetitions);
  const loadSquad = useGameStore((s) => s.loadSquad);

  const [holidayModalOpen, setHolidayModalOpen] = useState(false);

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
      criticalMedicalCount={dashboard?.criticalMedicalCount ?? 0}
      pendingIntakeCount={dashboard?.pendingIntakeCount ?? 0}
      openConcerns={dashboard?.openConcerns ?? 0}
      pendingConferences={dashboard?.pendingConferences ?? 0}
      openJobs={dashboard?.openJobs ?? 0}
      hasUltimatum={Boolean(dashboard?.managerPerformance?.ultimatum)}
      onOpenPress={() => openPressModal()}
      managerPerformance={dashboard?.managerPerformance ?? null}
      transferWindow={dashboard?.transferWindow ?? null}
      activeTab={activeTab}
      isMatchday={isMatchday}
      onSelectTab={setActiveTab}
      onContinue={() => void continueGame()}
      onOpenHoliday={() => setHolidayModalOpen(true)}
      continueLabel={continueLabel}
      isContinuing={isContinuing}
      onOpenSaves={openSaveManager}
      onQuickCheckpoint={() => void createQuickCheckpoint()}
      checkpointSaving={checkpointSaving}
      onLogout={() => void logout()}
      onGlobalSearch={(q) => apiClient.globalSearch(activeSaveId, q)}
      onSelectSearchPlayer={(playerId) => {
        setActiveTab('squad');
        void selectPlayer(playerId);
      }}
      onSelectSearchClub={(leagueId) => {
        setActiveTab('competitions');
        void selectLeague(leagueId);
      }}
      onSelectSearchStaff={() => setActiveTab('staff')}
      statusBanner={bannerNode}
    >
      <Suspense
        fallback={
          <div className="fm-panel rounded-lg p-8 text-center text-xs text-slate-400">
            Loading module...
          </div>
        }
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
              activeConcerns={selectedPlayerConcerns}
              activePromises={selectedPlayerPromises}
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
        {activeTab === 'dynamics' ? <DynamicsPage /> : null}

        {activeTab === 'transfers' ? <TransfersPage /> : null}

        {activeTab === 'staff' ? <StaffPage /> : null}
        {activeTab === 'scouting' ? <ScoutingPage /> : null}
        {activeTab === 'training' ? <TrainingPage /> : null}
        {activeTab === 'medical' ? <MedicalPage /> : null}
        {activeTab === 'academy' ? <AcademyPage /> : null}

        {activeTab === 'board' ? <BoardPage /> : null}
        {activeTab === 'finances' ? <FinancesPage /> : null}
        {activeTab === 'jobs' ? <JobsPage /> : null}

        {activeTab === 'match' ? <MatchDayPage /> : null}

        {activeTab === 'data-guide' ? <DataGuidePage onOpenPackManager={openSaveManager} /> : null}
      </Suspense>

      {transferModalTarget ? <TransferNegotiationModal /> : null}
      {contractModalTarget ? <ContractNegotiationModal /> : null}
      {pressModalOpen ? (
        <PressConferenceModal
          conferenceId={pressModalConferenceId}
          onClose={closePressModal}
        />
      ) : null}
      {holidayModalOpen && activeSaveId ? (
        <HolidayModal
          saveId={activeSaveId}
          currentDate={currentDate}
          onClose={() => setHolidayModalOpen(false)}
          onCompleted={async () => {
            setHolidayModalOpen(false);
            await Promise.all([
              refreshDashboard(activeSaveId),
              loadInbox(),
              loadSavesAndPacks(),
              activeTab === 'competitions' ? loadCompetitions() : Promise.resolve(),
              activeTab === 'squad' || activeTab === 'tactics'
                ? loadSquad()
                : Promise.resolve(),
            ]);
          }}
        />
      ) : null}
      {dashboard?.managerPerformance?.status === 'SACKED' && activeTab !== 'jobs' ? (
        <SackedModal />
      ) : null}
    </AppShell>
  );
}
export default App;

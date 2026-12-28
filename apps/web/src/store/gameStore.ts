import { create } from 'zustand';
import type {
  AgreedPlayingTime,
  Club,
  ContractNegotiation,
  ContractNegotiationType,
  InboxMessage,
  League,
  Nation,
  Player,
  PlayerConcern,
  PlayerPromise,
  Tactic,
  TransferOffer,
  TransferOfferType,
} from '@fm-web/engine';
import {
  apiClient,
  ApiError,
  type ApiPlayerProfile,
  type CompetitionDetailsResponse,
  type CreateTransferOfferPayload,
  type CreateTransferOfferResponse,
  type DashboardPayload,
  type EnrichedTransferOffer,
  type ExerciseLoanBuyOptionResponse,
  type FinancesSummaryResponse,
  type PackMeta,
  type PackUploadResponse,
  type RecallLoanResponse,
  type RespondTransferOfferPayload,
  type RespondTransferOfferResponse,
  type SaveSummary,
  type StartContractNegotiationPayload,
  type SubmitContractOfferPayload,
  type SubmitContractOfferResponse,
  type TakeManagerJobResponse,
  type TransfersHubResponse,
  type UpdateBudgetSplitResponse,
  type UpdatePlayerTransferStatusPayload,
  type UpdatePlayerTransferStatusResponse,
  type WithdrawContractNegotiationResponse,
} from '../api/client.js';

export type NavTab =
  | 'inbox'
  | 'squad'
  | 'tactics'
  | 'dynamics'
  | 'transfers'
  | 'scouting'
  | 'staff'
  | 'training'
  | 'medical'
  | 'academy'
  | 'board'
  | 'finances'
  | 'jobs'
  | 'competitions'
  | 'match'
  | 'data-guide';

export interface TransferModalTarget {
  player?: Player | null;
  playerId?: string;
  offerId?: string | null;
  offer?: EnrichedTransferOffer | TransferOffer | null;
  initialOfferType?: TransferOfferType;
  suggestedFeeUsd?: number;
}

export interface ContractModalTarget {
  playerId: string;
  player?: Player | null;
  negotiationType: ContractNegotiationType;
  linkedOfferId?: string | null;
  linkedLoanId?: string | null;
  negotiationId?: string | null;
  negotiation?: ContractNegotiation | null;
}

function isPlayerObject(value: Player | TransferModalTarget): value is Player {
  return (
    typeof value === 'object' &&
    value !== null &&
    'primaryPosition' in value &&
    'id' in value &&
    typeof value.id === 'string' &&
    !('offerId' in value) &&
    !('player' in value) &&
    !('playerId' in value)
  );
}

const ACTIVE_SAVE_KEY = 'fm-web:activeSaveId';

function readStoredSaveId(): string | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    return window.localStorage.getItem(ACTIVE_SAVE_KEY);
  } catch {
    return null;
  }
}

function writeStoredSaveId(saveId: string | null): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    if (saveId) {
      window.localStorage.setItem(ACTIVE_SAVE_KEY, saveId);
    } else {
      window.localStorage.removeItem(ACTIVE_SAVE_KEY);
    }
  } catch {
    // Ignore storage quota / private mode errors
  }
}

export interface AuthState {
  loading: boolean;
  needsSetup: boolean;
  authenticated: boolean;
  username: string | null;
  currency: 'USD';
  language: 'EN';
  error: string | null;
  retryAfterSeconds: number | null;
}

export interface GameStoreState {
  auth: AuthState;
  saves: SaveSummary[];
  packs: PackMeta[];
  activeSaveId: string | null;
  showSaveManager: boolean;
  activeTab: NavTab;

  dashboard: DashboardPayload | null;
  dashboardLoading: boolean;
  inboxMessages: InboxMessage[];
  inboxLoading: boolean;
  unreadInboxCount: number;
  unreadMandatoryCount: number;

  competitionsNations: Nation[];
  competitionsLeagues: League[];
  selectedLeagueId: string | null;
  competitionDetails: CompetitionDetailsResponse | null;
  competitionsLoading: boolean;

  squadPlayers: Player[];
  squadClub: Club | null;
  squadTactic: Tactic | null;
  squadLoading: boolean;
  selectedPlayerId: string | null;
  selectedPlayerProfile: ApiPlayerProfile | null;
  selectedPlayerClub: Club | null;
  selectedPlayerConcerns: PlayerConcern[];
  selectedPlayerPromises: PlayerPromise[];
  playerProfileLoading: boolean;
  tacticSaving: boolean;

  pressModalOpen: boolean;
  pressModalConferenceId: string | null;

  transfersHub: TransfersHubResponse | null;
  transfersHubLoading: boolean;
  financesSummary: FinancesSummaryResponse | null;
  financesLoading: boolean;
  shortlistIds: string[];
  transferModalTarget: TransferModalTarget | null;
  contractModalTarget: ContractModalTarget | null;
  transferActionLoading: boolean;

  isContinuing: boolean;
  checkpointSaving: boolean;
  statusBanner: { kind: 'info' | 'success' | 'warning' | 'error'; text: string } | null;

  clearStatusBanner: () => void;
  setActiveTab: (tab: NavTab) => void;
  openSaveManager: () => void;
  closeSaveManager: () => void;

  checkAuth: () => Promise<void>;
  setupAccount: (username: string, password: string, rememberMe: boolean) => Promise<boolean>;
  login: (username: string, password: string, rememberMe: boolean) => Promise<boolean>;
  logout: () => Promise<void>;

  loadSavesAndPacks: () => Promise<void>;
  selectSave: (saveId: string) => Promise<void>;
  createSave: (input: {
    name: string;
    managerName: string;
    clubSlotKey: string;
    packId: string | null;
    seasonYear?: number;
    revealAttributes?: boolean;
  }) => Promise<SaveSummary | null>;
  deleteSave: (saveId: string) => Promise<void>;
  importSave: (file: File, name?: string) => Promise<SaveSummary | null>;

  uploadPack: (formData: FormData) => Promise<PackUploadResponse>;
  syncKagglePack: (body: {
    datasetSlug: string;
    name?: string;
    seasonYear?: number;
    csvFileName?: string;
  }) => Promise<PackUploadResponse>;
  syncUrlPack: (body: {
    url: string;
    name?: string;
    seasonYear?: number;
    csvFileName?: string;
  }) => Promise<PackUploadResponse>;
  deletePack: (packId: string) => Promise<boolean>;

  refreshDashboard: (saveId?: string) => Promise<void>;
  loadInbox: (filter?: { category?: string; unreadOnly?: boolean }) => Promise<void>;
  markInboxRead: (msgId: string) => Promise<void>;

  loadCompetitions: () => Promise<void>;
  selectLeague: (leagueId: string) => Promise<void>;

  loadSquad: (clubId?: string) => Promise<void>;
  selectPlayer: (playerId: string | null) => Promise<void>;
  saveTactic: (tactic: Tactic) => Promise<Tactic | null>;

  openTransferModal: (target: Player | TransferModalTarget) => void;
  closeTransferModal: () => void;
  openContractModal: (input: ContractModalTarget) => void;
  closeContractModal: () => void;
  openPressModal: (conferenceId?: string | null) => void;
  closePressModal: () => void;
  completeClubSwitch: (newClubName: string) => Promise<void>;

  loadTransfersHub: (options?: { silent?: boolean }) => Promise<TransfersHubResponse | null>;
  loadFinances: (options?: { silent?: boolean }) => Promise<FinancesSummaryResponse | null>;
  createTransferOffer: (
    payload: CreateTransferOfferPayload,
  ) => Promise<CreateTransferOfferResponse | null>;
  respondTransferOffer: (
    offerId: string,
    payload: RespondTransferOfferPayload,
  ) => Promise<RespondTransferOfferResponse | null>;
  updatePlayerTransferStatus: (
    playerId: string,
    payload: UpdatePlayerTransferStatusPayload,
  ) => Promise<UpdatePlayerTransferStatusResponse | null>;
  exerciseLoanBuyOption: (
    loanId: string,
    proposedPlayingTime?: AgreedPlayingTime,
  ) => Promise<ExerciseLoanBuyOptionResponse | null>;
  recallLoan: (loanId: string) => Promise<RecallLoanResponse | null>;
  addShortlist: (playerId: string) => Promise<boolean>;
  removeShortlist: (playerId: string) => Promise<boolean>;
  toggleShortlist: (playerId: string) => Promise<boolean>;
  startContractNegotiation: (
    payload: StartContractNegotiationPayload,
  ) => Promise<ContractNegotiation | null>;
  submitContractOffer: (
    negotiationId: string,
    payload: SubmitContractOfferPayload,
  ) => Promise<SubmitContractOfferResponse | null>;
  withdrawContractNegotiation: (
    negotiationId: string,
  ) => Promise<WithdrawContractNegotiationResponse | null>;
  updateBudgetSplit: (transferBudgetUsd: number) => Promise<UpdateBudgetSplitResponse | null>;
  takeManagerJob: (clubId: string) => Promise<TakeManagerJobResponse | null>;

  continueGame: () => Promise<void>;
  completeMatchAndReturnToInbox: () => Promise<void>;
  createQuickCheckpoint: () => Promise<void>;
  restoreCheckpointAndRefresh: (saveId: string, cpId: string) => Promise<void>;

  resetForTests: () => void;
}

const initialAuthState: AuthState = {
  loading: true,
  needsSetup: false,
  authenticated: false,
  username: null,
  currency: 'USD',
  language: 'EN',
  error: null,
  retryAfterSeconds: null,
};

function handleSessionError(
  err: unknown,
  set: (partial: Partial<GameStoreState> | ((s: GameStoreState) => Partial<GameStoreState>)) => void,
): string {
  if (err instanceof ApiError && err.status === 401) {
    set((state) => ({
      auth: {
        ...state.auth,
        authenticated: false,
        username: null,
        error: 'Your session has expired. Please sign in again.',
      },
    }));
  }
  return err instanceof Error ? err.message : 'Unexpected error occurred.';
}

export const useGameStore = create<GameStoreState>((set, get) => ({
  auth: initialAuthState,
  saves: [],
  packs: [],
  activeSaveId: null,
  showSaveManager: false,
  activeTab: 'inbox',

  dashboard: null,
  dashboardLoading: false,
  inboxMessages: [],
  inboxLoading: false,
  unreadInboxCount: 0,
  unreadMandatoryCount: 0,

  competitionsNations: [],
  competitionsLeagues: [],
  selectedLeagueId: null,
  competitionDetails: null,
  competitionsLoading: false,

  squadPlayers: [],
  squadClub: null,
  squadTactic: null,
  squadLoading: false,
  selectedPlayerId: null,
  selectedPlayerProfile: null,
  selectedPlayerClub: null,
  selectedPlayerConcerns: [],
  selectedPlayerPromises: [],
  playerProfileLoading: false,
  tacticSaving: false,

  pressModalOpen: false,
  pressModalConferenceId: null,

  transfersHub: null,
  transfersHubLoading: false,
  financesSummary: null,
  financesLoading: false,
  shortlistIds: [],
  transferModalTarget: null,
  contractModalTarget: null,
  transferActionLoading: false,

  isContinuing: false,
  checkpointSaving: false,
  statusBanner: null,

  clearStatusBanner: () => set({ statusBanner: null }),

  setActiveTab: (tab) =>
    set({
      activeTab: tab,
      selectedPlayerId: null,
      selectedPlayerProfile: null,
      selectedPlayerClub: null,
      selectedPlayerConcerns: [],
      selectedPlayerPromises: [],
    }),

  openSaveManager: () => set({ showSaveManager: true }),

  closeSaveManager: () => {
    if (get().activeSaveId) {
      set({ showSaveManager: false });
    }
  },

  checkAuth: async () => {
    set((s) => ({ auth: { ...s.auth, loading: true, error: null, retryAfterSeconds: null } }));
    try {
      const status = await apiClient.getAuthStatus();
      set({
        auth: {
          loading: false,
          needsSetup: status.needsSetup,
          authenticated: status.authenticated,
          username: status.username,
          currency: status.currency,
          language: status.language,
          error: null,
          retryAfterSeconds: null,
        },
      });
      if (status.authenticated) {
        await get().loadSavesAndPacks();
        const storedSaveId = readStoredSaveId();
        const { saves } = get();
        if (storedSaveId && saves.some((s) => s.id === storedSaveId)) {
          await get().selectSave(storedSaveId);
        } else {
          set({ showSaveManager: true });
        }
      }
    } catch (err) {
      set((s) => ({
        auth: {
          ...s.auth,
          loading: false,
          error: err instanceof Error ? err.message : 'Unable to reach server.',
        },
      }));
    }
  },

  setupAccount: async (username, password, rememberMe) => {
    set((s) => ({ auth: { ...s.auth, error: null, retryAfterSeconds: null } }));
    try {
      const res = await apiClient.setupAccount({ username, password, rememberMe });
      set((s) => ({
        auth: {
          ...s.auth,
          loading: false,
          needsSetup: false,
          authenticated: res.authenticated,
          username: res.username,
          error: null,
          retryAfterSeconds: null,
        },
        showSaveManager: true,
      }));
      await get().loadSavesAndPacks();
      return true;
    } catch (err) {
      const apiErr = err instanceof ApiError ? err : null;
      set((s) => ({
        auth: {
          ...s.auth,
          error: apiErr?.message ?? 'Account setup failed.',
          retryAfterSeconds: apiErr?.retryAfterSeconds ?? null,
        },
      }));
      return false;
    }
  },

  login: async (username, password, rememberMe) => {
    set((s) => ({ auth: { ...s.auth, error: null, retryAfterSeconds: null } }));
    try {
      const res = await apiClient.login({ username, password, rememberMe });
      set((s) => ({
        auth: {
          ...s.auth,
          loading: false,
          needsSetup: false,
          authenticated: res.authenticated,
          username: res.username,
          error: null,
          retryAfterSeconds: null,
        },
      }));
      await get().loadSavesAndPacks();
      const storedSaveId = readStoredSaveId();
      const { saves } = get();
      if (storedSaveId && saves.some((s) => s.id === storedSaveId)) {
        await get().selectSave(storedSaveId);
      } else {
        set({ showSaveManager: true });
      }
      return true;
    } catch (err) {
      const apiErr = err instanceof ApiError ? err : null;
      set((s) => ({
        auth: {
          ...s.auth,
          error: apiErr?.message ?? 'Sign in failed.',
          retryAfterSeconds: apiErr?.retryAfterSeconds ?? null,
        },
      }));
      return false;
    }
  },

  logout: async () => {
    try {
      await apiClient.logout();
    } finally {
      writeStoredSaveId(null);
      set((s) => ({
        auth: {
          ...s.auth,
          authenticated: false,
          username: null,
          error: null,
          retryAfterSeconds: null,
        },
        activeSaveId: null,
        showSaveManager: false,
        dashboard: null,
        inboxMessages: [],
        competitionsNations: [],
        competitionsLeagues: [],
        selectedLeagueId: null,
        competitionDetails: null,
        squadPlayers: [],
        squadClub: null,
        squadTactic: null,
        squadLoading: false,
        selectedPlayerId: null,
        selectedPlayerProfile: null,
        selectedPlayerClub: null,
        playerProfileLoading: false,
        tacticSaving: false,
        transfersHub: null,
        transfersHubLoading: false,
        financesSummary: null,
        financesLoading: false,
        shortlistIds: [],
        transferModalTarget: null,
        contractModalTarget: null,
        transferActionLoading: false,
        statusBanner: null,
      }));
    }
  },

  loadSavesAndPacks: async () => {
    try {
      const [savesRes, packsRes] = await Promise.all([apiClient.listSaves(), apiClient.listPacks()]);
      set({ saves: savesRes.saves, packs: packsRes.packs });
    } catch (err) {
      const msg = handleSessionError(err, set);
      set({ statusBanner: { kind: 'error', text: msg } });
    }
  },

  selectSave: async (saveId) => {
    writeStoredSaveId(saveId);
    set({
      activeSaveId: saveId,
      showSaveManager: false,
      activeTab: 'inbox',
      dashboardLoading: true,
      selectedLeagueId: null,
      competitionDetails: null,
      squadPlayers: [],
      squadClub: null,
      squadTactic: null,
      selectedPlayerId: null,
      selectedPlayerProfile: null,
      selectedPlayerClub: null,
      transfersHub: null,
      financesSummary: null,
      shortlistIds: [],
      transferModalTarget: null,
      contractModalTarget: null,
      statusBanner: null,
    });
    await Promise.all([get().refreshDashboard(saveId), get().loadInbox()]);
  },

  createSave: async (input) => {
    try {
      const res = await apiClient.createSave(input);
      await get().loadSavesAndPacks();
      await get().selectSave(res.saveId);
      return res.save;
    } catch (err) {
      const msg = handleSessionError(err, set);
      set({ statusBanner: { kind: 'error', text: msg } });
      return null;
    }
  },

  importSave: async (file, name) => {
    try {
      const res = await apiClient.importSave(file, name);
      await get().loadSavesAndPacks();
      set({
        statusBanner: {
          kind: 'success',
          text: `Imported save "${res.save.name}" (${res.save.clubName} · ${res.save.currentDate}).`,
        },
      });
      return res.save;
    } catch (err) {
      const msg = handleSessionError(err, set);
      set({ statusBanner: { kind: 'error', text: msg } });
      return null;
    }
  },

  deleteSave: async (saveId) => {
    try {
      await apiClient.deleteSave(saveId);
      const isCurrent = get().activeSaveId === saveId;
      if (isCurrent) {
        writeStoredSaveId(null);
      }
      set((s) => ({
        saves: s.saves.filter((item) => item.id !== saveId),
        activeSaveId: isCurrent ? null : s.activeSaveId,
        dashboard: isCurrent ? null : s.dashboard,
        squadPlayers: isCurrent ? [] : s.squadPlayers,
        squadClub: isCurrent ? null : s.squadClub,
        squadTactic: isCurrent ? null : s.squadTactic,
        selectedPlayerId: isCurrent ? null : s.selectedPlayerId,
        selectedPlayerProfile: isCurrent ? null : s.selectedPlayerProfile,
        selectedPlayerClub: isCurrent ? null : s.selectedPlayerClub,
        transfersHub: isCurrent ? null : s.transfersHub,
        financesSummary: isCurrent ? null : s.financesSummary,
        shortlistIds: isCurrent ? [] : s.shortlistIds,
        transferModalTarget: isCurrent ? null : s.transferModalTarget,
        contractModalTarget: isCurrent ? null : s.contractModalTarget,
        showSaveManager: isCurrent ? true : s.showSaveManager,
        statusBanner: { kind: 'info', text: 'Career save deleted.' },
      }));
    } catch (err) {
      const msg = handleSessionError(err, set);
      set({ statusBanner: { kind: 'error', text: msg } });
    }
  },

  uploadPack: async (formData) => {
    const res = await apiClient.uploadPack(formData);
    set((s) => ({
      packs: [res.pack, ...s.packs.filter((p) => p.id !== res.pack.id)],
    }));
    return res;
  },

  syncKagglePack: async (body) => {
    const res = await apiClient.syncKagglePack(body);
    set((s) => ({
      packs: [res.pack, ...s.packs.filter((p) => p.id !== res.pack.id)],
    }));
    return res;
  },

  syncUrlPack: async (body) => {
    const res = await apiClient.syncUrlPack(body);
    set((s) => ({
      packs: [res.pack, ...s.packs.filter((p) => p.id !== res.pack.id)],
    }));
    return res;
  },

  deletePack: async (packId) => {
    try {
      await apiClient.deletePack(packId);
      set((s) => ({
        packs: s.packs.filter((p) => p.id !== packId),
        statusBanner: { kind: 'info', text: 'Database pack removed.' },
      }));
      return true;
    } catch (err) {
      const msg = handleSessionError(err, set);
      set({ statusBanner: { kind: 'error', text: msg } });
      return false;
    }
  },

  refreshDashboard: async (explicitSaveId) => {
    const saveId = explicitSaveId ?? get().activeSaveId;
    if (!saveId) return;
    set({ dashboardLoading: true });
    try {
      const dash = await apiClient.getDashboard(saveId);
      set({
        dashboard: dash,
        dashboardLoading: false,
        unreadInboxCount: dash.unreadInboxCount,
        unreadMandatoryCount: dash.unreadMandatoryCount,
      });
    } catch (err) {
      const msg = handleSessionError(err, set);
      set({
        dashboardLoading: false,
        statusBanner: { kind: 'error', text: msg },
      });
    }
  },

  loadInbox: async (filter) => {
    const saveId = get().activeSaveId;
    if (!saveId) return;
    set({ inboxLoading: true });
    try {
      const res = await apiClient.getInbox(saveId, filter);
      set({
        inboxMessages: res.messages,
        unreadInboxCount: res.unreadCount,
        unreadMandatoryCount: res.unreadMandatoryCount,
        inboxLoading: false,
      });
    } catch (err) {
      const msg = handleSessionError(err, set);
      set({
        inboxLoading: false,
        statusBanner: { kind: 'error', text: msg },
      });
    }
  },

  markInboxRead: async (msgId) => {
    const saveId = get().activeSaveId;
    if (!saveId) return;
    try {
      const res = await apiClient.markInboxRead(saveId, msgId);
      set((s) => ({
        inboxMessages: s.inboxMessages.map((m) => (m.id === msgId ? res.message : m)),
        unreadInboxCount: res.unreadCount,
        unreadMandatoryCount: res.unreadMandatoryCount,
        dashboard: s.dashboard
          ? {
              ...s.dashboard,
              unreadInboxCount: res.unreadCount,
              unreadMandatoryCount: res.unreadMandatoryCount,
            }
          : null,
      }));
    } catch (err) {
      const msg = handleSessionError(err, set);
      set({ statusBanner: { kind: 'error', text: msg } });
    }
  },

  loadCompetitions: async () => {
    const saveId = get().activeSaveId;
    if (!saveId) return;
    set({ competitionsLoading: true });
    try {
      const list = await apiClient.getCompetitions(saveId);
      const targetLeagueId =
        get().selectedLeagueId && list.leagues.some((l) => l.id === get().selectedLeagueId)
          ? get().selectedLeagueId!
          : (list.userLeagueId ?? list.leagues[0]?.id ?? null);

      set({
        competitionsNations: list.nations,
        competitionsLeagues: list.leagues,
        selectedLeagueId: targetLeagueId,
      });

      if (targetLeagueId) {
        const details = await apiClient.getCompetitionDetails(saveId, targetLeagueId);
        set({ competitionDetails: details, competitionsLoading: false });
      } else {
        set({ competitionDetails: null, competitionsLoading: false });
      }
    } catch (err) {
      const msg = handleSessionError(err, set);
      set({
        competitionsLoading: false,
        statusBanner: { kind: 'error', text: msg },
      });
    }
  },

  selectLeague: async (leagueId) => {
    const saveId = get().activeSaveId;
    if (!saveId) return;
    set({ selectedLeagueId: leagueId, competitionsLoading: true });
    try {
      const details = await apiClient.getCompetitionDetails(saveId, leagueId);
      set({ competitionDetails: details, competitionsLoading: false });
    } catch (err) {
      const msg = handleSessionError(err, set);
      set({
        competitionsLoading: false,
        statusBanner: { kind: 'error', text: msg },
      });
    }
  },

  loadSquad: async (clubId) => {
    const saveId = get().activeSaveId;
    if (!saveId) return;
    set({ squadLoading: true });
    try {
      const res = await apiClient.getSquad(saveId, clubId);
      const isUserClub = !clubId || res.clubId === get().dashboard?.club.id;
      set((s) => {
        const refreshedProfile = s.selectedPlayerId
          ? res.players.find((p) => p.id === s.selectedPlayerId)
          : undefined;
        return {
          squadPlayers: res.players,
          squadClub: res.club,
          squadTactic: res.tactic,
          squadLoading: false,
          selectedPlayerProfile: refreshedProfile ?? s.selectedPlayerProfile,
          selectedPlayerClub: refreshedProfile ? res.club : s.selectedPlayerClub,
          dashboard:
            isUserClub && s.dashboard
              ? {
                  ...s.dashboard,
                  tactic: res.tactic,
                }
              : s.dashboard,
        };
      });
    } catch (err) {
      const msg = handleSessionError(err, set);
      set({
        squadLoading: false,
        statusBanner: { kind: 'error', text: msg },
      });
    }
  },

  selectPlayer: async (playerId) => {
    if (!playerId) {
      set({
        selectedPlayerId: null,
        selectedPlayerProfile: null,
        selectedPlayerClub: null,
        selectedPlayerConcerns: [],
        selectedPlayerPromises: [],
        playerProfileLoading: false,
      });
      return;
    }

    const cached = get().squadPlayers.find((p) => p.id === playerId) ?? null;
    const cachedClub = get().squadClub ?? get().dashboard?.club ?? null;
    if (cached) {
      set({
        selectedPlayerId: playerId,
        selectedPlayerProfile: cached,
        selectedPlayerClub: cachedClub,
        selectedPlayerConcerns: [],
        selectedPlayerPromises: [],
        playerProfileLoading: false,
      });
      const saveId = get().activeSaveId;
      if (saveId && cached.clubId === get().dashboard?.club.id) {
        void apiClient.getPlayerProfile(saveId, playerId).then((res) => {
          if (get().selectedPlayerId === playerId) {
            set({
              selectedPlayerConcerns: res.concerns ?? [],
              selectedPlayerPromises: res.promises ?? [],
            });
          }
        }).catch(() => {});
      }
      return;
    }

    const saveId = get().activeSaveId;
    if (!saveId) return;
    set({ selectedPlayerId: playerId, playerProfileLoading: true });
    try {
      const res = await apiClient.getPlayerProfile(saveId, playerId);
      set({
        selectedPlayerProfile: res.player,
        selectedPlayerClub: res.club,
        selectedPlayerConcerns: res.concerns ?? [],
        selectedPlayerPromises: res.promises ?? [],
        playerProfileLoading: false,
      });
    } catch (err) {
      const msg = handleSessionError(err, set);
      set({
        playerProfileLoading: false,
        statusBanner: { kind: 'error', text: msg },
      });
    }
  },

  saveTactic: async (tactic) => {
    const saveId = get().activeSaveId;
    if (!saveId) return null;
    set({ tacticSaving: true });
    try {
      const res = await apiClient.saveTactics(saveId, tactic);
      set((s) => ({
        squadTactic: res.tactic,
        tacticSaving: false,
        dashboard: s.dashboard ? { ...s.dashboard, tactic: res.tactic } : null,
        statusBanner: {
          kind: 'success',
          text: `Tactics saved (${res.tactic.formation} · ${res.tactic.mentality.replace(/_/g, ' ')}).`,
        },
      }));
      return res.tactic;
    } catch (err) {
      const msg = handleSessionError(err, set);
      set({
        tacticSaving: false,
        statusBanner: { kind: 'error', text: msg },
      });
      return null;
    }
  },

  openTransferModal: (target) => {
    const normalized: TransferModalTarget = isPlayerObject(target)
      ? { player: target, playerId: target.id }
      : {
          ...target,
          playerId: target.playerId ?? target.player?.id,
        };
    set({ transferModalTarget: normalized });
  },

  closeTransferModal: () => set({ transferModalTarget: null }),

  openContractModal: (input) => set({ contractModalTarget: input }),

  closeContractModal: () => set({ contractModalTarget: null }),

  openPressModal: (conferenceId = null) =>
    set({ pressModalOpen: true, pressModalConferenceId: conferenceId }),

  closePressModal: () =>
    set({ pressModalOpen: false, pressModalConferenceId: null }),

  completeClubSwitch: async (newClubName) => {
    const saveId = get().activeSaveId;
    set({
      activeTab: 'inbox',
      selectedPlayerId: null,
      selectedPlayerProfile: null,
      selectedPlayerClub: null,
      selectedPlayerConcerns: [],
      selectedPlayerPromises: [],
      squadPlayers: [],
      squadClub: null,
      squadTactic: null,
      transfersHub: null,
      financesSummary: null,
      selectedLeagueId: null,
      competitionDetails: null,
      shortlistIds: [],
      transferModalTarget: null,
      contractModalTarget: null,
      pressModalOpen: false,
      pressModalConferenceId: null,
      statusBanner: {
        kind: 'success',
        text: `Appointed new manager of ${newClubName}!`,
      },
    });
    if (!saveId) return;
    await Promise.all([
      get().loadSavesAndPacks(),
      get().refreshDashboard(saveId),
      get().loadInbox(),
    ]);
  },

  loadTransfersHub: async (options) => {
    const saveId = get().activeSaveId;
    if (!saveId) return null;
    if (!options?.silent) {
      set({ transfersHubLoading: true });
    }
    try {
      const hub = await apiClient.getTransfersHub(saveId);
      set((s) => ({
        transfersHub: hub,
        transfersHubLoading: false,
        shortlistIds: hub.shortlist.map((entry) => entry.playerId),
        dashboard: s.dashboard
          ? {
              ...s.dashboard,
              activeTransferAlertsCount: hub.activeTransferAlertsCount,
              transferWindow: hub.transferWindow,
              ffpStatus: hub.ffp,
            }
          : null,
      }));
      return hub;
    } catch (err) {
      if (!options?.silent) {
        const msg = handleSessionError(err, set);
        set({
          transfersHubLoading: false,
          statusBanner: { kind: 'error', text: msg },
        });
      } else {
        set({ transfersHubLoading: false });
      }
      return null;
    }
  },

  loadFinances: async (options) => {
    const saveId = get().activeSaveId;
    if (!saveId) return null;
    if (!options?.silent) {
      set({ financesLoading: true });
    }
    try {
      const summary = await apiClient.getFinances(saveId);
      set((s) => ({
        financesSummary: summary,
        financesLoading: false,
        dashboard: s.dashboard
          ? {
              ...s.dashboard,
              ffpStatus: summary.ffp,
              managerPerformance: summary.managerPerformance,
              availableTakeoverClubs: summary.availableTakeoverClubs,
              club: {
                ...s.dashboard.club,
                balanceUsd: summary.balanceUsd,
                transferBudgetUsd: summary.transferBudgetUsd,
                wageBudgetWeeklyUsd: summary.wageBudgetWeeklyUsd,
              },
            }
          : null,
      }));
      return summary;
    } catch (err) {
      if (!options?.silent) {
        const msg = handleSessionError(err, set);
        set({
          financesLoading: false,
          statusBanner: { kind: 'error', text: msg },
        });
      } else {
        set({ financesLoading: false });
      }
      return null;
    }
  },

  createTransferOffer: async (payload) => {
    const saveId = get().activeSaveId;
    if (!saveId) return null;
    set({ transferActionLoading: true });
    try {
      const res = await apiClient.createTransferOffer(saveId, payload);
      set({
        transferActionLoading: false,
        statusBanner: {
          kind:
            res.offer.status === 'CONTRACT_STAGE' ||
            res.offer.status === 'ACCEPTED' ||
            res.immediateLoanAccepted
              ? 'success'
              : res.offer.status === 'REJECTED' || res.offer.status === 'WALKED_AWAY'
                ? 'warning'
                : 'info',
          text: res.immediateLoanAccepted
            ? 'Loan offer accepted and activated.'
            : res.offer.status === 'CONTRACT_STAGE'
              ? 'Transfer offer accepted! Proceed to contract negotiations with the player.'
              : res.offer.status === 'COUNTERED'
                ? 'Selling club responded with a counter-offer.'
                : res.offer.status === 'REJECTED' || res.offer.status === 'WALKED_AWAY'
                  ? 'Transfer offer was rejected by the selling club.'
                  : 'Transfer offer submitted.',
        },
      });
      await Promise.all([
        get().refreshDashboard(saveId),
        get().loadInbox(),
        get().loadTransfersHub({ silent: true }),
      ]);
      if (res.completedLoan && get().squadPlayers.length > 0) {
        await get().loadSquad();
      }
      return res;
    } catch (err) {
      const msg = handleSessionError(err, set);
      set({
        transferActionLoading: false,
        statusBanner: { kind: 'error', text: msg },
      });
      return null;
    }
  },

  respondTransferOffer: async (offerId, payload) => {
    const saveId = get().activeSaveId;
    if (!saveId) return null;
    set({ transferActionLoading: true });
    try {
      const res = await apiClient.respondTransferOffer(saveId, offerId, payload);
      const statusText =
        payload.action === 'ACCEPT'
          ? res.offer.status === 'CONTRACT_STAGE'
            ? 'Offer accepted — proceed to contract talks.'
            : 'Transfer offer accepted.'
          : payload.action === 'REJECT'
            ? 'Transfer offer rejected.'
            : payload.action === 'DEFER'
              ? 'Transfer offer deferred.'
              : payload.action === 'WITHDRAW'
                ? 'Transfer offer withdrawn.'
                : res.offer.status === 'CONTRACT_STAGE' || res.offer.status === 'ACCEPTED'
                  ? 'Counter-offer accepted!'
                  : res.offer.status === 'COUNTERED'
                    ? 'Club responded with a new counter-offer.'
                    : res.offer.status === 'WALKED_AWAY'
                      ? 'Negotiations broke down.'
                      : 'Counter-offer sent.';

      set({
        transferActionLoading: false,
        statusBanner: {
          kind:
            res.offer.status === 'WALKED_AWAY'
              ? 'warning'
              : payload.action === 'ACCEPT' ||
                  res.offer.status === 'CONTRACT_STAGE' ||
                  res.offer.status === 'ACCEPTED'
                ? 'success'
                : 'info',
          text: statusText,
        },
      });

      await Promise.all([
        get().refreshDashboard(saveId),
        get().loadInbox(),
        get().loadTransfersHub({ silent: true }),
      ]);
      if ((res.completedTransfer || res.completedLoan) && get().squadPlayers.length > 0) {
        await get().loadSquad();
      }
      if (res.completedTransfer && get().financesSummary) {
        await get().loadFinances({ silent: true });
      }
      return res;
    } catch (err) {
      const msg = handleSessionError(err, set);
      set({
        transferActionLoading: false,
        statusBanner: { kind: 'error', text: msg },
      });
      return null;
    }
  },

  updatePlayerTransferStatus: async (playerId, payload) => {
    const saveId = get().activeSaveId;
    if (!saveId) return null;
    set({ transferActionLoading: true });
    try {
      const res = await apiClient.updatePlayerTransferStatus(saveId, playerId, payload);
      set((s) => ({
        transferActionLoading: false,
        squadPlayers: s.squadPlayers.map((p) => (p.id === playerId ? res.player : p)),
        selectedPlayerProfile:
          s.selectedPlayerProfile?.id === playerId ? res.player : s.selectedPlayerProfile,
        statusBanner: {
          kind: 'success',
          text: payload.offerToClubs
            ? res.generatedOffers.length > 0
              ? `Offered ${res.player.shortName} to clubs — ${res.generatedOffers.length} offer${res.generatedOffers.length === 1 ? '' : 's'} received!`
              : `Offered ${res.player.shortName} to clubs (no immediate bids received).`
            : `Updated transfer status for ${res.player.shortName}.`,
        },
      }));
      if (payload.offerToClubs || res.generatedOffers.length > 0) {
        await Promise.all([
          get().refreshDashboard(saveId),
          get().loadInbox(),
          get().loadTransfersHub({ silent: true }),
        ]);
      }
      return res;
    } catch (err) {
      const msg = handleSessionError(err, set);
      set({
        transferActionLoading: false,
        statusBanner: { kind: 'error', text: msg },
      });
      return null;
    }
  },

  exerciseLoanBuyOption: async (loanId, proposedPlayingTime) => {
    const saveId = get().activeSaveId;
    if (!saveId) return null;
    set({ transferActionLoading: true });
    try {
      const res = await apiClient.exerciseLoanBuyOption(
        saveId,
        loanId,
        proposedPlayingTime ? { proposedPlayingTime } : undefined,
      );
      set({
        transferActionLoading: false,
        contractModalTarget: {
          playerId: res.loan.playerId,
          negotiationType: 'TRANSFER',
          linkedLoanId: res.loan.id,
          negotiationId: res.negotiation.id,
          negotiation: res.negotiation,
        },
        statusBanner: {
          kind: 'info',
          text: 'Loan buy option triggered — negotiate personal terms with the player.',
        },
      });
      await Promise.all([
        get().refreshDashboard(saveId),
        get().loadTransfersHub({ silent: true }),
      ]);
      return res;
    } catch (err) {
      const msg = handleSessionError(err, set);
      set({
        transferActionLoading: false,
        statusBanner: { kind: 'error', text: msg },
      });
      return null;
    }
  },

  recallLoan: async (loanId) => {
    const saveId = get().activeSaveId;
    if (!saveId) return null;
    set({ transferActionLoading: true });
    try {
      const res = await apiClient.recallLoan(saveId, loanId);
      set({
        transferActionLoading: false,
        statusBanner: { kind: 'success', text: 'Player recalled from loan.' },
      });
      await Promise.all([
        get().refreshDashboard(saveId),
        get().loadTransfersHub({ silent: true }),
      ]);
      if (get().squadPlayers.length > 0) {
        await get().loadSquad();
      }
      return res;
    } catch (err) {
      const msg = handleSessionError(err, set);
      set({
        transferActionLoading: false,
        statusBanner: { kind: 'error', text: msg },
      });
      return null;
    }
  },

  addShortlist: async (playerId) => {
    const saveId = get().activeSaveId;
    if (!saveId) return false;
    try {
      await apiClient.addShortlist(saveId, playerId);
      set((s) => ({
        shortlistIds: s.shortlistIds.includes(playerId)
          ? s.shortlistIds
          : [...s.shortlistIds, playerId],
        statusBanner: { kind: 'info', text: 'Added player to transfer shortlist.' },
      }));
      if (get().transfersHub) {
        await get().loadTransfersHub({ silent: true });
      }
      return true;
    } catch (err) {
      const msg = handleSessionError(err, set);
      set({ statusBanner: { kind: 'error', text: msg } });
      return false;
    }
  },

  removeShortlist: async (playerId) => {
    const saveId = get().activeSaveId;
    if (!saveId) return false;
    try {
      await apiClient.removeShortlist(saveId, playerId);
      set((s) => ({
        shortlistIds: s.shortlistIds.filter((id) => id !== playerId),
        statusBanner: { kind: 'info', text: 'Removed player from transfer shortlist.' },
      }));
      if (get().transfersHub) {
        await get().loadTransfersHub({ silent: true });
      }
      return true;
    } catch (err) {
      const msg = handleSessionError(err, set);
      set({ statusBanner: { kind: 'error', text: msg } });
      return false;
    }
  },

  toggleShortlist: async (playerId) => {
    if (get().shortlistIds.includes(playerId)) {
      return get().removeShortlist(playerId);
    }
    return get().addShortlist(playerId);
  },

  startContractNegotiation: async (payload) => {
    const saveId = get().activeSaveId;
    if (!saveId) return null;
    set({ transferActionLoading: true });
    try {
      const res = await apiClient.startContractNegotiation(saveId, payload);
      set({ transferActionLoading: false });
      await Promise.all([
        get().refreshDashboard(saveId),
        get().loadTransfersHub({ silent: true }),
      ]);
      return res.negotiation;
    } catch (err) {
      const msg = handleSessionError(err, set);
      set({
        transferActionLoading: false,
        statusBanner: { kind: 'error', text: msg },
      });
      return null;
    }
  },

  submitContractOffer: async (negotiationId, payload) => {
    const saveId = get().activeSaveId;
    if (!saveId) return null;
    set({ transferActionLoading: true });
    try {
      const res = await apiClient.submitContractOffer(saveId, negotiationId, payload);
      set((s) => ({
        transferActionLoading: false,
        squadPlayers:
          res.player && s.squadPlayers.some((p) => p.id === res.player!.id)
            ? s.squadPlayers.map((p) => (p.id === res.player!.id ? res.player! : p))
            : s.squadPlayers,
        selectedPlayerProfile:
          res.player && s.selectedPlayerProfile?.id === res.player.id
            ? res.player
            : s.selectedPlayerProfile,
        statusBanner: res.signed
          ? {
              kind: 'success',
              text: res.pendingTransfer
                ? `Contract agreed! Transfer scheduled for ${res.pendingTransfer.effectiveDate}.`
                : 'Contract signed and finalized!',
            }
          : res.negotiation.status === 'WALKED_AWAY'
            ? { kind: 'warning', text: 'Agent walked away from contract talks.' }
            : { kind: 'info', text: 'Agent responded with revised contract demands.' },
      }));
      await Promise.all([
        get().refreshDashboard(saveId),
        get().loadInbox(),
        get().loadTransfersHub({ silent: true }),
      ]);
      if (res.signed && get().squadPlayers.length > 0) {
        await get().loadSquad();
      }
      if (res.signed && get().financesSummary) {
        await get().loadFinances({ silent: true });
      }
      return res;
    } catch (err) {
      const msg = handleSessionError(err, set);
      set({
        transferActionLoading: false,
        statusBanner: { kind: 'error', text: msg },
      });
      return null;
    }
  },

  withdrawContractNegotiation: async (negotiationId) => {
    const saveId = get().activeSaveId;
    if (!saveId) return null;
    set({ transferActionLoading: true });
    try {
      const res = await apiClient.withdrawContractNegotiation(saveId, negotiationId);
      set({
        transferActionLoading: false,
        statusBanner: { kind: 'info', text: 'Withdrew from contract negotiations.' },
      });
      await Promise.all([
        get().refreshDashboard(saveId),
        get().loadTransfersHub({ silent: true }),
      ]);
      return res;
    } catch (err) {
      const msg = handleSessionError(err, set);
      set({
        transferActionLoading: false,
        statusBanner: { kind: 'error', text: msg },
      });
      return null;
    }
  },

  updateBudgetSplit: async (transferBudgetUsd) => {
    const saveId = get().activeSaveId;
    if (!saveId) return null;
    try {
      const res = await apiClient.updateBudgetSplit(saveId, transferBudgetUsd);
      set((s) => ({
        dashboard: s.dashboard
          ? {
              ...s.dashboard,
              club: res.club,
            }
          : null,
        statusBanner: { kind: 'success', text: 'Updated Transfer / Wage budget split.' },
      }));
      await Promise.all([
        get().loadFinances({ silent: true }),
        get().transfersHub ? get().loadTransfersHub({ silent: true }) : Promise.resolve(null),
      ]);
      return res;
    } catch (err) {
      const msg = handleSessionError(err, set);
      set({ statusBanner: { kind: 'error', text: msg } });
      return null;
    }
  },

  takeManagerJob: async (clubId) => {
    const saveId = get().activeSaveId;
    if (!saveId) return null;
    set({ transferActionLoading: true });
    try {
      const res = await apiClient.takeManagerJob(saveId, clubId);
      set({
        transferActionLoading: false,
        activeTab: 'inbox',
        selectedPlayerId: null,
        selectedPlayerProfile: null,
        selectedPlayerClub: null,
        squadPlayers: [],
        squadClub: null,
        squadTactic: null,
        transfersHub: null,
        financesSummary: null,
        shortlistIds: [],
        transferModalTarget: null,
        contractModalTarget: null,
        statusBanner: {
          kind: 'success',
          text: `Appointed new manager of ${res.club.name}!`,
        },
      });
      await Promise.all([
        get().loadSavesAndPacks(),
        get().refreshDashboard(saveId),
        get().loadInbox(),
      ]);
      return res;
    } catch (err) {
      const msg = handleSessionError(err, set);
      set({
        transferActionLoading: false,
        statusBanner: { kind: 'error', text: msg },
      });
      return null;
    }
  },

  continueGame: async () => {
    const saveId = get().activeSaveId;
    if (!saveId || get().isContinuing) return;

    const currentDash = get().dashboard;
    if (
      currentDash?.nextFixture &&
      currentDash.nextFixture.status === 'SCHEDULED' &&
      currentDash.nextFixture.date <= currentDash.currentDate
    ) {
      set({
        activeTab: 'match',
        statusBanner: {
          kind: 'info',
          text: `Matchday ready: ${currentDash.nextFixture.homeClubName} vs ${currentDash.nextFixture.awayClubName}`,
        },
      });
      return;
    }

    set({ isContinuing: true, statusBanner: null });
    try {
      const res = await apiClient.continueGame(saveId, 7);
      await Promise.all([get().refreshDashboard(saveId), get().loadInbox()]);

      if (get().activeTab === 'competitions' && get().selectedLeagueId) {
        await get().selectLeague(get().selectedLeagueId!);
      }
      if (get().activeTab === 'transfers') {
        await get().loadTransfersHub({ silent: true });
      } else {
        set({ transfersHub: null });
      }
      if (get().activeTab === 'finances') {
        await get().loadFinances({ silent: true });
      } else {
        set({ financesSummary: null });
      }
      if (get().activeTab === 'squad' || get().activeTab === 'tactics') {
        await get().loadSquad();
      } else {
        set({
          squadPlayers: [],
          squadTactic: null,
          selectedPlayerId: null,
          selectedPlayerProfile: null,
        });
      }

      if (res.stopReason === 'SACKED') {
        set({
          isContinuing: false,
          statusBanner: {
            kind: 'error',
            text:
              res.managerState?.sackReason ??
              'The Board has relieved you of your duties. Choose a new club to continue your career.',
          },
        });
      } else if (res.rolledOver) {
        set({
          isContinuing: false,
          statusBanner: {
            kind: 'success',
            text: `Season ${res.seasonYear}/${String(res.seasonYear + 1).slice(-2)} initialized.`,
          },
        });
      } else if (res.stopReason === 'SEASON_COMPLETE') {
        set({
          isContinuing: false,
          activeTab: 'inbox',
          statusBanner: {
            kind: 'success',
            text: `Season ${res.seasonYear}/${String(res.seasonYear + 1).slice(-2)} complete! Review standings and continue to roll over.`,
          },
        });
      } else if (res.stopReason === 'MANDATORY_INBOX') {
        set({
          isContinuing: false,
          activeTab: 'inbox',
          statusBanner: {
            kind: 'warning',
            text: 'Mandatory inbox item requires your attention before continuing.',
          },
        });
      } else if (res.stopReason === 'USER_MATCH') {
        set({
          isContinuing: false,
          statusBanner: {
            kind: 'info',
            text: res.nextFixture
              ? `Matchday reached: ${res.nextFixture.homeClubName} vs ${res.nextFixture.awayClubName}`
              : 'Matchday reached.',
          },
        });
      } else {
        set({
          isContinuing: false,
          statusBanner: {
            kind: 'info',
            text: `Advanced ${res.daysAdvanced} day${res.daysAdvanced === 1 ? '' : 's'} to ${res.currentDate}.`,
          },
        });
      }
    } catch (err) {
      const msg = handleSessionError(err, set);
      set({
        isContinuing: false,
        statusBanner: { kind: 'error', text: msg },
      });
    }
  },

  completeMatchAndReturnToInbox: async () => {
    const saveId = get().activeSaveId;
    set({
      activeTab: 'inbox',
      selectedPlayerId: null,
      selectedPlayerProfile: null,
      selectedPlayerClub: null,
      transfersHub: null,
      financesSummary: null,
    });
    if (!saveId) return;
    await Promise.all([
      get().refreshDashboard(saveId),
      get().loadInbox(),
      get().loadSquad(),
      get().loadCompetitions(),
    ]);
  },

  createQuickCheckpoint: async () => {
    const saveId = get().activeSaveId;
    const dash = get().dashboard;
    if (!saveId || get().checkpointSaving) return;
    set({ checkpointSaving: true });
    try {
      const label = dash
        ? `Quick Save · ${dash.currentDate}`
        : `Manual Checkpoint · ${new Date().toISOString().slice(0, 10)}`;
      await apiClient.createCheckpoint(saveId, { label, kind: 'manual' });
      set({
        checkpointSaving: false,
        statusBanner: { kind: 'success', text: `Checkpoint saved (${label}).` },
      });
    } catch (err) {
      const msg = handleSessionError(err, set);
      set({
        checkpointSaving: false,
        statusBanner: { kind: 'error', text: msg },
      });
    }
  },

  restoreCheckpointAndRefresh: async (saveId, cpId) => {
    try {
      const res = await apiClient.restoreCheckpoint(saveId, cpId);
      await get().loadSavesAndPacks();
      if (get().activeSaveId === saveId) {
        await get().refreshDashboard(saveId);
        await get().loadInbox();
        if (get().selectedLeagueId) {
          await get().selectLeague(get().selectedLeagueId!);
        }
        if (get().activeTab === 'squad' || get().activeTab === 'tactics') {
          await get().loadSquad();
        } else {
          set({
            squadPlayers: [],
            squadTactic: null,
            selectedPlayerId: null,
            selectedPlayerProfile: null,
          });
        }
        set({
          shortlistIds: [],
          transferModalTarget: null,
          contractModalTarget: null,
        });
        if (get().activeTab === 'transfers') {
          await get().loadTransfersHub({ silent: true });
        } else {
          set({ transfersHub: null });
        }
        if (get().activeTab === 'finances') {
          await get().loadFinances({ silent: true });
        } else {
          set({ financesSummary: null });
        }
      }
      set({
        statusBanner: {
          kind: 'success',
          text: `Restored checkpoint to ${res.currentDate}.`,
        },
      });
    } catch (err) {
      const msg = handleSessionError(err, set);
      set({ statusBanner: { kind: 'error', text: msg } });
    }
  },

  resetForTests: () => {
    writeStoredSaveId(null);
    set({
      auth: { ...initialAuthState, loading: false },
      saves: [],
      packs: [],
      activeSaveId: null,
      showSaveManager: false,
      activeTab: 'inbox',
      dashboard: null,
      dashboardLoading: false,
      inboxMessages: [],
      inboxLoading: false,
      unreadInboxCount: 0,
      unreadMandatoryCount: 0,
      competitionsNations: [],
      competitionsLeagues: [],
      selectedLeagueId: null,
      competitionDetails: null,
      competitionsLoading: false,
      squadPlayers: [],
      squadClub: null,
      squadTactic: null,
      squadLoading: false,
      selectedPlayerId: null,
      selectedPlayerProfile: null,
      selectedPlayerClub: null,
      selectedPlayerConcerns: [],
      selectedPlayerPromises: [],
      playerProfileLoading: false,
      tacticSaving: false,
      pressModalOpen: false,
      pressModalConferenceId: null,
      transfersHub: null,
      transfersHubLoading: false,
      financesSummary: null,
      financesLoading: false,
      shortlistIds: [],
      transferModalTarget: null,
      contractModalTarget: null,
      transferActionLoading: false,
      isContinuing: false,
      checkpointSaving: false,
      statusBanner: null,
    });
  },
}));

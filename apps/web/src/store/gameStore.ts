import { create } from 'zustand';
import type { InboxMessage, League, Nation } from '@fm-web/engine';
import {
  apiClient,
  ApiError,
  type CompetitionDetailsResponse,
  type DashboardPayload,
  type PackMeta,
  type PackUploadResponse,
  type SaveSummary,
} from '../api/client.js';

export type NavTab = 'inbox' | 'squad' | 'tactics' | 'competitions' | 'match';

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
  }) => Promise<SaveSummary | null>;
  deleteSave: (saveId: string) => Promise<void>;

  uploadPack: (formData: FormData) => Promise<PackUploadResponse>;
  deletePack: (packId: string) => Promise<boolean>;

  refreshDashboard: (saveId?: string) => Promise<void>;
  loadInbox: (filter?: { category?: string; unreadOnly?: boolean }) => Promise<void>;
  markInboxRead: (msgId: string) => Promise<void>;

  loadCompetitions: () => Promise<void>;
  selectLeague: (leagueId: string) => Promise<void>;

  continueGame: () => Promise<void>;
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

  isContinuing: false,
  checkpointSaving: false,
  statusBanner: null,

  clearStatusBanner: () => set({ statusBanner: null }),

  setActiveTab: (tab) => set({ activeTab: tab }),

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

      if (res.rolledOver) {
        set({
          isContinuing: false,
          statusBanner: {
            kind: 'success',
            text: `Season ${res.seasonYear}/${String(res.seasonYear + 1).slice(-2)} initialized.`,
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
      isContinuing: false,
      checkpointSaving: false,
      statusBanner: null,
    });
  },
}));

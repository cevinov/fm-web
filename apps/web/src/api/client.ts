import type {
  Club,
  DayTickStopReason,
  Fixture,
  InboxMessage,
  League,
  Nation,
  Player,
  StandingRow,
  Tactic,
} from '@fm-web/engine';

export interface AuthStatusResponse {
  needsSetup: boolean;
  authenticated: boolean;
  username: string | null;
  currency: 'USD';
  language: 'EN';
}

export interface AuthLoginResponse {
  authenticated: boolean;
  username: string;
  expiresAt: number;
}

export interface SaveSummary {
  id: string;
  name: string;
  managerName: string;
  userClubId: string;
  clubName: string;
  seasonYear: number;
  currentDate: string;
  packId: string | null;
  packName: string | null;
  createdAt: number;
  updatedAt: number;
  lastPlayedAt: number;
}

export interface CheckpointMeta {
  id: string;
  saveId: string;
  label: string;
  kind: 'manual' | 'autosave';
  createdAt: string;
  seq: number;
  sizeBytes: number;
}

export interface PackMeta {
  id: string;
  name: string;
  format: string;
  version: string;
  seasonYear: number;
  clubCount: number;
  playerCount: number;
  warningsCount: number;
  fileName: string;
  createdAt: number;
}

export interface PackUploadResponse {
  packId: string;
  pack: PackMeta;
  warnings: string[];
  stats: {
    clubsParsed: number;
    playersParsed: number;
    rowsSkipped: number;
  };
  sourceFileName?: string;
  availableCsvFiles?: string[];
}

export interface KaggleSettingsStatus {
  configured: boolean;
  source: 'db' | 'env' | 'none';
  username: string | null;
}

export interface PlayableClubSummary {
  id: string;
  slotKey: string;
  name: string;
  shortName: string;
  nationId: string;
  leagueId: string;
  primaryColor: string;
  secondaryColor: string;
  reputation: number;
  stadiumName: string;
  stadiumCapacity: number;
  transferBudgetUsd: number;
  wageBudgetWeeklyUsd: number;
  squadSize: number;
}

export interface WorldClubsResponse {
  packId: string | null;
  packName: string | null;
  seasonYear: number;
  nations: Nation[];
  leagues: League[];
  clubs: PlayableClubSummary[];
}

export interface EnrichedFixture extends Fixture {
  homeClubName: string;
  awayClubName: string;
  homeShortName: string;
  awayShortName: string;
}

export interface DashboardPayload {
  saveId: string;
  managerName: string;
  seasonYear: number;
  currentDate: string;
  currency: 'USD';
  language: 'EN';
  club: Club;
  nextFixture: EnrichedFixture | null;
  standingSummary:
    | (StandingRow & {
        leagueId: string;
        leagueName: string;
        leagueSlotKey: string;
        tier: 1 | 2;
        totalTeams: number;
      })
    | null;
  unreadInboxCount: number;
  unreadMandatoryCount: number;
  seasonComplete: boolean;
  squadSummary: {
    total: number;
    available: number;
    injured: number;
    suspended: number;
  };
  tactic: Tactic;
}

export interface InboxResponse {
  messages: InboxMessage[];
  unreadCount: number;
  unreadMandatoryCount: number;
}

export interface CompetitionsListResponse {
  nations: Nation[];
  leagues: League[];
  userClubId: string;
  userLeagueId: string | null;
}

export interface CompetitionDetailsResponse {
  league: League;
  standings: StandingRow[];
  fixtures: EnrichedFixture[];
  clubs: Club[];
  seasonYear: number;
  currentDate: string;
  userClubId: string;
}

export interface SquadResponse {
  clubId: string;
  club: Club;
  players: Player[];
  tactic: Tactic;
}

export interface PlayerProfileResponse {
  player: Player;
  club: Club | null;
}

export interface ContinueResponse {
  currentDate: string;
  seasonYear: number;
  daysAdvanced: number;
  stopReason: DayTickStopReason;
  rolledOver: boolean;
  promotions?: Array<{ clubId: string; fromLeagueId: string; toLeagueId: string }>;
  relegations?: Array<{ clubId: string; fromLeagueId: string; toLeagueId: string }>;
  resolvedFixturesCount: number;
  resolvedFixtures: unknown[];
  newInboxItems: InboxMessage[];
  nextFixture: EnrichedFixture | null;
  unreadInboxCount: number;
}

/** Structured error thrown by the FM-Web REST client. */
export class ApiError extends Error {
  readonly status: number;
  readonly retryAfterSeconds?: number;
  readonly errors?: string[];
  readonly warnings?: string[];

  constructor(
    status: number,
    message: string,
    extra?: {
      retryAfterSeconds?: number;
      errors?: string[];
      warnings?: string[];
    },
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.retryAfterSeconds = extra?.retryAfterSeconds;
    this.errors = extra?.errors;
    this.warnings = extra?.warnings;
  }
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  if (init?.body && !(init.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(url, {
    credentials: 'same-origin',
    ...init,
    headers,
  });

  const contentType = res.headers.get('content-type') ?? '';
  let payload: Record<string, unknown> | null = null;
  if (contentType.includes('application/json')) {
    try {
      payload = (await res.json()) as Record<string, unknown>;
    } catch {
      payload = null;
    }
  }

  if (!res.ok) {
    const retryHeader = res.headers.get('Retry-After');
    const retryFromBody =
      typeof payload?.retryAfterSeconds === 'number' ? payload.retryAfterSeconds : undefined;
    const retryFromHeader = retryHeader ? Number.parseInt(retryHeader, 10) : undefined;
    const retryAfterSeconds =
      retryFromBody ??
      (retryFromHeader !== undefined && Number.isFinite(retryFromHeader)
        ? retryFromHeader
        : undefined);

    const message =
      typeof payload?.error === 'string' && payload.error.trim()
        ? payload.error
        : `Request failed with status ${res.status}`;

    throw new ApiError(res.status, message, {
      retryAfterSeconds,
      errors: Array.isArray(payload?.errors) ? (payload.errors as string[]) : undefined,
      warnings: Array.isArray(payload?.warnings) ? (payload.warnings as string[]) : undefined,
    });
  }

  return (payload ?? {}) as T;
}

export const apiClient = {
  getAuthStatus(): Promise<AuthStatusResponse> {
    return requestJson<AuthStatusResponse>('/api/auth/status');
  },

  setupAccount(body: {
    username: string;
    password: string;
    rememberMe: boolean;
  }): Promise<AuthLoginResponse> {
    return requestJson<AuthLoginResponse>('/api/auth/setup', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  login(body: {
    username: string;
    password: string;
    rememberMe: boolean;
  }): Promise<AuthLoginResponse> {
    return requestJson<AuthLoginResponse>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  logout(): Promise<{ ok: boolean; authenticated: boolean }> {
    return requestJson<{ ok: boolean; authenticated: boolean }>('/api/auth/logout', {
      method: 'POST',
    });
  },

  listSaves(): Promise<{ saves: SaveSummary[] }> {
    return requestJson<{ saves: SaveSummary[] }>('/api/saves');
  },

  createSave(body: {
    name: string;
    managerName: string;
    clubSlotKey?: string;
    clubId?: string;
    packId?: string | null;
    seasonYear?: number;
  }): Promise<{ saveId: string; save: SaveSummary }> {
    return requestJson<{ saveId: string; save: SaveSummary }>('/api/saves', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  deleteSave(saveId: string): Promise<{ ok: boolean; saveId: string }> {
    return requestJson<{ ok: boolean; saveId: string }>(`/api/saves/${encodeURIComponent(saveId)}`, {
      method: 'DELETE',
    });
  },

  listCheckpoints(saveId: string): Promise<{ checkpoints: CheckpointMeta[] }> {
    return requestJson<{ checkpoints: CheckpointMeta[] }>(
      `/api/saves/${encodeURIComponent(saveId)}/checkpoints`,
    );
  },

  createCheckpoint(
    saveId: string,
    body?: { label?: string; kind?: 'manual' | 'autosave' },
  ): Promise<{ checkpoint: CheckpointMeta }> {
    return requestJson<{ checkpoint: CheckpointMeta }>(
      `/api/saves/${encodeURIComponent(saveId)}/checkpoints`,
      {
        method: 'POST',
        body: JSON.stringify(body ?? {}),
      },
    );
  },

  restoreCheckpoint(
    saveId: string,
    cpId: string,
  ): Promise<{
    ok: boolean;
    saveId: string;
    checkpointId: string;
    currentDate: string;
    seasonYear: number;
  }> {
    return requestJson(
      `/api/saves/${encodeURIComponent(saveId)}/checkpoints/${encodeURIComponent(cpId)}/restore`,
      {
        method: 'POST',
      },
    );
  },

  deleteCheckpoint(
    saveId: string,
    cpId: string,
  ): Promise<{ ok: boolean; saveId: string; checkpointId: string }> {
    return requestJson(
      `/api/saves/${encodeURIComponent(saveId)}/checkpoints/${encodeURIComponent(cpId)}`,
      {
        method: 'DELETE',
      },
    );
  },

  listPacks(): Promise<{ packs: PackMeta[] }> {
    return requestJson<{ packs: PackMeta[] }>('/api/packs');
  },

  uploadPack(formData: FormData): Promise<PackUploadResponse> {
    return requestJson<PackUploadResponse>('/api/packs', {
      method: 'POST',
      body: formData,
    });
  },

  deletePack(packId: string): Promise<{ ok: boolean; packId: string }> {
    return requestJson<{ ok: boolean; packId: string }>(`/api/packs/${encodeURIComponent(packId)}`, {
      method: 'DELETE',
    });
  },

  getKaggleStatus(): Promise<KaggleSettingsStatus> {
    return requestJson<KaggleSettingsStatus>('/api/settings/kaggle');
  },

  saveKaggleCredentials(
    body: { username: string; key: string } | { kaggleJson: string },
  ): Promise<KaggleSettingsStatus> {
    return requestJson<KaggleSettingsStatus>('/api/settings/kaggle', {
      method: 'PUT',
      body: JSON.stringify(body),
    });
  },

  deleteKaggleCredentials(): Promise<KaggleSettingsStatus> {
    return requestJson<KaggleSettingsStatus>('/api/settings/kaggle', {
      method: 'DELETE',
    });
  },

  syncKagglePack(body: {
    datasetSlug: string;
    name?: string;
    seasonYear?: number;
    csvFileName?: string;
  }): Promise<PackUploadResponse> {
    return requestJson<PackUploadResponse>('/api/packs/sync/kaggle', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  syncUrlPack(body: {
    url: string;
    name?: string;
    seasonYear?: number;
    csvFileName?: string;
  }): Promise<PackUploadResponse> {
    return requestJson<PackUploadResponse>('/api/packs/sync/url', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  getWorldClubs(packId?: string | null): Promise<WorldClubsResponse> {
    const query = packId ? `?packId=${encodeURIComponent(packId)}` : '';
    return requestJson<WorldClubsResponse>(`/api/world/clubs${query}`);
  },

  getDashboard(saveId: string): Promise<DashboardPayload> {
    return requestJson<DashboardPayload>(`/api/saves/${encodeURIComponent(saveId)}/dashboard`);
  },

  getInbox(
    saveId: string,
    filter?: { category?: string; unreadOnly?: boolean },
  ): Promise<InboxResponse> {
    const params = new URLSearchParams();
    if (filter?.category && filter.category !== 'ALL') {
      params.set('category', filter.category);
    }
    if (filter?.unreadOnly) {
      params.set('unreadOnly', 'true');
    }
    const qs = params.toString();
    return requestJson<InboxResponse>(
      `/api/saves/${encodeURIComponent(saveId)}/inbox${qs ? `?${qs}` : ''}`,
    );
  },

  markInboxRead(
    saveId: string,
    msgId: string,
  ): Promise<{
    ok: boolean;
    message: InboxMessage;
    unreadCount: number;
    unreadMandatoryCount: number;
  }> {
    return requestJson(
      `/api/saves/${encodeURIComponent(saveId)}/inbox/${encodeURIComponent(msgId)}/read`,
      {
        method: 'POST',
      },
    );
  },

  getCompetitions(saveId: string): Promise<CompetitionsListResponse> {
    return requestJson<CompetitionsListResponse>(
      `/api/saves/${encodeURIComponent(saveId)}/competitions`,
    );
  },

  getCompetitionDetails(saveId: string, leagueId: string): Promise<CompetitionDetailsResponse> {
    return requestJson<CompetitionDetailsResponse>(
      `/api/saves/${encodeURIComponent(saveId)}/competitions/${encodeURIComponent(leagueId)}`,
    );
  },

  getSquad(saveId: string, clubId?: string): Promise<SquadResponse> {
    const query = clubId ? `?clubId=${encodeURIComponent(clubId)}` : '';
    return requestJson<SquadResponse>(`/api/saves/${encodeURIComponent(saveId)}/squad${query}`);
  },

  getPlayerProfile(saveId: string, playerId: string): Promise<PlayerProfileResponse> {
    return requestJson<PlayerProfileResponse>(
      `/api/saves/${encodeURIComponent(saveId)}/players/${encodeURIComponent(playerId)}`,
    );
  },

  getTactics(saveId: string): Promise<{ tactic: Tactic }> {
    return requestJson<{ tactic: Tactic }>(`/api/saves/${encodeURIComponent(saveId)}/tactics`);
  },

  saveTactics(saveId: string, tactic: Tactic): Promise<{ tactic: Tactic }> {
    return requestJson<{ tactic: Tactic }>(`/api/saves/${encodeURIComponent(saveId)}/tactics`, {
      method: 'PUT',
      body: JSON.stringify(tactic),
    });
  },

  continueGame(saveId: string, maxDays = 7): Promise<ContinueResponse> {
    return requestJson<ContinueResponse>(`/api/saves/${encodeURIComponent(saveId)}/continue`, {
      method: 'POST',
      body: JSON.stringify({ maxDays }),
    });
  },
};

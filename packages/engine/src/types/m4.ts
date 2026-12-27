import type {
  AgreedPlayingTime,
  InboxMessage,
  Player,
  PositionCode,
} from './domain.js';
import type { FinanceLedgerEntry } from './transfers.js';

export type PlayerPromiseType =
  | 'PLAYING_TIME'
  | 'NEW_CONTRACT'
  | 'IMPROVE_SQUAD'
  | 'TRANSFER_LIST'
  | 'PRAISE_PROMISE';

export type PlayerPromiseStatus = 'ACTIVE' | 'FULFILLED' | 'BROKEN' | 'WITHDRAWN';

export interface PlayerPromise {
  id: string;
  clubId: string;
  playerId: string;
  promiseType: PlayerPromiseType;
  description: string;
  targetDate: string;
  status: PlayerPromiseStatus;
  createdDate: string;
  updatedAt?: number;
}

export type HierarchyTier =
  | 'TEAM_LEADER'
  | 'HIGHLY_INFLUENTIAL'
  | 'INFLUENTIAL'
  | 'OTHER';

export interface HierarchyEntry {
  playerId: string;
  playerName: string;
  primaryPosition: PositionCode;
  age: number;
  ca: number;
  leadership: number;
  morale: number;
  happiness: number;
  agreedPlayingTime: AgreedPlayingTime;
  tier: HierarchyTier;
  influenceScore: number;
}

export interface LockerRoomSummary {
  clubId: string;
  teamCohesion: number;
  dressingRoomAtmosphere: number;
  managerialSupport: number;
  hierarchy: HierarchyEntry[];
  tierCounts: Record<HierarchyTier, number>;
}

export type PlayerConcernType =
  | 'PLAYING_TIME'
  | 'CONTRACT'
  | 'MORALE'
  | 'TRANSFER_REQUEST'
  | 'PROMISE_BROKEN'
  | 'SQUAD_AMBITIONS';

export type PlayerConcernSeverity = 'LOW' | 'MEDIUM' | 'HIGH';

export type PlayerConcernStatus = 'OPEN' | 'RESOLVED' | 'ESCALATED';

export interface PlayerConcern {
  id: string;
  clubId: string;
  playerId: string;
  concernType: PlayerConcernType;
  severity: PlayerConcernSeverity;
  summary: string;
  createdDate: string;
  status: PlayerConcernStatus;
  lastChatDate?: string | null;
  updatedAt?: number;
}

export type DynamicsEventType =
  | 'CONCERN_OPENED'
  | 'CONCERN_RESOLVED'
  | 'PROMISE_MADE'
  | 'PROMISE_FULFILLED'
  | 'PROMISE_BROKEN'
  | 'PLAYER_CHAT'
  | 'TEAM_MEETING'
  | 'LEADER_CONTAGION'
  | 'PRESS_EFFECT';

export interface DynamicsEvent {
  id: string;
  clubId: string;
  date: string;
  eventType: DynamicsEventType;
  actorId?: string | null;
  summary: string;
  moraleDelta: number;
  atmosphereDelta: number;
}

export type PlayerChatTopic =
  | 'PLAYING_TIME'
  | 'NEW_CONTRACT'
  | 'MORALE_BOOST'
  | 'PRAISE_FORM'
  | 'CRITICISE_FORM'
  | 'REQUEST_TRANSFER'
  | 'FUTURE_PROMISE';

export type PlayerChatOptionTone =
  | 'SUPPORTIVE'
  | 'FIRM'
  | 'PROMISING'
  | 'DISMISSIVE';

export interface PlayerChatOption {
  id: string;
  label: string;
  tone: PlayerChatOptionTone;
  description: string;
  expectedMoraleDeltaRange: [number, number];
  createsPromiseType?: PlayerPromiseType | null;
  promiseDays?: number;
}

export interface PlayerChatResult {
  accepted: boolean;
  error?: string;
  player: Player;
  reactionText: string;
  moraleDelta: number;
  happinessDelta: number;
  atmosphereDelta: number;
  promiseCreated?: PlayerPromise | null;
  concernUpdated?: PlayerConcern | null;
  event?: DynamicsEvent | null;
  transferListed?: boolean;
}

export type TeamMeetingTone =
  | 'MOTIVATE'
  | 'PRAISE_RUN'
  | 'DEMAND_BETTER'
  | 'TAKE_PRESSURE_OFF';

export interface TeamMeetingResult {
  accepted: boolean;
  error?: string;
  tone: TeamMeetingTone;
  summary: string;
  avgMoraleDelta: number;
  atmosphereDelta: number;
  supportDelta: number;
  affectedPlayers: number;
  event?: DynamicsEvent | null;
}

export type PressConferenceKind = 'PRE_MATCH' | 'POST_MATCH';

export type PressConferenceStatus = 'PENDING' | 'COMPLETED' | 'DELEGATED';

export type PressOptionTone =
  | 'POSITIVE'
  | 'NEUTRAL'
  | 'ASSERTIVE'
  | 'DEFENSIVE'
  | 'PROVOCATIVE';

export type PressQuestionCategory =
  | 'OPPONENT'
  | 'TACTICS'
  | 'MORALE'
  | 'RESULT'
  | 'KEY_PLAYER'
  | 'EXPECTATIONS';

export interface PressQuestionOption {
  id: string;
  label: string;
  tone: PressOptionTone;
  moraleDelta: number;
  atmosphereDelta: number;
  mediaHeatDelta: number;
  boardConfidenceDelta: number;
  responseQuote: string;
}

export interface PressQuestion {
  id: string;
  category: PressQuestionCategory;
  prompt: string;
  options: PressQuestionOption[];
}

export interface PressConference {
  id: string;
  clubId: string;
  fixtureId: string;
  kind: PressConferenceKind;
  status: PressConferenceStatus;
  questions: PressQuestion[];
  answers: Record<string, string>;
  delegated: boolean;
  summary: string | null;
  createdDate: string;
  completedDate: string | null;
}

export interface PressResolutionResult {
  conference: PressConference;
  moraleDelta: number;
  atmosphereDelta: number;
  mediaHeatDelta: number;
  boardConfidenceDelta: number;
  inboxMessage: InboxMessage;
  event: DynamicsEvent;
}

export type BoardRequestType =
  | 'INCREASE_TRANSFER_BUDGET'
  | 'INCREASE_WAGE_BUDGET'
  | 'UPGRADE_TRAINING'
  | 'UPGRADE_MEDICAL'
  | 'UPGRADE_YOUTH'
  | 'EXPAND_STADIUM';

export type BoardRequestStatus =
  | 'APPROVED'
  | 'REJECTED'
  | 'IN_PROGRESS'
  | 'COMPLETED';

export interface BoardRequest {
  id: string;
  clubId: string;
  requestType: BoardRequestType;
  status: BoardRequestStatus;
  costUsd: number;
  amountUsd?: number | null;
  payloadJson?: string | null;
  rationale: string;
  responseMessage: string;
  persuaded?: boolean;
  requestedDate: string;
  targetDate: string | null;
  completedDate: string | null;
}

export interface BoardEvaluationResult {
  request: BoardRequest;
  approved: boolean;
  costUsd: number;
  balanceDeltaUsd: number;
  boardConfidenceDelta?: number;
  ledgerEntry?: FinanceLedgerEntry | null;
}

export type JobVacancyStatus =
  | 'OPEN'
  | 'APPLIED'
  | 'INTERVIEWING'
  | 'OFFERED'
  | 'ACCEPTED'
  | 'REJECTED'
  | 'CLOSED';

export interface JobInterviewOption {
  id: string;
  label: string;
  style: 'ATTACKING' | 'BALANCED' | 'PRAGMATIC' | 'AMBITIOUS' | 'FINANCIAL';
  scoreDelta: number;
  feedback: string;
}

export interface JobInterviewQuestion {
  id: string;
  prompt: string;
  topic: 'STYLE' | 'BUDGET' | 'AMBITIONS';
  options: JobInterviewOption[];
}

export interface JobVacancy {
  id: string;
  clubId: string;
  leagueId: string;
  tier: number;
  minReputation: number;
  reason: string;
  postedDate: string;
  status: JobVacancyStatus;
  interviewQuestions?: JobInterviewQuestion[];
  interviewScore?: number | null;
  offerDate?: string | null;
  offerExpiresDate?: string | null;
}

export type ManagerHistoryReason =
  | 'HIRED'
  | 'SWITCHED'
  | 'RESIGNED'
  | 'SACKED';

export interface ManagerHistoryEntry {
  id: string;
  clubId: string;
  clubName: string;
  leagueId: string;
  startDate: string;
  endDate: string | null;
  reason: ManagerHistoryReason;
  played: number;
  won: number;
  drawn: number;
  lost: number;
}

export interface M4WorldFields {
  playerConcerns?: PlayerConcern[];
  playerPromises?: PlayerPromise[];
  dynamicsLog?: DynamicsEvent[];
  pressConferences?: PressConference[];
  boardRequests?: BoardRequest[];
  jobVacancies?: JobVacancy[];
  managerHistory?: ManagerHistoryEntry[];
  mediaHeat?: number;
  lastTeamMeetingDate?: string | null;
}

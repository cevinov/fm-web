import { index, integer, primaryKey, real, sqliteTable, text } from 'drizzle-orm/sqlite-core';

export const metaState = sqliteTable('meta_state', {
  id: integer('id').primaryKey(),
  schemaVersion: integer('schema_version').notNull().default(5),
  seed: integer('seed').notNull(),
  seasonYear: integer('season_year').notNull(),
  currentDate: text('current_date').notNull(),
  userClubId: text('user_club_id').notNull(),
  managerName: text('manager_name').notNull(),
  seasonHistoryJson: text('season_history_json'),
  managerStateJson: text('manager_state_json'),
  revealAttributes: integer('reveal_attributes').notNull().default(0),
  mediaHeat: real('media_heat').notNull().default(20),
  lastTeamMeetingDate: text('last_team_meeting_date'),
  updatedAt: integer('updated_at').notNull(),
});

export const nations = sqliteTable('nations', {
  id: text('id').primaryKey(),
  code: text('code').notNull(),
  name: text('name').notNull(),
  reputation: integer('reputation'),
  sortOrder: integer('sort_order').notNull().default(0),
});

export const leagues = sqliteTable(
  'leagues',
  {
    id: text('id').primaryKey(),
    slotKey: text('slot_key').notNull(),
    nationId: text('nation_id')
      .notNull()
      .references(() => nations.id),
    name: text('name').notNull(),
    tier: integer('tier').notNull(),
    teamCount: integer('team_count').notNull(),
    promotionSpots: integer('promotion_spots').notNull(),
    promotionPlayoffSpots: integer('promotion_playoff_spots').notNull(),
    relegationSpots: integer('relegation_spots').notNull(),
    relegationPlayoffSpots: integer('relegation_playoff_spots').notNull(),
    reputation: integer('reputation').notNull(),
    sortOrder: integer('sort_order').notNull().default(0),
  },
  (table) => [index('idx_leagues_nation_id').on(table.nationId)],
);

/**
 * Clubs table. `nationId` and `leagueId` intentionally omit FK constraints onto
 * `nations`/`leagues` so outer-world clubs (`outer-*` IDs) persist cleanly
 * with `PRAGMA foreign_keys = ON`.
 */
export const clubs = sqliteTable(
  'clubs',
  {
    id: text('id').primaryKey(),
    slotKey: text('slot_key').notNull(),
    name: text('name').notNull(),
    shortName: text('short_name').notNull(),
    nationId: text('nation_id').notNull(),
    leagueId: text('league_id').notNull(),
    isOuterWorld: integer('is_outer_world', { mode: 'boolean' }).notNull().default(false),
    primaryColor: text('primary_color').notNull(),
    secondaryColor: text('secondary_color').notNull(),
    reputation: integer('reputation').notNull(),
    stadiumName: text('stadium_name').notNull(),
    stadiumCapacity: integer('stadium_capacity').notNull(),
    balanceUsd: integer('balance_usd').notNull(),
    transferBudgetUsd: integer('transfer_budget_usd').notNull(),
    wageBudgetWeeklyUsd: integer('wage_budget_weekly_usd').notNull(),
    facilitiesJson: text('facilities_json').notNull(),
    staffSummaryJson: text('staff_summary_json').notNull(),
    tacticalCohesion: real('tactical_cohesion'),
    rivalClubIdsJson: text('rival_club_ids_json'),
    boardConfidence: integer('board_confidence'),
    sortOrder: integer('sort_order').notNull().default(0),
  },
  (table) => [
    index('idx_clubs_league_id').on(table.leagueId),
    index('idx_clubs_nation_id').on(table.nationId),
    index('idx_clubs_slot_key').on(table.slotKey),
  ],
);

export const players = sqliteTable(
  'players',
  {
    id: text('id').primaryKey(),
    clubId: text('club_id').notNull(),
    name: text('name').notNull(),
    shortName: text('short_name').notNull(),
    nationality: text('nationality').notNull(),
    age: integer('age').notNull(),
    dateOfBirth: text('date_of_birth').notNull(),
    preferredFoot: text('preferred_foot').notNull(),
    primaryPosition: text('primary_position').notNull(),
    positionsJson: text('positions_json').notNull(),
    attributesJson: text('attributes_json').notNull(),
    ca: integer('ca').notNull(),
    pa: integer('pa').notNull(),
    condition: real('condition').notNull(),
    sharpness: real('sharpness').notNull(),
    fatigue: real('fatigue').notNull(),
    morale: real('morale').notNull(),
    form: real('form').notNull(),
    knockSeverity: integer('knock_severity').notNull(),
    injuryDaysRemaining: integer('injury_days_remaining').notNull(),
    injuryType: text('injury_type'),
    suspendedMatches: integer('suspended_matches').notNull(),
    shirtNumber: integer('shirt_number').notNull(),
    marketValueUsd: integer('market_value_usd').notNull(),
    wage: integer('wage').notNull(),
    contractExpiry: text('contract_expiry').notNull(),
    agreedPlayingTime: text('agreed_playing_time').notNull(),
    seasonStatsJson: text('season_stats_json').notNull(),
    extrasJson: text('extras_json').notNull().default('{}'),
    sortOrder: integer('sort_order').notNull().default(0),
  },
  (table) => [
    index('idx_players_club_id').on(table.clubId),
    index('idx_players_ca').on(table.ca),
    index('idx_players_pa').on(table.pa),
    index('idx_players_age').on(table.age),
    index('idx_players_primary_position').on(table.primaryPosition),
    index('idx_players_morale').on(table.morale),
    index('idx_players_condition').on(table.condition),
    index('idx_players_contract_expiry').on(table.contractExpiry),
    index('idx_players_wage').on(table.wage),
  ],
);

export const staff = sqliteTable(
  'staff',
  {
    id: text('id').primaryKey(),
    clubId: text('club_id').notNull(),
    name: text('name').notNull(),
    nationality: text('nationality').notNull(),
    age: integer('age').notNull(),
    role: text('role').notNull(),
    attributesJson: text('attributes_json').notNull(),
    wageWeeklyUsd: integer('wage_weekly_usd').notNull(),
    contractExpiry: text('contract_expiry').notNull(),
    reputation: integer('reputation'),
    sortOrder: integer('sort_order').notNull().default(0),
  },
  (table) => [
    index('idx_staff_club_id').on(table.clubId),
    index('idx_staff_role').on(table.role),
  ],
);

export const tactics = sqliteTable(
  'tactics',
  {
    tacticKey: text('tactic_key').primaryKey(),
    id: text('id').notNull(),
    clubId: text('club_id').notNull(),
    name: text('name').notNull(),
    formation: text('formation').notNull(),
    mentality: text('mentality').notNull(),
    instructionsJson: text('instructions_json').notNull(),
    slotsJson: text('slots_json').notNull(),
    benchIdsJson: text('bench_ids_json').notNull(),
    familiarity: real('familiarity').notNull(),
  },
  (table) => [index('idx_tactics_club_id').on(table.clubId)],
);

export const fixtures = sqliteTable(
  'fixtures',
  {
    id: text('id').primaryKey(),
    leagueId: text('league_id').notNull(),
    seasonYear: integer('season_year').notNull(),
    round: integer('round').notNull(),
    date: text('date').notNull(),
    homeClubId: text('home_club_id').notNull(),
    awayClubId: text('away_club_id').notNull(),
    status: text('status').notNull(),
    homeGoals: integer('home_goals'),
    awayGoals: integer('away_goals'),
    isDerby: integer('is_derby', { mode: 'boolean' }),
    attendance: integer('attendance'),
    sortOrder: integer('sort_order').notNull().default(0),
  },
  (table) => [
    index('idx_fixtures_league_id').on(table.leagueId),
    index('idx_fixtures_date').on(table.date),
    index('idx_fixtures_status').on(table.status),
    index('idx_fixtures_home_club_id').on(table.homeClubId),
    index('idx_fixtures_away_club_id').on(table.awayClubId),
  ],
);

/**
 * Match reports table. `fixtureId` intentionally omits a FK constraint onto `fixtures`
 * so both League fixtures (`fixtures.id`) and Domestic Cup / European ties (`cup_ties.id`)
 * persist reports cleanly with `PRAGMA foreign_keys = ON`.
 */
export const matchReports = sqliteTable('match_reports', {
  fixtureId: text('fixture_id').primaryKey(),
  homeClubId: text('home_club_id').notNull(),
  awayClubId: text('away_club_id').notNull(),
  homeGoals: integer('home_goals').notNull(),
  awayGoals: integer('away_goals').notNull(),
  reportJson: text('report_json').notNull(),
});

export const inboxMessages = sqliteTable(
  'inbox_messages',
  {
    id: text('id').primaryKey(),
    date: text('date').notNull(),
    category: text('category').notNull(),
    subject: text('subject').notNull(),
    body: text('body').notNull(),
    sender: text('sender').notNull(),
    read: integer('read', { mode: 'boolean' }).notNull().default(false),
    mandatoryAction: integer('mandatory_action', { mode: 'boolean' }),
    relatedFixtureId: text('related_fixture_id'),
    relatedClubId: text('related_club_id'),
    relatedPlayerId: text('related_player_id'),
    relatedOfferId: text('related_offer_id'),
    sortOrder: integer('sort_order').notNull().default(0),
  },
  (table) => [
    index('idx_inbox_date').on(table.date),
    index('idx_inbox_read').on(table.read),
    index('idx_inbox_category').on(table.category),
  ],
);

// Milestone 2–4 tables
export const transferOffers = sqliteTable(
  'transfer_offers',
  {
    id: text('id').primaryKey(),
    fromClubId: text('from_club_id').notNull(),
    toClubId: text('to_club_id').notNull(),
    playerId: text('player_id').notNull(),
    offerType: text('offer_type').notNull(),
    upfrontFeeUsd: integer('upfront_fee_usd').notNull(),
    installmentsJson: text('installments_json').notNull(),
    bonusesJson: text('bonuses_json').notNull(),
    sellOnPct: integer('sell_on_pct').notNull().default(0),
    loanWageSplitPct: integer('loan_wage_split_pct'),
    monthlyLoanFeeUsd: integer('monthly_loan_fee_usd'),
    optionalBuyFeeUsd: integer('optional_buy_fee_usd'),
    mandatoryBuyFeeUsd: integer('mandatory_buy_fee_usd'),
    loanEndDate: text('loan_end_date'),
    status: text('status').notNull(),
    round: integer('round').notNull().default(1),
    patience: integer('patience').notNull().default(100),
    lastActor: text('last_actor').notNull().default('USER'),
    negotiationLogJson: text('negotiation_log_json').notNull().default('[]'),
    askingPriceUsd: integer('asking_price_usd'),
    expiresDate: text('expires_date').notNull(),
    createdDate: text('created_date').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (table) => [
    index('idx_transfer_offers_player_id').on(table.playerId),
    index('idx_transfer_offers_status').on(table.status),
  ],
);

export const contractNegotiations = sqliteTable(
  'contract_negotiations',
  {
    id: text('id').primaryKey(),
    playerId: text('player_id').notNull(),
    clubId: text('club_id').notNull(),
    linkedOfferId: text('linked_offer_id'),
    negotiationType: text('negotiation_type').notNull(),
    status: text('status').notNull(),
    round: integer('round').notNull().default(1),
    patience: integer('patience').notNull().default(100),
    currentDemandJson: text('current_demand_json').notNull(),
    lastOfferJson: text('last_offer_json'),
    negotiationLogJson: text('negotiation_log_json').notNull().default('[]'),
    createdDate: text('created_date').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (table) => [
    index('idx_contract_negotiations_player_id').on(table.playerId),
    index('idx_contract_negotiations_club_id').on(table.clubId),
    index('idx_contract_negotiations_status').on(table.status),
  ],
);

export const activeLoans = sqliteTable(
  'active_loans',
  {
    id: text('id').primaryKey(),
    playerId: text('player_id').notNull(),
    parentClubId: text('parent_club_id').notNull(),
    borrowingClubId: text('borrowing_club_id').notNull(),
    startDate: text('start_date').notNull(),
    endDate: text('end_date').notNull(),
    wageSplitPct: integer('wage_split_pct').notNull(),
    monthlyFeeUsd: integer('monthly_fee_usd').notNull(),
    optionalBuyFeeUsd: integer('optional_buy_fee_usd'),
    mandatoryBuyFeeUsd: integer('mandatory_buy_fee_usd'),
    recallable: integer('recallable', { mode: 'boolean' }),
    preAgreedContractJson: text('pre_agreed_contract_json'),
    status: text('status').notNull(),
  },
  (table) => [
    index('idx_active_loans_player_id').on(table.playerId),
    index('idx_active_loans_parent_club_id').on(table.parentClubId),
    index('idx_active_loans_borrowing_club_id').on(table.borrowingClubId),
    index('idx_active_loans_status').on(table.status),
  ],
);

export const pendingTransfers = sqliteTable(
  'pending_transfers',
  {
    id: text('id').primaryKey(),
    playerId: text('player_id').notNull(),
    fromClubId: text('from_club_id').notNull(),
    toClubId: text('to_club_id').notNull(),
    transferType: text('transfer_type').notNull(),
    effectiveDate: text('effective_date').notNull(),
    feeUsd: integer('fee_usd').notNull(),
    installmentAmountUsd: integer('installment_amount_usd').notNull().default(0),
    installmentMonths: integer('installment_months').notNull().default(0),
    bonusesJson: text('bonuses_json').notNull().default('{}'),
    sellOnPct: integer('sell_on_pct').notNull().default(0),
    contractTermsJson: text('contract_terms_json'),
    loanTermsJson: text('loan_terms_json'),
    status: text('status').notNull(),
  },
  (table) => [
    index('idx_pending_transfers_effective_date').on(table.effectiveDate),
    index('idx_pending_transfers_status').on(table.status),
    index('idx_pending_transfers_player_id').on(table.playerId),
  ],
);

export const installmentSchedules = sqliteTable(
  'installment_schedules',
  {
    id: text('id').primaryKey(),
    fromClubId: text('from_club_id').notNull(),
    toClubId: text('to_club_id').notNull(),
    playerId: text('player_id').notNull(),
    monthlyAmountUsd: integer('monthly_amount_usd').notNull(),
    remainingMonths: integer('remaining_months').notNull(),
    nextDueDate: text('next_due_date').notNull(),
  },
  (table) => [
    index('idx_installment_schedules_from_club_id').on(table.fromClubId),
    index('idx_installment_schedules_to_club_id').on(table.toClubId),
    index('idx_installment_schedules_next_due_date').on(table.nextDueDate),
  ],
);

export const transferClauses = sqliteTable(
  'transfer_clauses',
  {
    id: text('id').primaryKey(),
    fromClubId: text('from_club_id').notNull(),
    toClubId: text('to_club_id').notNull(),
    playerId: text('player_id').notNull(),
    clauseType: text('clause_type').notNull(),
    threshold: integer('threshold').notNull(),
    currentProgress: integer('current_progress').notNull().default(0),
    payoutUsd: integer('payout_usd').notNull(),
    status: text('status').notNull(),
  },
  (table) => [
    index('idx_transfer_clauses_player_id').on(table.playerId),
    index('idx_transfer_clauses_status').on(table.status),
  ],
);

export const transferHistory = sqliteTable(
  'transfer_history',
  {
    id: text('id').primaryKey(),
    seasonYear: integer('season_year').notNull(),
    date: text('date').notNull(),
    playerId: text('player_id').notNull(),
    playerName: text('player_name').notNull(),
    fromClubId: text('from_club_id').notNull(),
    fromClubName: text('from_club_name').notNull(),
    toClubId: text('to_club_id').notNull(),
    toClubName: text('to_club_name').notNull(),
    transferType: text('transfer_type').notNull(),
    feeUsd: integer('fee_usd').notNull(),
  },
  (table) => [
    index('idx_transfer_history_season_year').on(table.seasonYear),
    index('idx_transfer_history_date').on(table.date),
    index('idx_transfer_history_player_id').on(table.playerId),
  ],
);

export const shortlist = sqliteTable(
  'shortlist',
  {
    clubId: text('club_id').notNull(),
    playerId: text('player_id').notNull(),
    addedDate: text('added_date').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.clubId, table.playerId] }),
    index('idx_shortlist_club_id').on(table.clubId),
  ],
);

export const financeLedger = sqliteTable(
  'finance_ledger',
  {
    id: text('id').primaryKey(),
    clubId: text('club_id').notNull(),
    seasonYear: integer('season_year').notNull(),
    month: text('month').notNull(),
    date: text('date').notNull(),
    category: text('category').notNull(),
    amountUsd: integer('amount_usd').notNull(),
    description: text('description').notNull(),
  },
  (table) => [
    index('idx_finance_ledger_club_id').on(table.clubId),
    index('idx_finance_ledger_season_year').on(table.seasonYear),
    index('idx_finance_ledger_month').on(table.month),
  ],
);

export const scoutingAssignments = sqliteTable(
  'scouting_assignments',
  {
    id: text('id').primaryKey(),
    clubId: text('club_id').notNull(),
    scoutStaffId: text('scout_staff_id').notNull(),
    targetType: text('target_type').notNull(),
    targetId: text('target_id').notNull(),
    focusPosition: text('focus_position'),
    focusMaxAge: integer('focus_max_age'),
    knowledgePct: integer('knowledge_pct').notNull().default(0),
    reportJson: text('report_json'),
    status: text('status').notNull(),
    startedDate: text('started_date').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (table) => [
    index('idx_scouting_club_id').on(table.clubId),
    index('idx_scouting_target_id').on(table.targetId),
  ],
);

export const scoutingKnowledge = sqliteTable(
  'scouting_knowledge',
  {
    clubId: text('club_id').notNull(),
    playerId: text('player_id').notNull(),
    knowledgePct: integer('knowledge_pct').notNull().default(0),
    updatedDate: text('updated_date').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.clubId, table.playerId] }),
    index('idx_scouting_knowledge_club_id').on(table.clubId),
  ],
);

export const trainingPlans = sqliteTable('training_plans', {
  clubId: text('club_id').primaryKey(),
  focus: text('focus').notNull(),
  intensity: text('intensity').notNull(),
  updatedDate: text('updated_date').notNull(),
});

export const playerTrainingFocus = sqliteTable(
  'player_training_focus',
  {
    playerId: text('player_id').primaryKey(),
    clubId: text('club_id').notNull(),
    focusArea: text('focus_area').notNull(),
    targetPosition: text('target_position'),
    updatedDate: text('updated_date').notNull(),
  },
  (table) => [index('idx_player_training_focus_club_id').on(table.clubId)],
);

export const developmentLog = sqliteTable(
  'development_log',
  {
    id: text('id').primaryKey(),
    clubId: text('club_id').notNull(),
    playerId: text('player_id').notNull(),
    date: text('date').notNull(),
    seasonYear: integer('season_year').notNull(),
    attributeKey: text('attribute_key').notNull(),
    oldValue: integer('old_value').notNull(),
    newValue: integer('new_value').notNull(),
    delta: integer('delta').notNull(),
    reason: text('reason').notNull(),
  },
  (table) => [
    index('idx_dev_log_club_id').on(table.clubId),
    index('idx_dev_log_player_id').on(table.playerId),
  ],
);

export const u21Fixtures = sqliteTable(
  'u21_fixtures',
  {
    id: text('id').primaryKey(),
    leagueId: text('league_id').notNull(),
    seasonYear: integer('season_year').notNull(),
    round: integer('round').notNull(),
    date: text('date').notNull(),
    homeClubId: text('home_club_id').notNull(),
    awayClubId: text('away_club_id').notNull(),
    status: text('status').notNull(),
    homeGoals: integer('home_goals'),
    awayGoals: integer('away_goals'),
  },
  (table) => [
    index('idx_u21_fixtures_league_id').on(table.leagueId),
    index('idx_u21_fixtures_date').on(table.date),
  ],
);

export const youthIntakes = sqliteTable(
  'youth_intakes',
  {
    id: text('id').primaryKey(),
    clubId: text('club_id').notNull(),
    seasonYear: integer('season_year').notNull(),
    intakeDate: text('intake_date').notNull(),
    playerJson: text('player_json').notNull(),
    status: text('status').notNull(),
  },
  (table) => [index('idx_youth_intakes_club_id').on(table.clubId)],
);

export const staffCoachingAssignments = sqliteTable(
  'staff_coaching_assignments',
  {
    clubId: text('club_id').notNull(),
    staffId: text('staff_id').notNull(),
    category: text('category').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.clubId, table.staffId, table.category] }),
    index('idx_staff_coaching_club_id').on(table.clubId),
  ],
);

export const clubDelegation = sqliteTable('club_delegation', {
  clubId: text('club_id').primaryKey(),
  delegateTraining: integer('delegate_training').notNull().default(0),
  delegateScouting: integer('delegate_scouting').notNull().default(0),
  delegateU21: integer('delegate_u21').notNull().default(1),
  delegatePress: integer('delegate_press').notNull().default(0),
});

export const playerPromises = sqliteTable(
  'player_promises',
  {
    id: text('id').primaryKey(),
    clubId: text('club_id').notNull(),
    playerId: text('player_id').notNull(),
    promiseType: text('promise_type').notNull(),
    description: text('description').notNull(),
    targetDate: text('target_date').notNull(),
    status: text('status').notNull(),
    createdDate: text('created_date').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (table) => [
    index('idx_player_promises_player_id').on(table.playerId),
    index('idx_player_promises_club_id').on(table.clubId),
  ],
);

export const boardExpectations = sqliteTable(
  'board_expectations',
  {
    id: text('id').primaryKey(),
    clubId: text('club_id').notNull(),
    seasonYear: integer('season_year').notNull(),
    competitionId: text('competition_id').notNull(),
    expectationType: text('expectation_type').notNull(),
    targetValue: text('target_value').notNull(),
    targetMaxPosition: integer('target_max_position'),
    importance: text('importance').notNull(),
    boardConfidence: integer('board_confidence').notNull(),
    status: text('status').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (table) => [index('idx_board_expectations_club_id').on(table.clubId)],
);

// Milestone 4 tables
export const playerConcerns = sqliteTable(
  'player_concerns',
  {
    id: text('id').primaryKey(),
    clubId: text('club_id').notNull(),
    playerId: text('player_id').notNull(),
    concernType: text('concern_type').notNull(),
    severity: text('severity').notNull(),
    summary: text('summary').notNull(),
    createdDate: text('created_date').notNull(),
    status: text('status').notNull(),
    lastChatDate: text('last_chat_date'),
    updatedAt: integer('updated_at').notNull().default(0),
  },
  (table) => [
    index('idx_player_concerns_club_id').on(table.clubId),
    index('idx_player_concerns_player_id').on(table.playerId),
    index('idx_player_concerns_status').on(table.status),
  ],
);

export const dynamicsLog = sqliteTable(
  'dynamics_log',
  {
    id: text('id').primaryKey(),
    clubId: text('club_id').notNull(),
    date: text('date').notNull(),
    eventType: text('event_type').notNull(),
    actorId: text('actor_id'),
    summary: text('summary').notNull(),
    moraleDelta: real('morale_delta').notNull().default(0),
    atmosphereDelta: real('atmosphere_delta').notNull().default(0),
  },
  (table) => [
    index('idx_dynamics_log_club_id').on(table.clubId),
    index('idx_dynamics_log_date').on(table.date),
  ],
);

export const pressConferences = sqliteTable(
  'press_conferences',
  {
    id: text('id').primaryKey(),
    clubId: text('club_id').notNull(),
    fixtureId: text('fixture_id').notNull(),
    kind: text('kind').notNull(),
    status: text('status').notNull(),
    questionsJson: text('questions_json').notNull(),
    answersJson: text('answers_json').notNull(),
    delegated: integer('delegated').notNull().default(0),
    summary: text('summary'),
    createdDate: text('created_date').notNull(),
    completedDate: text('completed_date'),
  },
  (table) => [
    index('idx_press_conferences_club_id').on(table.clubId),
    index('idx_press_conferences_status').on(table.status),
    index('idx_press_conferences_fixture_id').on(table.fixtureId),
  ],
);

export const boardRequests = sqliteTable(
  'board_requests',
  {
    id: text('id').primaryKey(),
    clubId: text('club_id').notNull(),
    requestType: text('request_type').notNull(),
    status: text('status').notNull(),
    costUsd: integer('cost_usd').notNull(),
    amountUsd: integer('amount_usd'),
    payloadJson: text('payload_json'),
    rationale: text('rationale').notNull(),
    responseMessage: text('response_message').notNull(),
    persuaded: integer('persuaded').notNull().default(0),
    requestedDate: text('requested_date').notNull(),
    targetDate: text('target_date'),
    completedDate: text('completed_date'),
  },
  (table) => [
    index('idx_board_requests_club_id').on(table.clubId),
    index('idx_board_requests_status').on(table.status),
  ],
);

export const jobVacancies = sqliteTable(
  'job_vacancies',
  {
    id: text('id').primaryKey(),
    clubId: text('club_id').notNull(),
    leagueId: text('league_id').notNull(),
    tier: integer('tier').notNull(),
    minReputation: integer('min_reputation').notNull(),
    reason: text('reason').notNull(),
    postedDate: text('posted_date').notNull(),
    status: text('status').notNull(),
    interviewJson: text('interview_json'),
    offerDate: text('offer_date'),
    offerExpiresDate: text('offer_expires_date'),
  },
  (table) => [
    index('idx_job_vacancies_club_id').on(table.clubId),
    index('idx_job_vacancies_status').on(table.status),
  ],
);

export const managerHistory = sqliteTable(
  'manager_history',
  {
    id: text('id').primaryKey(),
    clubId: text('club_id').notNull(),
    clubName: text('club_name').notNull(),
    leagueId: text('league_id').notNull(),
    startDate: text('start_date').notNull(),
    endDate: text('end_date'),
    reason: text('reason').notNull(),
    played: integer('played').notNull().default(0),
    won: integer('won').notNull().default(0),
    drawn: integer('drawn').notNull().default(0),
    lost: integer('lost').notNull().default(0),
  },
  (table) => [index('idx_manager_history_club_id').on(table.clubId)],
);

// Milestone 5 tables
export const cupCompetitions = sqliteTable(
  'cup_competitions',
  {
    id: text('id').primaryKey(),
    kind: text('kind').notNull(),
    name: text('name').notNull(),
    nationId: text('nation_id'),
    seasonYear: integer('season_year').notNull(),
    currentRound: integer('current_round').notNull(),
    totalRounds: integer('total_rounds').notNull(),
    status: text('status').notNull(),
    winnerClubId: text('winner_club_id'),
    runnerUpClubId: text('runner_up_club_id'),
  },
  (table) => [
    index('idx_cup_competitions_season_year').on(table.seasonYear),
    index('idx_cup_competitions_kind').on(table.kind),
  ],
);

export const cupTies = sqliteTable(
  'cup_ties',
  {
    id: text('id').primaryKey(),
    competitionId: text('competition_id').notNull(),
    kind: text('kind').notNull(),
    seasonYear: integer('season_year').notNull(),
    roundNumber: integer('round_number').notNull(),
    roundName: text('round_name').notNull(),
    leg: integer('leg').notNull().default(1),
    date: text('date').notNull(),
    homeClubId: text('home_club_id').notNull(),
    awayClubId: text('away_club_id').notNull(),
    status: text('status').notNull(),
    homeGoals: integer('home_goals'),
    awayGoals: integer('away_goals'),
    extraTime: integer('extra_time', { mode: 'boolean' }),
    etHomeGoals: integer('et_home_goals'),
    etAwayGoals: integer('et_away_goals'),
    penHomeGoals: integer('pen_home_goals'),
    penAwayGoals: integer('pen_away_goals'),
    winnerClubId: text('winner_club_id'),
    prizeUsd: integer('prize_usd'),
  },
  (table) => [
    index('idx_cup_ties_competition_id').on(table.competitionId),
    index('idx_cup_ties_date').on(table.date),
    index('idx_cup_ties_status').on(table.status),
    index('idx_cup_ties_season_year').on(table.seasonYear),
  ],
);

export const europeanStandings = sqliteTable(
  'european_standings',
  {
    competitionId: text('competition_id').notNull(),
    seasonYear: integer('season_year').notNull(),
    clubId: text('club_id').notNull(),
    played: integer('played').notNull().default(0),
    won: integer('won').notNull().default(0),
    drawn: integer('drawn').notNull().default(0),
    lost: integer('lost').notNull().default(0),
    goalsFor: integer('goals_for').notNull().default(0),
    goalsAgainst: integer('goals_against').notNull().default(0),
    goalDifference: integer('goal_difference').notNull().default(0),
    points: integer('points').notNull().default(0),
    qualifiedZone: text('qualified_zone').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.competitionId, table.seasonYear, table.clubId] }),
    index('idx_european_standings_comp_season').on(table.competitionId, table.seasonYear),
  ],
);

export const awardsHistory = sqliteTable(
  'awards_history',
  {
    id: text('id').primaryKey(),
    seasonYear: integer('season_year').notNull(),
    competitionId: text('competition_id').notNull(),
    competitionName: text('competition_name').notNull(),
    awardType: text('award_type').notNull(),
    winnerId: text('winner_id').notNull(),
    winnerName: text('winner_name').notNull(),
    clubId: text('club_id').notNull(),
    clubName: text('club_name').notNull(),
    statLine: text('stat_line').notNull(),
  },
  (table) => [
    index('idx_awards_history_season_year').on(table.seasonYear),
    index('idx_awards_history_award_type').on(table.awardType),
  ],
);

export const trophies = sqliteTable(
  'trophies',
  {
    id: text('id').primaryKey(),
    clubId: text('club_id').notNull(),
    managerName: text('manager_name').notNull(),
    competitionId: text('competition_id').notNull(),
    competitionName: text('competition_name').notNull(),
    kind: text('kind').notNull(),
    seasonYear: integer('season_year').notNull(),
    date: text('date').notNull(),
  },
  (table) => [
    index('idx_trophies_club_id').on(table.clubId),
    index('idx_trophies_season_year').on(table.seasonYear),
  ],
);

export const internationalStats = sqliteTable(
  'international_stats',
  {
    playerId: text('player_id').primaryKey(),
    caps: integer('caps').notNull().default(0),
    goals: integer('goals').notNull().default(0),
    lastCalledUpDate: text('last_called_up_date'),
  },
  (table) => [index('idx_international_stats_caps').on(table.caps)],
);

export const internationalTournaments = sqliteTable(
  'international_tournaments',
  {
    id: text('id').primaryKey(),
    seasonYear: integer('season_year').notNull(),
    name: text('name').notNull(),
    winnerNation: text('winner_nation').notNull(),
    runnerUpNation: text('runner_up_nation').notNull(),
    goldenBootPlayerName: text('golden_boot_player_name').notNull(),
    goldenBootGoals: integer('golden_boot_goals').notNull().default(0),
    summary: text('summary').notNull(),
    date: text('date').notNull(),
  },
  (table) => [index('idx_international_tournaments_season_year').on(table.seasonYear)],
);

export const saveSchema = {
  metaState,
  nations,
  leagues,
  clubs,
  players,
  staff,
  tactics,
  fixtures,
  matchReports,
  inboxMessages,
  transferOffers,
  contractNegotiations,
  activeLoans,
  pendingTransfers,
  installmentSchedules,
  transferClauses,
  transferHistory,
  shortlist,
  financeLedger,
  scoutingAssignments,
  scoutingKnowledge,
  trainingPlans,
  playerTrainingFocus,
  developmentLog,
  u21Fixtures,
  youthIntakes,
  staffCoachingAssignments,
  clubDelegation,
  playerPromises,
  boardExpectations,
  playerConcerns,
  dynamicsLog,
  pressConferences,
  boardRequests,
  jobVacancies,
  managerHistory,
  cupCompetitions,
  cupTies,
  europeanStandings,
  awardsHistory,
  trophies,
  internationalStats,
  internationalTournaments,
};

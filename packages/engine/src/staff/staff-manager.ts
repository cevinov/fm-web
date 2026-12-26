import { clampAttr, type SeededRng } from '../prng.js';
import type {
  Club,
  ClubStaffSummary,
  StaffAttributes,
  StaffProfile,
  StaffRole,
  WorldSnapshot,
} from '../types/domain.js';
import {
  COACHING_CATEGORIES,
  FREE_AGENT_STAFF_CLUB_ID,
  STAFF_ROLE_CAPS,
  type ClubDelegationSettings,
  type CoachingCategory,
  type CoachingMatrixEntry,
  type CoachingWorkload,
  type StaffCoachingAssignment,
} from '../types/m3.js';
import { generatePersonName } from '../world/generator.js';

const ALL_STAFF_ROLES: readonly StaffRole[] = [
  'ASSISTANT_MANAGER',
  'HEAD_OF_YOUTH',
  'COACH',
  'GK_COACH',
  'FITNESS_COACH',
  'CHIEF_SCOUT',
  'SCOUT',
  'CHIEF_PHYSIO',
  'PHYSIO',
  'DIRECTOR_OF_FOOTBALL',
];

const STAFF_MARKET_NATIONALITIES = [
  'England',
  'Spain',
  'France',
  'Italy',
  'Germany',
  'Portugal',
  'Netherlands',
  'Belgium',
  'Brazil',
  'Argentina',
  'Croatia',
  'Scotland',
] as const;

export function createDefaultClubDelegation(clubId: string): ClubDelegationSettings {
  return {
    clubId,
    delegateTraining: false,
    delegateScouting: false,
    delegateU21: true,
  };
}

/**
 * Recomputes a club's cached aggregate `staffSummary` (1..20) from its live staff roster.
 * Mirrors the exact weighting used during initial world generation so match readiness
 * reflects hiring, renewals, and releases immediately.
 */
export function recomputeClubStaffSummary(
  clubReputation: number,
  clubStaff: StaffProfile[],
): ClubStaffSummary {
  const norm = Math.max(0, Math.min(1, (clubReputation - 4000) / 5200));
  const fallbackBase = 5.5 + norm * 6.5;

  const avg = (vals: number[]): number =>
    vals.length === 0
      ? clampAttr(fallbackBase)
      : clampAttr(vals.reduce((s, v) => s + v, 0) / vals.length);

  const coaches = clubStaff.filter(
    (s) =>
      s.role === 'COACH' ||
      s.role === 'ASSISTANT_MANAGER' ||
      s.role === 'GK_COACH' ||
      s.role === 'FITNESS_COACH',
  );
  const tacticalStaff = clubStaff.filter(
    (s) => s.role === 'ASSISTANT_MANAGER' || s.role === 'COACH',
  );
  const medicalStaff = clubStaff.filter(
    (s) => s.role === 'CHIEF_PHYSIO' || s.role === 'PHYSIO',
  );
  const scienceStaff = clubStaff.filter(
    (s) => s.role === 'FITNESS_COACH' || s.role === 'CHIEF_PHYSIO' || s.role === 'PHYSIO',
  );
  const scoutingStaff = clubStaff.filter(
    (s) =>
      s.role === 'CHIEF_SCOUT' || s.role === 'SCOUT' || s.role === 'DIRECTOR_OF_FOOTBALL',
  );
  const youthStaff = clubStaff.filter(
    (s) => s.role === 'HEAD_OF_YOUTH' || s.role === 'COACH',
  );

  return {
    coaching: avg(
      coaches.map(
        (s) =>
          (s.attributes.attacking +
            s.attributes.defending +
            s.attributes.technical +
            s.attributes.mental +
            s.attributes.motivating) /
          5,
      ),
    ),
    tacticalPrep: avg(
      tacticalStaff.map(
        (s) =>
          (s.attributes.tactical +
            s.attributes.tacticalKnowledge +
            s.attributes.levelOfDiscipline) /
          3,
      ),
    ),
    medical: avg(
      medicalStaff.map((s) => (s.attributes.physiotherapy * 2 + s.attributes.determination) / 3),
    ),
    sportsScience: avg(
      scienceStaff.map((s) => (s.attributes.sportsScience + s.attributes.fitness) / 2),
    ),
    scouting: avg(
      scoutingStaff.map(
        (s) => (s.attributes.judgingPlayerAbility + s.attributes.judgingPlayerPotential) / 2,
      ),
    ),
    youthDev: avg(
      youthStaff.map(
        (s) => (s.attributes.workingWithYoungsters * 2 + s.attributes.judgingPlayerPotential) / 3,
      ),
    ),
  };
}

/** Checks whether a staff role can be assigned to training categories. */
export function isCoachAssignableRole(role: StaffRole): boolean {
  return (
    role === 'ASSISTANT_MANAGER' ||
    role === 'COACH' ||
    role === 'GK_COACH' ||
    role === 'FITNESS_COACH' ||
    role === 'HEAD_OF_YOUTH'
  );
}

/** Builds sensible initial category assignments for a club's coaching staff. */
export function getDefaultCoachingAssignments(
  clubId: string,
  clubStaff: StaffProfile[],
): StaffCoachingAssignment[] {
  const out: StaffCoachingAssignment[] = [];
  for (const s of clubStaff) {
    if (s.role === 'ASSISTANT_MANAGER') {
      out.push(
        { clubId, staffId: s.id, category: 'TACTICAL' },
        { clubId, staffId: s.id, category: 'ATTACKING' },
        { clubId, staffId: s.id, category: 'DEFENDING' },
      );
    } else if (s.role === 'COACH') {
      out.push(
        { clubId, staffId: s.id, category: 'ATTACKING' },
        { clubId, staffId: s.id, category: 'DEFENDING' },
        { clubId, staffId: s.id, category: 'TECHNICAL' },
        { clubId, staffId: s.id, category: 'TACTICAL' },
      );
    } else if (s.role === 'FITNESS_COACH') {
      out.push({ clubId, staffId: s.id, category: 'FITNESS' });
    } else if (s.role === 'GK_COACH') {
      out.push({ clubId, staffId: s.id, category: 'GOALKEEPING' });
    }
  }
  return out;
}

function scoreCoachForCategory(staff: StaffProfile, category: CoachingCategory): number {
  const a = staff.attributes;
  const ddm = (a.determination + a.levelOfDiscipline + a.motivating) / 3;
  let core = a.technical;
  switch (category) {
    case 'ATTACKING':
      core = a.attacking * 0.65 + a.tactical * 0.35;
      break;
    case 'DEFENDING':
      core = a.defending * 0.65 + a.tactical * 0.35;
      break;
    case 'TACTICAL':
      core = a.tactical * 0.55 + a.tacticalKnowledge * 0.45;
      break;
    case 'TECHNICAL':
      core = a.technical * 0.7 + a.mental * 0.3;
      break;
    case 'FITNESS':
      core = a.fitness * 0.75 + a.sportsScience * 0.25;
      break;
    case 'GOALKEEPING':
      core = a.goalkeeping * 0.85 + a.technical * 0.15;
      break;
  }
  return core * 0.72 + ddm * 0.28;
}

/**
 * Computes half-star coaching ratings (0.5..5.0) and squad workload (`LIGHT` / `AVERAGE` / `HEAVY`)
 * for all 6 training categories based on explicit coach assignments.
 */
export function computeCoachingMatrix(
  clubStaff: StaffProfile[],
  assignments: StaffCoachingAssignment[],
  firstTeamSquadSize: number,
): CoachingMatrixEntry[] {
  const staffMap = new Map(clubStaff.map((s) => [s.id, s]));
  const safeSquadSize = Math.max(1, firstTeamSquadSize);

  return COACHING_CATEGORIES.map((category) => {
    const assignedStaff = assignments
      .filter((a) => a.category === category && staffMap.has(a.staffId))
      .map((a) => staffMap.get(a.staffId)!);

    if (assignedStaff.length === 0) {
      return {
        category,
        stars: 0.5,
        workload: 'HEAVY' as CoachingWorkload,
        assignedStaffIds: [],
        playersPerCoach: safeSquadSize,
      };
    }

    const bestScore = Math.max(...assignedStaff.map((s) => scoreCoachForCategory(s, category)));
    // Slight workload bonus/penalty based on players per coach (GK category has smaller player pool)
    const effectivePool = category === 'GOALKEEPING' ? Math.max(3, Math.round(safeSquadSize * 0.16)) : safeSquadSize;
    const playersPerCoach = Number((effectivePool / assignedStaff.length).toFixed(1));
    const workload: CoachingWorkload =
      playersPerCoach <= 12 ? 'LIGHT' : playersPerCoach <= 22 ? 'AVERAGE' : 'HEAVY';

    // Map 1..20 score onto 0.5..5.0 half-star steps
    const rawStars = 0.5 + ((bestScore - 4) / 15.5) * 4.5;
    const workloadAdj = workload === 'LIGHT' ? 0.15 : workload === 'HEAVY' ? -0.35 : 0;
    const clamped = Math.max(0.5, Math.min(5.0, rawStars + workloadAdj));
    const stars = Math.round(clamped * 2) / 2;

    return {
      category,
      stars,
      workload,
      assignedStaffIds: assignedStaff.map((s) => s.id),
      playersPerCoach,
    };
  });
}

/**
 * Generates a deterministic pool of unattached staff members available on the Staff Market
 * covering all 10 FM staff roles.
 */
export function generateStaffMarketPool(
  seasonYear: number,
  rng: SeededRng,
  count = 60,
): StaffProfile[] {
  const pool: StaffProfile[] = [];
  const roleWeights: StaffRole[] = [
    ...Array<StaffRole>(6).fill('ASSISTANT_MANAGER'),
    ...Array<StaffRole>(12).fill('COACH'),
    ...Array<StaffRole>(5).fill('GK_COACH'),
    ...Array<StaffRole>(6).fill('FITNESS_COACH'),
    ...Array<StaffRole>(4).fill('HEAD_OF_YOUTH'),
    ...Array<StaffRole>(4).fill('CHIEF_SCOUT'),
    ...Array<StaffRole>(9).fill('SCOUT'),
    ...Array<StaffRole>(4).fill('CHIEF_PHYSIO'),
    ...Array<StaffRole>(6).fill('PHYSIO'),
    ...Array<StaffRole>(4).fill('DIRECTOR_OF_FOOTBALL'),
  ];

  for (let i = 0; i < count; i++) {
    const role = i < ALL_STAFF_ROLES.length ? ALL_STAFF_ROLES[i] : rng.pick(roleWeights);
    const nat = rng.pick(STAFF_MARKET_NATIONALITIES);
    const { name } = generatePersonName(nat, rng);
    const age = rng.int(31, 63);
    const tierRoll = rng.next();
    // Mix of developing/budget (50%), solid Tier 1/2 (35%), and elite (15%)
    const base = tierRoll > 0.85 ? rng.float(14.5, 17.8) : tierRoll > 0.5 ? rng.float(10.5, 14.4) : rng.float(6.5, 10.4);
    const r = (boost = 0): number => clampAttr(base + boost + rng.gaussian(0, 1.5));

    const attributes: StaffAttributes = {
      attacking: r(role === 'COACH' || role === 'ASSISTANT_MANAGER' ? 2.0 : -2),
      defending: r(role === 'COACH' || role === 'ASSISTANT_MANAGER' ? 2.0 : -2),
      tactical: r(role === 'ASSISTANT_MANAGER' || role === 'COACH' ? 2.2 : -2),
      technical: r(role === 'COACH' ? 2.2 : -1.5),
      mental: r(role === 'ASSISTANT_MANAGER' ? 1.8 : 0),
      fitness: r(role === 'FITNESS_COACH' ? 3.2 : -2.5),
      goalkeeping: r(role === 'GK_COACH' ? 3.5 : -5.5),
      workingWithYoungsters: r(role === 'HEAD_OF_YOUTH' ? 3.4 : 0),
      judgingPlayerAbility: r(
        role === 'CHIEF_SCOUT' || role === 'SCOUT' || role === 'DIRECTOR_OF_FOOTBALL' ? 3.2 : -0.5,
      ),
      judgingPlayerPotential: r(
        role === 'CHIEF_SCOUT' || role === 'SCOUT' || role === 'HEAD_OF_YOUTH' ? 3.2 : -0.5,
      ),
      tacticalKnowledge: r(role === 'ASSISTANT_MANAGER' ? 2.6 : 0),
      physiotherapy: r(role === 'CHIEF_PHYSIO' || role === 'PHYSIO' ? 3.5 : -5.5),
      sportsScience: r(
        role === 'FITNESS_COACH' || role === 'CHIEF_PHYSIO' || role === 'PHYSIO' ? 2.8 : -4.5,
      ),
      motivating: r(role === 'ASSISTANT_MANAGER' || role === 'COACH' ? 1.8 : 0),
      determination: r(1.2),
      levelOfDiscipline: r(1.0),
    };

    const norm = Math.max(0, Math.min(1, (base - 6) / 12));
    const wageWeeklyUsd =
      Math.round(Math.max(1_500, (1_800 + norm * 38_000) * rng.float(0.8, 1.25)) / 500) * 500;

    pool.push({
      id: `staff-market-${seasonYear}-${i + 1}`,
      clubId: FREE_AGENT_STAFF_CLUB_ID,
      name,
      nationality: nat,
      age,
      role,
      attributes,
      wageWeeklyUsd,
      contractExpiry: `${seasonYear}-06-30`,
      reputation: Math.round(4200 + norm * 4800),
    });
  }

  return pool;
}

export interface StaffContractOfferInput {
  wageWeeklyUsd: number;
  contractYears: number;
}

function getClubCommittedStaffWages(world: WorldSnapshot, clubId: string): number {
  return world.staff
    .filter((s) => s.clubId === clubId)
    .reduce((sum, s) => sum + s.wageWeeklyUsd, 0);
}

function getClubCommittedPlayerWages(world: WorldSnapshot, clubId: string): number {
  return world.players
    .filter((p) => p.clubId === clubId && p.squadTier !== 'U21')
    .reduce((sum, p) => {
      if (p.loanInfo && p.loanInfo.parentClubId !== clubId) {
        return sum + Math.round(p.wageWeeklyUsd * (p.loanInfo.wageSplitPct / 100));
      }
      return sum + p.wageWeeklyUsd;
    }, 0);
}

function refreshClubSummary(world: WorldSnapshot, club: Club): void {
  const clubStaff = world.staff.filter((s) => s.clubId === club.id);
  club.staffSummary = recomputeClubStaffSummary(club.reputation, clubStaff);
}

/**
 * Hires a staff member from the free-agent staff market, validating role caps and
 * weekly wage budget headroom, adding sensible default coaching assignments if coachable,
 * and immediately recomputing `club.staffSummary`.
 */
export function hireStaffFromMarket(
  world: WorldSnapshot,
  clubId: string,
  staffId: string,
  offer: StaffContractOfferInput,
): { staff?: StaffProfile; error?: string } {
  const club = world.clubs.find((c) => c.id === clubId);
  if (!club) return { error: 'Club not found.' };

  const target = world.staff.find((s) => s.id === staffId);
  if (!target || target.clubId !== FREE_AGENT_STAFF_CLUB_ID) {
    return { error: 'Staff member is not currently available on the staff market.' };
  }

  const wage = Math.round(offer.wageWeeklyUsd);
  const years = Math.max(1, Math.min(4, Math.round(offer.contractYears)));
  if (!Number.isFinite(wage) || wage < 500) {
    return { error: 'Weekly wage must be at least $500/wk.' };
  }

  const existingSameRole = world.staff.filter(
    (s) => s.clubId === clubId && s.role === target.role,
  ).length;
  const cap = STAFF_ROLE_CAPS[target.role] ?? 1;
  if (existingSameRole >= cap) {
    return {
      error: `Club has reached the maximum limit (${cap}) for role ${target.role.replace(/_/g, ' ')}.`,
    };
  }

  const committedTotal =
    getClubCommittedPlayerWages(world, clubId) + getClubCommittedStaffWages(world, clubId);
  if (committedTotal + wage > club.wageBudgetWeeklyUsd) {
    return {
      error: 'Hiring this staff member would exceed the club weekly wage budget.',
    };
  }

  target.clubId = clubId;
  target.wageWeeklyUsd = wage;
  target.contractExpiry = `${world.seasonYear + years}-06-30`;

  world.staffCoachingAssignments ??= [];
  if (isCoachAssignableRole(target.role)) {
    const defaults = getDefaultCoachingAssignments(clubId, [target]);
    world.staffCoachingAssignments.push(...defaults);
  }

  refreshClubSummary(world, club);
  return { staff: target };
}

/** Renews an existing club staff member's contract with wage-budget validation. */
export function renewStaffContract(
  world: WorldSnapshot,
  clubId: string,
  staffId: string,
  offer: StaffContractOfferInput,
): { staff?: StaffProfile; error?: string } {
  const club = world.clubs.find((c) => c.id === clubId);
  if (!club) return { error: 'Club not found.' };

  const target = world.staff.find((s) => s.id === staffId && s.clubId === clubId);
  if (!target) return { error: 'Staff member not found at this club.' };

  const wage = Math.round(offer.wageWeeklyUsd);
  const years = Math.max(1, Math.min(4, Math.round(offer.contractYears)));
  if (!Number.isFinite(wage) || wage < 500) {
    return { error: 'Weekly wage must be at least $500/wk.' };
  }

  const wageDelta = Math.max(0, wage - target.wageWeeklyUsd);
  const committedTotal =
    getClubCommittedPlayerWages(world, clubId) + getClubCommittedStaffWages(world, clubId);
  if (committedTotal + wageDelta > club.wageBudgetWeeklyUsd) {
    return {
      error: 'Renewing this contract would exceed the club weekly wage budget.',
    };
  }

  target.wageWeeklyUsd = wage;
  target.contractExpiry = `${world.seasonYear + years}-06-30`;
  return { staff: target };
}

/**
 * Releases a club staff member, pays a 4-week severance fee (logged in `financeLedger`
 * under `STAFF_WAGES`), cleans up coaching assignments, and recomputes `club.staffSummary`.
 */
export function releaseStaffMember(
  world: WorldSnapshot,
  clubId: string,
  staffId: string,
): { severanceUsd?: number; error?: string } {
  const club = world.clubs.find((c) => c.id === clubId);
  if (!club) return { error: 'Club not found.' };

  const idx = world.staff.findIndex((s) => s.id === staffId && s.clubId === clubId);
  if (idx < 0) return { error: 'Staff member not found at this club.' };

  const [removed] = world.staff.splice(idx, 1);
  const severanceUsd = Math.round(removed.wageWeeklyUsd * 4);
  club.balanceUsd -= severanceUsd;

  world.financeLedger ??= [];
  world.financeLedger.push({
    id: `led-staff-sev-${world.currentDate}-${removed.id}`,
    clubId,
    seasonYear: world.seasonYear,
    month: world.currentDate.slice(0, 7),
    date: world.currentDate,
    category: 'STAFF_WAGES',
    amountUsd: -severanceUsd,
    description: `Mutual termination severance for ${removed.name} (${removed.role.replace(/_/g, ' ')})`,
  });

  if (world.staffCoachingAssignments) {
    world.staffCoachingAssignments = world.staffCoachingAssignments.filter(
      (a) => !(a.clubId === clubId && a.staffId === staffId),
    );
  }

  refreshClubSummary(world, club);
  return { severanceUsd };
}

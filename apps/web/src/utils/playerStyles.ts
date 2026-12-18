import type {
  AgreedPlayingTime,
  Mentality,
  Player,
  PlayerGkAttrs,
  PlayerMentalAttrs,
  PlayerPhysicalAttrs,
  PlayerRoleId,
  PlayerTechnicalAttrs,
  PositionCode,
} from '@fm-web/engine';

export type PositionGroup = 'ALL' | 'GK' | 'DEF' | 'MID' | 'ATT';

const DEF_POSITIONS = new Set<PositionCode>(['DL', 'DC', 'DR', 'WBL', 'WBR']);
const MID_POSITIONS = new Set<PositionCode>(['DM', 'ML', 'MC', 'MR', 'AMC']);
const ATT_POSITIONS = new Set<PositionCode>(['AML', 'AMR', 'ST']);

export function getPositionGroup(pos: PositionCode): Exclude<PositionGroup, 'ALL'> {
  if (pos === 'GK') return 'GK';
  if (DEF_POSITIONS.has(pos)) return 'DEF';
  if (MID_POSITIONS.has(pos)) return 'MID';
  if (ATT_POSITIONS.has(pos)) return 'ATT';
  return 'MID';
}

export function getPositionBadgeClass(pos: PositionCode): string {
  const group = getPositionGroup(pos);
  switch (group) {
    case 'GK':
      return 'bg-amber-500/20 text-amber-300 border-amber-500/40';
    case 'DEF':
      return 'bg-sky-500/20 text-sky-300 border-sky-500/40';
    case 'MID':
      return 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40';
    case 'ATT':
      return 'bg-rose-500/20 text-rose-300 border-rose-500/40';
  }
}

export function getConditionBadgeClass(condition: number): string {
  if (condition >= 85) return 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40';
  if (condition >= 70) return 'bg-lime-500/20 text-lime-300 border-lime-500/40';
  if (condition >= 55) return 'bg-amber-500/20 text-amber-300 border-amber-500/40';
  return 'bg-rose-500/20 text-rose-300 border-rose-500/40';
}

export function getSharpnessBadgeClass(sharpness: number): string {
  if (sharpness >= 80) return 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40';
  if (sharpness >= 60) return 'bg-sky-500/20 text-sky-300 border-sky-500/40';
  return 'bg-amber-500/20 text-amber-300 border-amber-500/40';
}

export function getFatigueBadgeClass(fatigue: number): string {
  if (fatigue <= 15) return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35';
  if (fatigue <= 35) return 'bg-amber-500/15 text-amber-300 border-amber-500/35';
  return 'bg-rose-500/20 text-rose-300 border-rose-500/40';
}

export function getMoraleInfo(morale: number): { label: string; className: string } {
  if (morale >= 82) {
    return { label: 'Superb', className: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40' };
  }
  if (morale >= 68) {
    return { label: 'Very Good', className: 'bg-lime-500/20 text-lime-300 border-lime-500/40' };
  }
  if (morale >= 54) {
    return { label: 'Good', className: 'bg-sky-500/20 text-sky-300 border-sky-500/40' };
  }
  if (morale >= 40) {
    return { label: 'Okay', className: 'bg-amber-500/20 text-amber-300 border-amber-500/40' };
  }
  return { label: 'Poor', className: 'bg-rose-500/20 text-rose-300 border-rose-500/40' };
}

export function getFormBadgeClass(form: number): string {
  if (form >= 7.2) return 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40';
  if (form >= 6.8) return 'bg-sky-500/20 text-sky-300 border-sky-500/40';
  if (form >= 6.3) return 'bg-slate-500/20 text-slate-300 border-slate-500/40';
  return 'bg-rose-500/20 text-rose-300 border-rose-500/40';
}

export function getPositionFamiliarityStyle(proficiency: number): {
  label: string;
  className: string;
  dotColor: string;
} {
  if (proficiency >= 18) {
    return {
      label: 'Natural',
      className: 'bg-emerald-500 text-slate-950 border-emerald-300',
      dotColor: '#10b981',
    };
  }
  if (proficiency >= 14) {
    return {
      label: 'Accomplished',
      className: 'bg-lime-500/85 text-slate-950 border-lime-300',
      dotColor: '#84cc16',
    };
  }
  if (proficiency >= 9) {
    return {
      label: 'Competent',
      className: 'bg-amber-500/85 text-slate-950 border-amber-300',
      dotColor: '#f59e0b',
    };
  }
  if (proficiency >= 5) {
    return {
      label: 'Awkward',
      className: 'bg-orange-500/75 text-white border-orange-300',
      dotColor: '#f97316',
    };
  }
  return {
    label: 'Unfamiliar',
    className: 'bg-slate-700/80 text-slate-300 border-slate-500/60',
    dotColor: '#64748b',
  };
}

export function formatPlayingTime(playingTime: AgreedPlayingTime): string {
  return playingTime
    .toLowerCase()
    .split('_')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

export function isPlayerUnavailable(player: Player): boolean {
  return player.injuryDaysRemaining > 0 || player.suspendedMatches > 0;
}

export const MENTALITY_LABELS: Record<Mentality, string> = {
  VERY_DEFENSIVE: 'Very Defensive',
  DEFENSIVE: 'Defensive',
  CAUTIOUS: 'Cautious',
  BALANCED: 'Balanced',
  POSITIVE: 'Positive',
  ATTACKING: 'Attacking',
  VERY_ATTACKING: 'Very Attacking',
};

export const MENTALITY_ORDER: readonly Mentality[] = [
  'VERY_DEFENSIVE',
  'DEFENSIVE',
  'CAUTIOUS',
  'BALANCED',
  'POSITIVE',
  'ATTACKING',
  'VERY_ATTACKING',
];

export const TECHNICAL_ATTR_META: ReadonlyArray<{
  key: keyof PlayerTechnicalAttrs;
  label: string;
}> = [
  { key: 'corners', label: 'Corners' },
  { key: 'crossing', label: 'Crossing' },
  { key: 'dribbling', label: 'Dribbling' },
  { key: 'finishing', label: 'Finishing' },
  { key: 'firstTouch', label: 'First Touch' },
  { key: 'freeKickTaking', label: 'Free Kick Taking' },
  { key: 'heading', label: 'Heading' },
  { key: 'longShots', label: 'Long Shots' },
  { key: 'longThrows', label: 'Long Throws' },
  { key: 'marking', label: 'Marking' },
  { key: 'passing', label: 'Passing' },
  { key: 'penaltyTaking', label: 'Penalty Taking' },
  { key: 'tackling', label: 'Tackling' },
  { key: 'technique', label: 'Technique' },
];

export const MENTAL_ATTR_META: ReadonlyArray<{
  key: keyof PlayerMentalAttrs;
  label: string;
}> = [
  { key: 'aggression', label: 'Aggression' },
  { key: 'anticipation', label: 'Anticipation' },
  { key: 'bravery', label: 'Bravery' },
  { key: 'composure', label: 'Composure' },
  { key: 'concentration', label: 'Concentration' },
  { key: 'decisions', label: 'Decisions' },
  { key: 'determination', label: 'Determination' },
  { key: 'flair', label: 'Flair' },
  { key: 'leadership', label: 'Leadership' },
  { key: 'offTheBall', label: 'Off The Ball' },
  { key: 'positioning', label: 'Positioning' },
  { key: 'teamwork', label: 'Teamwork' },
  { key: 'vision', label: 'Vision' },
  { key: 'workRate', label: 'Work Rate' },
];

export const PHYSICAL_ATTR_META: ReadonlyArray<{
  key: keyof PlayerPhysicalAttrs;
  label: string;
}> = [
  { key: 'acceleration', label: 'Acceleration' },
  { key: 'agility', label: 'Agility' },
  { key: 'balance', label: 'Balance' },
  { key: 'jumpingReach', label: 'Jumping Reach' },
  { key: 'naturalFitness', label: 'Natural Fitness' },
  { key: 'pace', label: 'Pace' },
  { key: 'stamina', label: 'Stamina' },
  { key: 'strength', label: 'Strength' },
];

export const GK_ATTR_META: ReadonlyArray<{
  key: keyof PlayerGkAttrs;
  label: string;
}> = [
  { key: 'aerialReach', label: 'Aerial Reach' },
  { key: 'commandOfArea', label: 'Command of Area' },
  { key: 'communication', label: 'Communication' },
  { key: 'eccentricity', label: 'Eccentricity' },
  { key: 'firstTouch', label: 'First Touch (GK)' },
  { key: 'handling', label: 'Handling' },
  { key: 'kicking', label: 'Kicking' },
  { key: 'oneOnOnes', label: 'One on Ones' },
  { key: 'reflexes', label: 'Reflexes' },
  { key: 'rushingOut', label: 'Rushing Out' },
];

export function getDefaultRoleForPosition(position: PositionCode): PlayerRoleId {
  switch (position) {
    case 'GK':
      return 'SWEEPER_KEEPER';
    case 'DC':
      return 'CENTRAL_DEFENDER';
    case 'DL':
    case 'DR':
    case 'WBL':
    case 'WBR':
      return 'WING_BACK';
    case 'DM':
      return 'DEEP_LYING_PLAYMAKER';
    case 'MC':
      return 'BOX_TO_BOX';
    case 'AMC':
      return 'ATTACKING_MIDFIELDER';
    case 'ML':
    case 'MR':
    case 'AMR':
      return 'WINGER';
    case 'AML':
      return 'INSIDE_FORWARD';
    case 'ST':
      return 'ADVANCED_FORWARD';
  }
}

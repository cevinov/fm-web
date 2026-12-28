import { clampAttr, createRng, type SeededRng } from '../prng.js';
import {
  POSITION_CODES,
  type AgreedPlayingTime,
  type Club,
  type ClubFacilities,
  type ClubStaffSummary,
  type Fixture,
  type League,
  type Nation,
  type Player,
  type PlayerGkAttrs,
  type PlayerHiddenAttrs,
  type PlayerMentalAttrs,
  type PlayerPhysicalAttrs,
  type PlayerTechnicalAttrs,
  type PositionCode,
  type PreferredFoot,
  type StaffAttributes,
  type StaffProfile,
  type StaffRole,
  type WorldSnapshot,
} from '../types/domain.js';
import {
  FREE_AGENT_CLUB_ID,
  type BoardExpectation,
  type ManagerPerformanceState,
} from '../types/transfers.js';
import type {
  ClubDelegationSettings,
  StaffCoachingAssignment,
} from '../types/m3.js';
import {
  createDefaultClubDelegation,
  generateStaffMarketPool,
  getDefaultCoachingAssignments,
} from '../staff/staff-manager.js';
import { generateU21FixturesForLeague } from '../academy/academy.js';
import type { U21Fixture } from '../types/m3.js';
import { OUTER_WORLD_CLUBS, TOP_FIVE_PYRAMIDS } from './pyramids.js';
import { scheduleLeagueFixtures } from './scheduler.js';
import { generateDomesticCups } from '../competitions/cups.js';
import { generateEuropeanCompetitions } from '../competitions/europe.js';

interface NamePool {
  first: readonly string[];
  last: readonly string[];
}

const NAME_POOLS: Record<string, NamePool> = {
  England: {
    first: [
      'Oliver', 'Harry', 'Jack', 'George', 'Charlie', 'Alfie', 'Callum', 'Liam', 'Mason', 'Ethan',
      'Jude', 'Noah', 'Theo', 'Lewis', 'Reece', 'Harvey', 'Declan', 'Connor', 'Owen', 'Kieran',
      'Toby', 'Finley', 'Ben', 'Sam', 'Ryan', 'Luke', 'Adam', 'Joe', 'Elliot', 'Dominic',
    ],
    last: [
      'Thornton', 'Bramwell', 'Whitaker', 'Ashford', 'Kensington', 'Fletcher', 'Aldridge', 'Hartley',
      'Gallagher', 'Prescott', 'Dawson', 'Maddox', 'Caldwell', 'Pendleton', 'Cartwright', 'Hargreaves',
      'Holloway', 'Redfern', 'Sutton', 'Barton', 'Langford', 'Rowland', 'Benson', 'Vaughan',
      'Clements', 'Chadwick', 'Pritchard', 'Whitfield', 'Barker', 'Hawkins', 'Chamberlain', 'Mercer',
    ],
  },
  Spain: {
    first: [
      'Alejandro', 'Mateo', 'Lucas', 'Hugo', 'Daniel', 'Pablo', 'Alvaro', 'Adrian', 'Diego', 'Sergio',
      'Carlos', 'Javier', 'Iker', 'Unai', 'Marcos', 'Raul', 'Ferran', 'Oscar', 'Ivan', 'David',
      'Ruben', 'Gorka', 'Ander', 'Mikel', 'Hector', 'Enrique', 'Mario', 'Rodrigo', 'Bruno', 'Gonzalo',
    ],
    last: [
      'Vargas', 'Navarro', 'Delgado', 'Serrano', 'Mendoza', 'Cardenas', 'Ortega', 'Castillo',
      'Herrera', 'Dominguez', 'Montero', 'Caballero', 'Iglesias', 'Paredes', 'Aguilar', 'Salazar',
      'Quintero', 'Escobar', 'Fuentes', 'Ibarra', 'Roldan', 'Calvo', 'Carrasco', 'Vega',
      'Bautista', 'Cuevas', 'Soler', 'Pacheco', 'Guerrero', 'Morales', 'Sanz', 'Lozano',
    ],
  },
  France: {
    first: [
      'Lucas', 'Hugo', 'Leo', 'Gabriel', 'Raphael', 'Arthur', 'Louis', 'Jules', 'Antoine', 'Maxime',
      'Théo', 'Enzo', 'Mathis', 'Nolan', 'Baptiste', 'Clement', 'Valentin', 'Romain', 'Adrien', 'Julien',
      'Kylian', 'Yanis', 'Ibrahima', 'Moussa', 'Sacha', 'Bastien', 'Florian', 'Damien', 'Thomas', 'Axel',
    ],
    last: [
      'Moreau', 'Lefevre', 'Laurent', 'Chevalier', 'Mercier', 'Fontaine', 'Rousseau', 'Garnier',
      'Vasseur', 'Delacroix', 'Marchand', 'Bouchard', 'Pelletier', 'Perrot', 'Gauthier', 'Lemaire',
      'Dufour', 'Beaumont', 'Carpentier', 'Lacroix', 'Deschamps', 'Faure', 'Blanchard', 'Girard',
      'Riviere', 'Toussaint', 'Diallo', 'Traore', 'Konate', 'Bamba', 'Cisse', 'Ndiaye',
    ],
  },
  Italy: {
    first: [
      'Lorenzo', 'Matteo', 'Alessandro', 'Francesco', 'Leonardo', 'Mattia', 'Andrea', 'Gabriele', 'Riccardo', 'Tommaso',
      'Federico', 'Davide', 'Simone', 'Marco', 'Luca', 'Filippo', 'Nicolo', 'Giacomo', 'Edoardo', 'Pietro',
      'Stefano', 'Daniele', 'Gianluca', 'Manuel', 'Christian', 'Alberto', 'Samuele', 'Roberto', 'Fabio', 'Valerio',
    ],
    last: [
      'Conti', 'Moretti', 'Ferraro', 'Marchetti', 'Bellini', 'Rinaldi', 'Lombardi', 'Galli',
      'Fontana', 'Sartori', 'Caruso', 'Barbieri', 'De Santis', 'Pellegrini', 'Mancini', 'Fabbri',
      'Cattaneo', 'Benedetti', 'Vitali', 'Sorrentino', 'Greco', 'Rizzo', 'Barone', 'Pagano',
      'Palmieri', 'Giordano', 'Amico', 'Silvestri', 'Donati', 'Marini', 'Neri', 'Parisi',
    ],
  },
  Germany: {
    first: [
      'Lukas', 'Jonas', 'Leon', 'Finn', 'Niklas', 'Tim', 'Jan', 'Julian', 'Felix', 'Maximilian',
      'Moritz', 'Tobias', 'Florian', 'Fabian', 'Dominik', 'Philipp', 'Sebastian', 'Bastian', 'Marvin', 'Kevin',
      'Kai', 'Nico', 'Timo', 'Lennart', 'Patrick', 'Yannick', 'Marcel', 'Pascal', 'Stefan', 'Hannes',
    ],
    last: [
      'Richter', 'Braun', 'Hofmann', 'Schmitt', 'Hartmann', 'Krueger', 'Schreiber', 'Keller',
      'Vogel', 'Sommer', 'Baumann', 'Albrecht', 'Seidel', 'Ziegler', 'Dietrich', 'Kramer',
      'Schuster', 'Brandt', 'Reinhardt', 'Kuhn', 'Engel', 'Lorenz', 'Bauer', 'Lehmann',
      'Fuchs', 'Beck', 'Winkler', 'Stein', 'Berger', 'Zimmermann', 'Voigt', 'Otto',
    ],
  },
  Lusophone: {
    first: [
      'Diogo', 'Tiago', 'Joao', 'Pedro', 'Rafael', 'Goncalo', 'Bernardo', 'Bruno', 'Andre', 'Matheus',
      'Gabriel', 'Lucas', 'Vinicius', 'Felipe', 'Gustavo', 'Thiago', 'Rodrigo', 'Caio', 'Danilo', 'Igor',
    ],
    last: [
      'Silva', 'Santos', 'Oliveira', 'Pereira', 'Costa', 'Rodrigues', 'Martins', 'Ferreira',
      'Almeida', 'Ribeiro', 'Carvalho', 'Gomes', 'Teixeira', 'Mendes', 'Barbosa', 'Cardoso',
      'Nunes', 'Moreira', 'Pinheiro', 'Machado', 'Sousa', 'Vieira', 'Fonseca', 'Araujo',
    ],
  },
  SouthAmerica: {
    first: [
      'Santiago', 'Matias', 'Nicolas', 'Tomas', 'Lautaro', 'Julian', 'Facundo', 'Franco', 'Nahuel', 'Agustin',
      'Emiliano', 'Juan', 'Federico', 'Valentin', 'Sebastian', 'Rodrigo', 'Andres', 'Camilo', 'Mateo', 'Thiago',
    ],
    last: [
      'Gomez', 'Fernandez', 'Lopez', 'Diaz', 'Martinez', 'Romero', 'Sosa', 'Torres',
      'Acosta', 'Benitez', 'Medina', 'Pereyra', 'Gimenez', 'Rojas', 'Bustos', 'Alvarez',
      'Correa', 'Molina', 'Castro', 'Godoy', 'Cardona', 'Valdez', 'Salinas', 'Herrera',
    ],
  },
  LowCountries: {
    first: [
      'Daan', 'Sem', 'Bram', 'Luuk', 'Tijn', 'Stijn', 'Joris', 'Wout', 'Koen', 'Ruben',
      'Thibaut', 'Youri', 'Arthur', 'Matteo', 'Niels', 'Sander', 'Jelle', 'Thomas', 'Lars', 'Max',
    ],
    last: [
      'De Vries', 'Van Dijk', 'Bakker', 'Visser', 'Jansen', 'De Boer', 'Vermeer', 'Hendriks',
      'Van den Berg', 'Koster', 'Vermeulen', 'Peeters', 'Janssens', 'Maes', 'Mertens', 'Claes',
      'Willems', 'Goossens', 'De Smet', 'Bogaert', 'Hermans', 'Lammens', 'Smeets', 'Bos',
    ],
  },
  Nordic: {
    first: [
      'Mikkel', 'Kasper', 'Rasmus', 'Anders', 'Henrik', 'Sander', 'Emil', 'Oskar', 'Magnus', 'Viktor',
      'Jonas', 'Filip', 'Erik', 'Tobias', 'Kristian', 'Joakim', 'Mads', 'Lasse', 'Elias', 'Isak',
    ],
    last: [
      'Nielsen', 'Jensen', 'Hansen', 'Pedersen', 'Andersen', 'Christensen', 'Larsen', 'Sorensen',
      'Solberg', 'Johansen', 'Olsen', 'Karlsen', 'Lindqvist', 'Bergstrom', 'Ekstrom', 'Nystrom',
      'Holm', 'Lund', 'Dahl', 'Strand', 'Haugen', 'Bakke', 'Moen', 'Aas',
    ],
  },
  CentralEast: {
    first: [
      'Luka', 'Marko', 'Ivan', 'Josip', 'Ante', 'Mateo', 'Jakub', 'Piotr', 'Tomas', 'Ondrej',
      'Stefan', 'Florian', 'Dominik', 'Jan', 'Filip', 'Kacper', 'Mateusz', 'Adam', 'Martin', 'Marek',
    ],
    last: [
      'Kovacic', 'Babic', 'Horvat', 'Novak', 'Kovac', 'Petrovic', 'Kowalski', 'Wisniewski',
      'Wojcik', 'Zielinski', 'Dvorak', 'Svoboda', 'Prochazka', 'Kral', 'Gruber', 'Huber',
      'Bauer', 'Hofer', 'Steiner', 'Moser', 'Bozic', 'Juretic', 'Radic', 'Mlakar',
    ],
  },
  EastAsia: {
    first: [
      'Haruto', 'Ren', 'Sota', 'Kaito', 'Takumi', 'Riku', 'Yuto', 'Daiki', 'Min-Jun', 'Seo-Jun',
      'Ji-Hoon', 'Hyun-Woo', 'Jae-Sung', 'Kang-In', 'Shota', 'Koji', 'Hinata', 'Tsubasa', 'Kenji', 'Dong-Won',
    ],
    last: [
      'Tanaka', 'Suzuki', 'Takahashi', 'Watanabe', 'Ito', 'Nakamura', 'Kobayashi', 'Kato',
      'Yoshida', 'Yamamoto', 'Kim', 'Lee', 'Park', 'Choi', 'Jung', 'Kang',
      'Cho', 'Yoon', 'Jang', 'Lim', 'Sato', 'Kubo', 'Hwang', 'Son',
    ],
  },
};

const NATION_TO_POOL: Record<string, string> = {
  England: 'England',
  Scotland: 'England',
  Spain: 'Spain',
  France: 'France',
  Italy: 'Italy',
  Germany: 'Germany',
  Portugal: 'Lusophone',
  Brazil: 'Lusophone',
  Argentina: 'SouthAmerica',
  Uruguay: 'SouthAmerica',
  Colombia: 'SouthAmerica',
  Mexico: 'SouthAmerica',
  USA: 'England',
  Netherlands: 'LowCountries',
  Belgium: 'LowCountries',
  Denmark: 'Nordic',
  Norway: 'Nordic',
  Sweden: 'Nordic',
  Austria: 'Germany',
  Switzerland: 'Germany',
  Croatia: 'CentralEast',
  Poland: 'CentralEast',
  Czechia: 'CentralEast',
  Ukraine: 'CentralEast',
  Turkey: 'CentralEast',
  Greece: 'Italy',
  Japan: 'EastAsia',
  'South Korea': 'EastAsia',
};

const FOREIGN_NATIONALITIES: readonly string[] = [
  'Portugal', 'Netherlands', 'Brazil', 'Argentina', 'Belgium', 'Scotland', 'Croatia',
  'Denmark', 'Norway', 'Sweden', 'Colombia', 'Uruguay', 'Austria', 'Switzerland',
  'Poland', 'Japan', 'South Korea', 'England', 'Spain', 'France', 'Italy', 'Germany',
];

type SquadSlotTier = 'STAR' | 'IMPORTANT' | 'REGULAR' | 'SQUAD' | 'IMPACT' | 'FRINGE' | 'YOUTH';

interface SquadSlotSpec {
  position: PositionCode;
  tier: SquadSlotTier;
  shirt: number;
}

const PLAYABLE_SQUAD_TEMPLATE: readonly SquadSlotSpec[] = [
  // 3 GK
  { position: 'GK', tier: 'IMPORTANT', shirt: 1 },
  { position: 'GK', tier: 'SQUAD', shirt: 13 },
  { position: 'GK', tier: 'YOUTH', shirt: 25 },
  // 8 DEF (2 DL, 4 DC, 2 DR)
  { position: 'DL', tier: 'REGULAR', shirt: 3 },
  { position: 'DL', tier: 'SQUAD', shirt: 15 },
  { position: 'DC', tier: 'STAR', shirt: 4 },
  { position: 'DC', tier: 'IMPORTANT', shirt: 5 },
  { position: 'DC', tier: 'SQUAD', shirt: 14 },
  { position: 'DC', tier: 'FRINGE', shirt: 24 },
  { position: 'DR', tier: 'REGULAR', shirt: 2 },
  { position: 'DR', tier: 'IMPACT', shirt: 12 },
  // 8 MID (2 DM, 3 MC, 2 AMC, 1 ML)
  { position: 'DM', tier: 'IMPORTANT', shirt: 6 },
  { position: 'DM', tier: 'SQUAD', shirt: 16 },
  { position: 'MC', tier: 'STAR', shirt: 8 },
  { position: 'MC', tier: 'REGULAR', shirt: 18 },
  { position: 'MC', tier: 'YOUTH', shirt: 26 },
  { position: 'AMC', tier: 'STAR', shirt: 10 },
  { position: 'AMC', tier: 'IMPACT', shirt: 20 },
  { position: 'ML', tier: 'SQUAD', shirt: 17 },
  // 7 ATT (2 AML, 2 AMR, 3 ST)
  { position: 'AML', tier: 'IMPORTANT', shirt: 11 },
  { position: 'AML', tier: 'YOUTH', shirt: 22 },
  { position: 'AMR', tier: 'REGULAR', shirt: 7 },
  { position: 'AMR', tier: 'IMPACT', shirt: 19 },
  { position: 'ST', tier: 'STAR', shirt: 9 },
  { position: 'ST', tier: 'IMPACT', shirt: 21 },
  { position: 'ST', tier: 'FRINGE', shirt: 23 },
];

const OUTER_SQUAD_TEMPLATE: readonly SquadSlotSpec[] = [
  { position: 'GK', tier: 'IMPORTANT', shirt: 1 },
  { position: 'GK', tier: 'SQUAD', shirt: 13 },
  { position: 'DL', tier: 'REGULAR', shirt: 3 },
  { position: 'DC', tier: 'STAR', shirt: 4 },
  { position: 'DC', tier: 'IMPORTANT', shirt: 5 },
  { position: 'DC', tier: 'SQUAD', shirt: 14 },
  { position: 'DC', tier: 'FRINGE', shirt: 24 },
  { position: 'DR', tier: 'REGULAR', shirt: 2 },
  { position: 'DM', tier: 'IMPORTANT', shirt: 6 },
  { position: 'MC', tier: 'STAR', shirt: 8 },
  { position: 'MC', tier: 'REGULAR', shirt: 18 },
  { position: 'MC', tier: 'SQUAD', shirt: 16 },
  { position: 'AMC', tier: 'STAR', shirt: 10 },
  { position: 'AMC', tier: 'IMPACT', shirt: 20 },
  { position: 'AML', tier: 'IMPORTANT', shirt: 11 },
  { position: 'AML', tier: 'FRINGE', shirt: 22 },
  { position: 'AMR', tier: 'REGULAR', shirt: 7 },
  { position: 'AMR', tier: 'IMPACT', shirt: 19 },
  { position: 'ST', tier: 'STAR', shirt: 9 },
  { position: 'ST', tier: 'IMPACT', shirt: 21 },
];

const SECONDARY_POSITIONS: Record<PositionCode, Partial<Record<PositionCode, number>>> = {
  GK: {},
  DL: { WBL: 17, ML: 14, DC: 11 },
  DC: { DM: 11, DL: 9, DR: 9 },
  DR: { WBR: 17, MR: 14, DC: 11 },
  WBL: { DL: 18, ML: 16, AML: 12 },
  DM: { MC: 16, DC: 12 },
  WBR: { DR: 18, MR: 16, AMR: 12 },
  ML: { AML: 17, WBL: 14, MC: 11 },
  MC: { DM: 15, AMC: 15, ML: 10, MR: 10 },
  MR: { AMR: 17, WBR: 14, MC: 11 },
  AML: { ML: 17, AMR: 14, AMC: 14, ST: 12 },
  AMC: { MC: 15, AML: 14, AMR: 14, ST: 12 },
  AMR: { MR: 17, AML: 14, AMC: 14, ST: 12 },
  ST: { AML: 12, AMR: 12, AMC: 12 },
};

const TIER_CA_OFFSET: Record<SquadSlotTier, number> = {
  STAR: 11,
  IMPORTANT: 6,
  REGULAR: 1,
  SQUAD: -5,
  IMPACT: -7,
  FRINGE: -12,
  YOUTH: -18,
};

const TIER_PLAYING_TIME: Record<SquadSlotTier, AgreedPlayingTime> = {
  STAR: 'STAR_PLAYER',
  IMPORTANT: 'IMPORTANT_PLAYER',
  REGULAR: 'REGULAR_STARTER',
  SQUAD: 'SQUAD_PLAYER',
  IMPACT: 'IMPACT_SUB',
  FRINGE: 'FRINGE_PLAYER',
  YOUTH: 'YOUTH_PROSPECT',
};

const TIER_AGE_RANGE: Record<SquadSlotTier, readonly [number, number]> = {
  STAR: [23, 29],
  IMPORTANT: [22, 30],
  REGULAR: [21, 31],
  SQUAD: [21, 32],
  IMPACT: [20, 28],
  FRINGE: [22, 34],
  YOUTH: [17, 20],
};

export function generatePersonName(nationality: string, rng: SeededRng): { name: string; shortName: string } {
  const poolKey = NATION_TO_POOL[nationality] ?? 'England';
  const pool = NAME_POOLS[poolKey];
  const rawFirst = rng.pick(pool.first);
  const rawLast = rng.pick(pool.last);
  const first = rawFirst.charAt(0).toUpperCase() + rawFirst.slice(1);
  const last = rawLast.charAt(0).toUpperCase() + rawLast.slice(1);
  return {
    name: `${first} ${last}`,
    shortName: `${first.charAt(0)}. ${last}`,
  };
}

export function pickPreferredFoot(position: PositionCode, rng: SeededRng): PreferredFoot {
  const roll = rng.next();
  if (position === 'DL' || position === 'WBL' || position === 'ML') {
    if (roll < 0.72) return 'LEFT';
    if (roll < 0.86) return 'BOTH';
    return 'RIGHT';
  }
  if (position === 'DR' || position === 'WBR' || position === 'MR') {
    if (roll < 0.72) return 'RIGHT';
    if (roll < 0.86) return 'BOTH';
    return 'LEFT';
  }
  if (roll < 0.65) return 'RIGHT';
  if (roll < 0.9) return 'LEFT';
  return 'BOTH';
}

export function buildPositionsMap(primary: PositionCode, rng: SeededRng): Record<PositionCode, number> {
  const map = {} as Record<PositionCode, number>;
  const secondary = SECONDARY_POSITIONS[primary];

  for (const code of POSITION_CODES) {
    if (code === primary) {
      map[code] = 20;
    } else if (primary === 'GK') {
      map[code] = rng.int(1, 2);
    } else if (code === 'GK') {
      map[code] = rng.int(1, 3);
    } else if (secondary[code] !== undefined) {
      map[code] = clampAttr(secondary[code]! + rng.int(-1, 1));
    } else {
      map[code] = rng.int(1, 5);
    }
  }
  return map;
}

type PositionGroup = 'GK' | 'FB' | 'CB' | 'DM' | 'CM' | 'AM' | 'WING' | 'ST';

function getPositionGroup(pos: PositionCode): PositionGroup {
  if (pos === 'GK') return 'GK';
  if (pos === 'DL' || pos === 'DR' || pos === 'WBL' || pos === 'WBR') return 'FB';
  if (pos === 'DC') return 'CB';
  if (pos === 'DM') return 'DM';
  if (pos === 'MC') return 'CM';
  if (pos === 'AMC') return 'AM';
  if (pos === 'ML' || pos === 'MR' || pos === 'AML' || pos === 'AMR') return 'WING';
  return 'ST';
}

export function generateAttributesForPlayer(
  position: PositionCode,
  ca: number,
  pa: number,
  age: number,
  rng: SeededRng,
): {
  technical: PlayerTechnicalAttrs;
  mental: PlayerMentalAttrs;
  physical: PlayerPhysicalAttrs;
  goalkeeping: PlayerGkAttrs;
  hidden: PlayerHiddenAttrs;
} {
  const group = getPositionGroup(position);
  // Base 1..20 anchor: CA 70 -> ~8.2, CA 110 -> ~10.8, CA 150 -> ~13.4, CA 175 -> ~15.0
  const base = 3.7 + (ca / 200) * 12.9;
  const roll = (offset: number, spread = 1.5): number =>
    clampAttr(base + offset + rng.gaussian(0, spread));

  const isGk = group === 'GK';
  const isDef = group === 'CB' || group === 'FB' || group === 'DM';
  const isMid = group === 'CM' || group === 'AM' || group === 'DM';
  const isAtt = group === 'ST' || group === 'WING' || group === 'AM';

  const technical: PlayerTechnicalAttrs = isGk
    ? {
        corners: roll(-7),
        crossing: roll(-7),
        dribbling: roll(-6),
        finishing: roll(-8),
        firstTouch: roll(-2),
        freeKickTaking: roll(-5),
        heading: roll(-5),
        longShots: roll(-7),
        longThrows: roll(-3),
        marking: roll(-8),
        passing: roll(-1),
        penaltyTaking: roll(-6),
        tackling: roll(-7),
        technique: roll(-3),
      }
    : {
        corners: roll(group === 'AM' || group === 'WING' ? 1.5 : -2),
        crossing: roll(group === 'FB' || group === 'WING' ? 2.5 : -2),
        dribbling: roll(group === 'WING' || group === 'AM' ? 2.5 : group === 'CB' ? -3 : 0.5),
        finishing: roll(group === 'ST' ? 3.2 : group === 'AM' || group === 'WING' ? 1.2 : -3.5),
        firstTouch: roll(isAtt || isMid ? 1.5 : -0.5),
        freeKickTaking: roll(group === 'AM' || group === 'CM' ? 1 : -2.5),
        heading: roll(group === 'CB' || group === 'ST' ? 2.5 : -1.5),
        longShots: roll(group === 'CM' || group === 'AM' ? 1.5 : -1.5),
        longThrows: roll(group === 'FB' ? 1 : -3),
        marking: roll(group === 'CB' ? 3.2 : isDef ? 2 : -4),
        passing: roll(group === 'CM' || group === 'AM' || group === 'DM' ? 2.2 : 0),
        penaltyTaking: roll(group === 'ST' || group === 'AM' ? 1.5 : -2),
        tackling: roll(isDef ? 2.8 : group === 'CM' ? 1 : -4),
        technique: roll(isAtt || isMid ? 1.8 : -0.5),
      };

  const mental: PlayerMentalAttrs = {
    aggression: roll(group === 'CB' || group === 'DM' ? 1.5 : -0.5, 2.1),
    anticipation: roll(isGk ? 1 : 1.2),
    bravery: roll(group === 'CB' || isGk ? 2 : 0, 2.0),
    composure: roll(group === 'ST' || group === 'AM' || group === 'CM' ? 1.5 : 0.5),
    concentration: roll(isDef || isGk ? 1.5 : 0.5),
    decisions: roll(1.2),
    determination: roll(1.0, 2.2),
    flair: roll(group === 'WING' || group === 'AM' ? 2.8 : group === 'CB' ? -4 : 0, 2.2),
    leadership: roll(age >= 27 ? 1.8 : -1.5, 2.5),
    offTheBall: roll(isGk ? -7 : isAtt ? 2.5 : 0),
    positioning: roll(isDef || isGk ? 2.4 : -2.5),
    teamwork: roll(group === 'CM' || group === 'DM' || group === 'FB' ? 1.8 : 0.5),
    vision: roll(group === 'AM' || group === 'CM' ? 2.5 : isGk ? -2 : -0.5),
    workRate: roll(group === 'FB' || group === 'DM' || group === 'CM' ? 2.0 : 0.5),
  };

  const agePacePenalty = age > 30 ? -(age - 30) * 0.65 : 0;
  const physical: PlayerPhysicalAttrs = {
    acceleration: roll((group === 'WING' || group === 'FB' ? 2.4 : group === 'CB' ? -0.5 : 0.5) + agePacePenalty),
    agility: roll(group === 'WING' || group === 'AM' || isGk ? 1.8 : 0),
    balance: roll(1.0),
    jumpingReach: roll(group === 'CB' || isGk || group === 'ST' ? 2.2 : -1.5, 1.8),
    naturalFitness: roll(1.2, 1.8),
    pace: roll((group === 'WING' || group === 'FB' ? 2.4 : group === 'CB' ? -0.4 : 0.5) + agePacePenalty),
    stamina: roll(isGk ? -2 : group === 'FB' || group === 'CM' || group === 'DM' ? 2.2 : 0.6),
    strength: roll(group === 'CB' || group === 'ST' || group === 'DM' ? 2.2 : -1.0, 1.8),
  };

  const goalkeeping: PlayerGkAttrs = isGk
    ? {
        aerialReach: roll(2.0),
        commandOfArea: roll(1.8),
        communication: roll(1.6),
        eccentricity: clampAttr(rng.int(4, 14)),
        firstTouch: roll(0.2),
        handling: roll(2.4),
        kicking: roll(1.2),
        oneOnOnes: roll(2.2),
        reflexes: roll(2.6),
        rushingOut: roll(1.2),
      }
    : {
        aerialReach: rng.int(1, 3),
        commandOfArea: rng.int(1, 3),
        communication: rng.int(1, 4),
        eccentricity: rng.int(1, 4),
        firstTouch: technical.firstTouch,
        handling: rng.int(1, 3),
        kicking: rng.int(1, 4),
        oneOnOnes: rng.int(1, 3),
        reflexes: rng.int(1, 3),
        rushingOut: rng.int(1, 3),
      };

  const hidden: PlayerHiddenAttrs = {
    ca,
    pa,
    consistency: clampAttr(8 + (ca / 200) * 8 + rng.gaussian(0, 1.8)),
    importantMatches: clampAttr(8 + (ca / 200) * 7 + rng.gaussian(0, 2.0)),
    injuryProneness: clampAttr(rng.gaussian(8, 3.2)),
    professionalism: clampAttr(10 + (ca / 200) * 5 + rng.gaussian(0, 2.2)),
    ambition: clampAttr(10 + (pa / 200) * 5 + rng.gaussian(0, 2.2)),
    loyalty: clampAttr(rng.gaussian(11, 2.8)),
    temperament: clampAttr(rng.gaussian(12, 2.5)),
    adaptability: clampAttr(rng.gaussian(12, 2.4)),
  };

  return { technical, mental, physical, goalkeeping, hidden };
}

export function estimateMarketValueUsd(ca: number, pa: number, age: number, rng: SeededRng): number {
  const effectiveAbility = ca * 0.72 + pa * 0.28;
  const ageFactor =
    age <= 21 ? 1.25 : age <= 26 ? 1.15 : age <= 29 ? 0.95 : age <= 32 ? 0.6 : 0.3;
  const raw = Math.pow(Math.max(0.1, effectiveAbility - 50) / 130, 3.35) * 95_000_000 * ageFactor;
  const jittered = Math.max(120_000, raw * rng.float(0.88, 1.12));
  const step = jittered >= 5_000_000 ? 100_000 : 25_000;
  return Math.round(jittered / step) * step;
}

export function estimateWeeklyWageUsd(ca: number, clubReputation: number, rng: SeededRng): number {
  const tierFactor = 0.45 + Math.pow(Math.max(0, clubReputation - 3500) / 6000, 1.45) * 1.45;
  const raw = Math.pow(Math.max(0.1, ca - 45) / 145, 2.85) * 210_000 * tierFactor;
  const floor = clubReputation < 4200 ? 750 : 1_500;
  const clamped = Math.max(floor, raw * rng.float(0.85, 1.15));
  return Math.round(clamped / 250) * 250;
}

function generateFacilities(reputation: number, rng: SeededRng): ClubFacilities {
  const norm = Math.max(0, Math.min(1, (reputation - 4000) / 5200));
  const base = 6.5 + norm * 12.0;
  return {
    training: clampAttr(base + rng.gaussian(0, 1.1)),
    youth: clampAttr(base + rng.gaussian(0, 1.3)),
    medical: clampAttr(base + rng.gaussian(0, 1.1)),
    youthRecruitment: clampAttr(base + rng.gaussian(0, 1.4)),
    juniorCoaching: clampAttr(base + rng.gaussian(0, 1.3)),
  };
}

function generateStaffForClub(
  clubId: string,
  clubReputation: number,
  homeNationality: string,
  isOuterWorld: boolean,
  seasonStartYear: number,
  rng: SeededRng,
): { staff: StaffProfile[]; staffSummary: ClubStaffSummary } {
  const roles: StaffRole[] = isOuterWorld
    ? ['ASSISTANT_MANAGER', 'COACH', 'CHIEF_PHYSIO']
    : [
        'ASSISTANT_MANAGER',
        'HEAD_OF_YOUTH',
        'COACH',
        'GK_COACH',
        'FITNESS_COACH',
        'CHIEF_SCOUT',
        'CHIEF_PHYSIO',
        ...(clubReputation >= 7500 ? (['DIRECTOR_OF_FOOTBALL'] as const) : []),
      ];

  const norm = Math.max(0, Math.min(1, (clubReputation - 4000) / 5200));
  const base = 6.5 + norm * 11.5;

  const staff: StaffProfile[] = roles.map((role, idx) => {
    const nat = rng.next() < 0.72 ? homeNationality : rng.pick(FOREIGN_NATIONALITIES);
    const { name } = generatePersonName(nat, rng);
    const age = rng.int(34, 64);
    const r = (boost = 0): number => clampAttr(base + boost + rng.gaussian(0, 1.6));

    const attributes: StaffAttributes = {
      attacking: r(role === 'COACH' || role === 'ASSISTANT_MANAGER' ? 1.5 : -2),
      defending: r(role === 'COACH' || role === 'ASSISTANT_MANAGER' ? 1.5 : -2),
      tactical: r(role === 'ASSISTANT_MANAGER' || role === 'COACH' ? 2.0 : -2),
      technical: r(role === 'COACH' ? 2.0 : -1.5),
      mental: r(role === 'ASSISTANT_MANAGER' ? 1.5 : 0),
      fitness: r(role === 'FITNESS_COACH' ? 3.0 : -2),
      goalkeeping: r(role === 'GK_COACH' ? 3.5 : -5),
      workingWithYoungsters: r(role === 'HEAD_OF_YOUTH' ? 3.0 : 0),
      judgingPlayerAbility: r(role === 'CHIEF_SCOUT' || role === 'DIRECTOR_OF_FOOTBALL' ? 2.8 : 0),
      judgingPlayerPotential: r(role === 'CHIEF_SCOUT' || role === 'HEAD_OF_YOUTH' ? 2.8 : 0),
      tacticalKnowledge: r(role === 'ASSISTANT_MANAGER' ? 2.5 : 0),
      physiotherapy: r(role === 'CHIEF_PHYSIO' ? 3.2 : -5),
      sportsScience: r(role === 'FITNESS_COACH' || role === 'CHIEF_PHYSIO' ? 2.5 : -4),
      motivating: r(role === 'ASSISTANT_MANAGER' || role === 'COACH' ? 1.8 : 0),
      determination: r(1.0),
      levelOfDiscipline: r(1.0),
    };

    const staffBaseWage =
      clubReputation < 4200
        ? 1_250 + Math.max(0, (clubReputation - 3000) / 1200) * 2_750
        : 4_000 + norm * 32_000;
    const wageWeeklyUsd = Math.round(Math.max(1_000, staffBaseWage * rng.float(0.75, 1.25)) / 250) * 250;

    return {
      id: `staff-${clubId}-${idx + 1}`,
      clubId,
      name,
      nationality: nat,
      age,
      role,
      attributes,
      wageWeeklyUsd,
      contractExpiry: `${seasonStartYear + rng.int(1, 4)}-06-30`,
      reputation: Math.round(clubReputation * rng.float(0.75, 0.95)),
    };
  });

  const avg = (vals: number[]): number =>
    vals.length === 0 ? clampAttr(base) : clampAttr(vals.reduce((s, v) => s + v, 0) / vals.length);

  const coaches = staff.filter((s) =>
    s.role === 'COACH' || s.role === 'ASSISTANT_MANAGER' || s.role === 'GK_COACH' || s.role === 'FITNESS_COACH',
  );
  const tacticalStaff = staff.filter((s) => s.role === 'ASSISTANT_MANAGER' || s.role === 'COACH');
  const medicalStaff = staff.filter((s) => s.role === 'CHIEF_PHYSIO' || s.role === 'PHYSIO');
  const scienceStaff = staff.filter((s) => s.role === 'FITNESS_COACH' || s.role === 'CHIEF_PHYSIO');
  const scoutingStaff = staff.filter((s) => s.role === 'CHIEF_SCOUT' || s.role === 'SCOUT' || s.role === 'DIRECTOR_OF_FOOTBALL');
  const youthStaff = staff.filter((s) => s.role === 'HEAD_OF_YOUTH' || s.role === 'COACH');

  const staffSummary: ClubStaffSummary = {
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
      scoutingStaff.map((s) => (s.attributes.judgingPlayerAbility + s.attributes.judgingPlayerPotential) / 2),
    ),
    youthDev: avg(
      youthStaff.map((s) => (s.attributes.workingWithYoungsters * 2 + s.attributes.judgingPlayerPotential) / 3),
    ),
  };

  return { staff, staffSummary };
}

function generateSquadForClub(
  clubId: string,
  clubReputation: number,
  homeNationality: string,
  isOuterWorld: boolean,
  seasonStartYear: number,
  rng: SeededRng,
): Player[] {
  const template = isOuterWorld ? OUTER_SQUAD_TEMPLATE : PLAYABLE_SQUAD_TEMPLATE;
  // Reputation 4200 -> mean CA ~89; rep 6500 -> ~117; rep 9000 -> ~149
  const meanCa = 37 + ((clubReputation - 3500) / 5600) * 114;

  return template.map((slot, idx) => {
    const isDomestic = rng.next() < 0.62;
    const nationality = isDomestic ? homeNationality : rng.pick(FOREIGN_NATIONALITIES);
    const { name, shortName } = generatePersonName(nationality, rng);
    const [minAge, maxAge] = TIER_AGE_RANGE[slot.tier];
    const age = rng.int(minAge, maxAge);
    const birthMonth = String(rng.int(1, 12)).padStart(2, '0');
    const birthDay = String(rng.int(1, 28)).padStart(2, '0');
    const dateOfBirth = `${seasonStartYear - age}-${birthMonth}-${birthDay}`;

    const rawCa = meanCa + TIER_CA_OFFSET[slot.tier] + rng.gaussian(0, 3.5);
    const ca = Math.max(45, Math.min(192, Math.round(rawCa)));
    const youthHeadroom = age <= 21 ? rng.int(14, 34) : age <= 24 ? rng.int(4, 15) : rng.int(0, 5);
    const pa = Math.max(ca, Math.min(200, ca + youthHeadroom));

    const attrs = generateAttributesForPlayer(slot.position, ca, pa, age, rng);
    const marketValueUsd = estimateMarketValueUsd(ca, pa, age, rng);
    const wageWeeklyUsd = estimateWeeklyWageUsd(ca, clubReputation, rng);

    return {
      id: `player-${clubId}-${String(idx + 1).padStart(2, '0')}`,
      clubId,
      name,
      shortName,
      nationality,
      age,
      dateOfBirth,
      preferredFoot: pickPreferredFoot(slot.position, rng),
      positions: buildPositionsMap(slot.position, rng),
      primaryPosition: slot.position,
      technical: attrs.technical,
      mental: attrs.mental,
      physical: attrs.physical,
      goalkeeping: attrs.goalkeeping,
      hidden: attrs.hidden,
      condition: rng.int(92, 100),
      sharpness: rng.int(70, 85),
      fatigue: rng.int(0, 8),
      morale: rng.int(65, 80),
      form: Number(rng.float(6.5, 7.2).toFixed(2)),
      knockSeverity: 0,
      injuryDaysRemaining: 0,
      injuryType: null,
      suspendedMatches: 0,
      shirtNumber: slot.shirt,
      marketValueUsd,
      wageWeeklyUsd,
      contractExpiry: `${seasonStartYear + rng.int(1, 5)}-06-30`,
      agreedPlayingTime: TIER_PLAYING_TIME[slot.tier],
      seasonStats: {
        appearances: 0,
        goals: 0,
        assists: 0,
        yellowCards: 0,
        redCards: 0,
        avgRating: 0,
        minutes: 0,
      },
      recentRatings: [],
      happiness: rng.int(68, 86),
      concerns: [],
    };
  });
}

function buildClubRecord(
  params: {
    id: string;
    slotKey: string;
    name: string;
    shortName: string;
    nationId: string;
    leagueId: string;
    isOuterWorld: boolean;
    primaryColor: string;
    secondaryColor: string;
    reputation: number;
    stadiumName: string;
    stadiumCapacity: number;
    homeNationality: string;
    rivalClubIds: string[];
  },
  seasonStartYear: number,
  clubRng: SeededRng,
): { club: Club; squad: Player[]; staff: StaffProfile[] } {
  const facilities = generateFacilities(params.reputation, clubRng);
  const { staff, staffSummary } = generateStaffForClub(
    params.id,
    params.reputation,
    params.homeNationality,
    params.isOuterWorld,
    seasonStartYear,
    clubRng,
  );
  const squad = generateSquadForClub(
    params.id,
    params.reputation,
    params.homeNationality,
    params.isOuterWorld,
    seasonStartYear,
    clubRng,
  );

  const totalWeeklyWages =
    squad.reduce((sum, p) => sum + p.wageWeeklyUsd, 0) +
    staff.reduce((sum, s) => sum + s.wageWeeklyUsd, 0);
  const wageBudgetWeeklyUsd = Math.round((totalWeeklyWages * clubRng.float(1.14, 1.32)) / 1000) * 1000;

  const repNorm = Math.max(0, (params.reputation - 4000) / 5200);
  const transferBudgetUsd =
    Math.round(
      Math.max(500_000, Math.pow(repNorm, 2.3) * 95_000_000 * clubRng.float(0.85, 1.2)) / 50_000,
    ) * 50_000;
  const balanceUsd = Math.round((transferBudgetUsd * clubRng.float(1.4, 2.2) + wageBudgetWeeklyUsd * 12) / 50_000) * 50_000;

  const club: Club = {
    id: params.id,
    slotKey: params.slotKey,
    name: params.name,
    shortName: params.shortName,
    nationId: params.nationId,
    leagueId: params.leagueId,
    isOuterWorld: params.isOuterWorld,
    primaryColor: params.primaryColor,
    secondaryColor: params.secondaryColor,
    reputation: params.reputation,
    stadiumName: params.stadiumName,
    stadiumCapacity: params.stadiumCapacity,
    balanceUsd,
    transferBudgetUsd,
    wageBudgetWeeklyUsd,
    facilities,
    staffSummary,
    tacticalCohesion: clubRng.int(64, 82),
    rivalClubIds: params.rivalClubIds,
    boardConfidence: clubRng.int(68, 84),
  };

  return { club, squad, staff };
}

const FREE_AGENT_POSITIONS: readonly PositionCode[] = [
  'GK',
  'GK',
  'DL',
  'DC',
  'DC',
  'DC',
  'DC',
  'DR',
  'DM',
  'DM',
  'MC',
  'MC',
  'AMC',
  'ML',
  'AML',
  'AML',
  'AMR',
  'ST',
  'ST',
  'ST',
];

type FreeAgentArchetype = 'VETERAN' | 'PRIME' | 'PROSPECT';

/**
 * Deterministically generates a balanced pool of unattached Free Agents
 * (`clubId: 'free-agent'`, `wageWeeklyUsd: 0`) spanning GK/DEF/MID/FWD and
 * mixing veterans, mid-tier prime depth, and young prospects.
 */
export function generateFreeAgentPool(
  seasonYear: number,
  rng: SeededRng,
  count = 40,
): Player[] {
  const safeCount = Math.max(0, Math.floor(count));
  const pool: Player[] = [];

  for (let i = 0; i < safeCount; i++) {
    const position = FREE_AGENT_POSITIONS[i % FREE_AGENT_POSITIONS.length];
    const nationality = rng.pick(FOREIGN_NATIONALITIES);
    const { name, shortName } = generatePersonName(nationality, rng);

    const archetypeRoll = i % 5;
    const archetype: FreeAgentArchetype =
      archetypeRoll === 0 || archetypeRoll === 3
        ? 'VETERAN'
        : archetypeRoll === 4
          ? 'PROSPECT'
          : 'PRIME';

    let age: number;
    let ca: number;
    let pa: number;
    let playingTime: AgreedPlayingTime;

    if (archetype === 'VETERAN') {
      age = rng.int(30, 35);
      ca = Math.max(70, Math.min(148, Math.round(118 + rng.gaussian(0, 12))));
      pa = Math.max(ca, Math.min(200, ca + rng.int(0, 2)));
      playingTime = ca >= 122 ? 'REGULAR_STARTER' : 'SQUAD_PLAYER';
    } else if (archetype === 'PROSPECT') {
      age = rng.int(18, 22);
      ca = Math.max(60, Math.min(118, Math.round(90 + rng.gaussian(0, 10))));
      pa = Math.max(ca, Math.min(200, ca + rng.int(15, 34)));
      playingTime = 'YOUTH_PROSPECT';
    } else {
      age = rng.int(23, 29);
      ca = Math.max(68, Math.min(140, Math.round(108 + rng.gaussian(0, 12))));
      pa = Math.max(ca, Math.min(200, ca + rng.int(0, 8)));
      playingTime = ca >= 118 ? 'SQUAD_PLAYER' : 'IMPACT_SUB';
    }

    const birthMonth = String(rng.int(1, 12)).padStart(2, '0');
    const birthDay = String(rng.int(1, 28)).padStart(2, '0');
    const dateOfBirth = `${seasonYear - age}-${birthMonth}-${birthDay}`;

    const attrs = generateAttributesForPlayer(position, ca, pa, age, rng);
    const marketValueUsd = estimateMarketValueUsd(ca, pa, age, rng);

    pool.push({
      id: `player-free-agent-${seasonYear}-${String(i + 1).padStart(2, '0')}`,
      clubId: FREE_AGENT_CLUB_ID,
      name,
      shortName,
      nationality,
      age,
      dateOfBirth,
      preferredFoot: pickPreferredFoot(position, rng),
      positions: buildPositionsMap(position, rng),
      primaryPosition: position,
      technical: attrs.technical,
      mental: attrs.mental,
      physical: attrs.physical,
      goalkeeping: attrs.goalkeeping,
      hidden: attrs.hidden,
      condition: rng.int(82, 95),
      sharpness: rng.int(55, 74),
      fatigue: rng.int(0, 6),
      morale: rng.int(58, 74),
      form: Number(rng.float(6.3, 7.0).toFixed(2)),
      knockSeverity: 0,
      injuryDaysRemaining: 0,
      injuryType: null,
      suspendedMatches: 0,
      shirtNumber: 0,
      marketValueUsd,
      wageWeeklyUsd: 0,
      contractExpiry: `${seasonYear}-06-30`,
      agreedPlayingTime: playingTime,
      seasonStats: {
        appearances: 0,
        goals: 0,
        assists: 0,
        yellowCards: 0,
        redCards: 0,
        avgRating: 0,
        minutes: 0,
      },
      recentRatings: [],
      happiness: rng.int(60, 78),
      concerns: [],
      transferStatus: 'NONE',
      askingPriceUsd: null,
      sellOnClubId: null,
      loanInfo: null,
    });
  }

  return pool;
}

/**
 * Creates season league-finish board expectations for every playable club
 * based on its reputation rank within its division.
 */
export function createInitialBoardExpectations(
  leagues: League[],
  clubs: Club[],
  seasonYear: number,
): BoardExpectation[] {
  const expectations: BoardExpectation[] = [];
  const leagueMap = new Map(leagues.map((l) => [l.id, l]));
  const clubsByLeague = new Map<string, Club[]>();

  for (const club of clubs) {
    if (club.isOuterWorld) continue;
    if (!leagueMap.has(club.leagueId)) continue;
    const list = clubsByLeague.get(club.leagueId) ?? [];
    list.push(club);
    clubsByLeague.set(club.leagueId, list);
  }

  for (const league of leagues) {
    const leagueClubs = clubsByLeague.get(league.id) ?? [];
    const ranked = [...leagueClubs].sort((a, b) => {
      if (b.reputation !== a.reputation) return b.reputation - a.reputation;
      return a.id.localeCompare(b.id);
    });
    const teamCount = Math.max(ranked.length, league.teamCount);
    const relegationCutoff = teamCount - league.relegationSpots;
    const midTableCutoff = Math.max(
      Math.ceil(teamCount * 0.55),
      teamCount - league.relegationSpots - league.relegationPlayoffSpots - 2,
    );

    ranked.forEach((club, index) => {
      const rank = index + 1;
      let targetValue: string;
      let targetMaxPosition: number;
      let importance: 'REQUIRED' | 'IMPORTANT' | 'PREFERRED';

      if (league.tier === 1) {
        if (rank <= 2) {
          targetValue = 'TITLE_CHALLENGE';
          targetMaxPosition = Math.min(3, teamCount);
          importance = 'REQUIRED';
        } else if (rank <= 5) {
          targetValue = 'TOP_4';
          targetMaxPosition = Math.min(5, teamCount);
          importance = 'REQUIRED';
        } else if (rank <= Math.ceil(teamCount * 0.5)) {
          targetValue = 'TOP_HALF';
          targetMaxPosition = Math.ceil(teamCount * 0.5);
          importance = 'IMPORTANT';
        } else if (rank <= midTableCutoff) {
          targetValue = 'MID_TABLE';
          targetMaxPosition = Math.min(relegationCutoff - 1, Math.ceil(teamCount * 0.75));
          importance = 'IMPORTANT';
        } else if (league.relegationSpots === 0) {
          targetValue = 'RESPECTABLE_FINISH';
          targetMaxPosition = Math.max(midTableCutoff, Math.ceil(teamCount * 0.85));
          importance = 'IMPORTANT';
        } else {
          targetValue = 'AVOID_RELEGATION';
          targetMaxPosition = relegationCutoff;
          importance = 'REQUIRED';
        }
      } else {
        const promoSpots = Math.max(2, league.promotionSpots);
        const playoffSpots = league.promotionSpots + league.promotionPlayoffSpots;
        if (rank <= promoSpots) {
          targetValue = 'PROMOTION';
          targetMaxPosition = promoSpots;
          importance = 'REQUIRED';
        } else if (rank <= playoffSpots) {
          targetValue = 'PLAYOFFS';
          targetMaxPosition = playoffSpots;
          importance = 'IMPORTANT';
        } else if (rank <= Math.ceil(teamCount * 0.55)) {
          targetValue = 'TOP_HALF';
          targetMaxPosition = Math.ceil(teamCount * 0.55);
          importance = 'IMPORTANT';
        } else if (rank <= midTableCutoff) {
          targetValue = 'MID_TABLE';
          targetMaxPosition = Math.min(relegationCutoff - 1, Math.ceil(teamCount * 0.78));
          importance = 'IMPORTANT';
        } else if (league.relegationSpots === 0) {
          targetValue = 'RESPECTABLE_FINISH';
          targetMaxPosition = Math.max(midTableCutoff, Math.ceil(teamCount * 0.85));
          importance = 'IMPORTANT';
        } else {
          targetValue = 'AVOID_RELEGATION';
          targetMaxPosition = relegationCutoff;
          importance = 'REQUIRED';
        }
      }

      expectations.push({
        id: `exp-${club.id}-${seasonYear}`,
        clubId: club.id,
        seasonYear,
        competitionId: league.id,
        expectationType: 'LEAGUE_FINISH',
        targetValue,
        targetMaxPosition,
        importance,
        boardConfidence: club.boardConfidence ?? 70,
        status: 'ON_TRACK',
      });
    });
  }

  return expectations;
}

/** Creates the initial active manager performance state for a new career or migrated save. */
export function createDefaultManagerState(): ManagerPerformanceState {
  return {
    performanceScore: 70,
    grade: 'B',
    lossStreak: 0,
    winStreak: 0,
    ultimatum: null,
    status: 'ACTIVE',
    sackReason: null,
    careerRecord: {
      played: 0,
      won: 0,
      drawn: 0,
      lost: 0,
      goalsFor: 0,
      goalsAgainst: 0,
    },
    lastWarningDate: null,
  };
}

/**
 * Deterministically generates a complete Top-5 European 2-tier football world
 * (5 nations, 10 leagues, 198 playable clubs, 48 outer-world clubs, squads,
 * 40 Free Agents, baseline staff/facilities, board expectations, manager state,
 * and FIFA-break-aware double round-robin fixtures).
 */
export function generateStarterWorld(seed: number, seasonStartYear = 2025): WorldSnapshot {
  const rootRng = createRng(seed);
  const nations: Nation[] = [];
  const leagues: League[] = [];
  const clubs: Club[] = [];
  const players: Player[] = [];
  const staff: StaffProfile[] = [];
  const fixtures: Fixture[] = [];

  const derbyPairs = new Set<string>();
  let clubSalt = 101;

  for (const nationCfg of TOP_FIVE_PYRAMIDS) {
    nations.push({
      id: nationCfg.id,
      code: nationCfg.code,
      name: nationCfg.name,
      reputation: nationCfg.reputation,
    });

    for (const leagueCfg of nationCfg.leagues) {
      const league: League = {
        id: leagueCfg.id,
        slotKey: leagueCfg.slotKey,
        nationId: nationCfg.id,
        name: leagueCfg.name,
        tier: leagueCfg.tier,
        teamCount: leagueCfg.teamCount,
        promotionSpots: leagueCfg.promotionSpots,
        promotionPlayoffSpots: leagueCfg.promotionPlayoffSpots,
        relegationSpots: leagueCfg.relegationSpots,
        relegationPlayoffSpots: leagueCfg.relegationPlayoffSpots,
        reputation: leagueCfg.reputation,
      };
      leagues.push(league);

      const leagueClubIds: string[] = [];
      for (let i = 0; i < leagueCfg.clubs.length; i++) {
        const tmpl = leagueCfg.clubs[i];
        const clubId = `club-${tmpl.slotKey}`;
        leagueClubIds.push(clubId);

        // Pair adjacent clubs in the league seed table as local/competitive rivals
        const partnerIdx = i % 2 === 0 ? i + 1 : i - 1;
        const rivalIds: string[] = [];
        if (partnerIdx >= 0 && partnerIdx < leagueCfg.clubs.length) {
          const rivalId = `club-${leagueCfg.clubs[partnerIdx].slotKey}`;
          rivalIds.push(rivalId);
          derbyPairs.add(`${clubId}|${rivalId}`);
        }

        const clubRng = rootRng.fork(clubSalt++);
        const built = buildClubRecord(
          {
            id: clubId,
            slotKey: tmpl.slotKey,
            name: tmpl.name,
            shortName: tmpl.shortName,
            nationId: nationCfg.id,
            leagueId: league.id,
            isOuterWorld: false,
            primaryColor: tmpl.primaryColor,
            secondaryColor: tmpl.secondaryColor,
            reputation: tmpl.reputation,
            stadiumName: tmpl.stadiumName,
            stadiumCapacity: tmpl.stadiumCapacity,
            homeNationality: nationCfg.name,
            rivalClubIds: rivalIds,
          },
          seasonStartYear,
          clubRng,
        );

        clubs.push(built.club);
        players.push(...built.squad);
        staff.push(...built.staff);
      }

      const scheduleRng = rootRng.fork(clubSalt++ + 10_000);
      const leagueFixtures = scheduleLeagueFixtures(league, leagueClubIds, seasonStartYear, scheduleRng);
      for (const f of leagueFixtures) {
        if (derbyPairs.has(`${f.homeClubId}|${f.awayClubId}`)) {
          f.isDerby = true;
        }
      }
      fixtures.push(...leagueFixtures);
    }
  }

  for (const outer of OUTER_WORLD_CLUBS) {
    const clubRng = rootRng.fork(clubSalt++);
    const built = buildClubRecord(
      {
        id: `club-${outer.slotKey}`,
        slotKey: outer.slotKey,
        name: outer.name,
        shortName: outer.shortName,
        nationId: outer.nationId,
        leagueId: outer.leagueId,
        isOuterWorld: true,
        primaryColor: outer.primaryColor,
        secondaryColor: outer.secondaryColor,
        reputation: outer.reputation,
        stadiumName: outer.stadiumName,
        stadiumCapacity: outer.stadiumCapacity,
        homeNationality: outer.nationName,
        rivalClubIds: [],
      },
      seasonStartYear,
      clubRng,
    );
    clubs.push(built.club);
    players.push(...built.squad);
    staff.push(...built.staff);
  }

  const freeAgents = generateFreeAgentPool(seasonStartYear, rootRng.fork(900_001), 40);
  players.push(...freeAgents);

  const staffMarket = generateStaffMarketPool(seasonStartYear, rootRng.fork(910_001), 60);
  staff.push(...staffMarket);

  const staffCoachingAssignments: StaffCoachingAssignment[] = [];
  const clubDelegation: ClubDelegationSettings[] = [];
  const u21Fixtures: U21Fixture[] = [];
  for (const club of clubs) {
    if (club.isOuterWorld) continue;
    const clubStaff = staff.filter((s) => s.clubId === club.id);
    staffCoachingAssignments.push(...getDefaultCoachingAssignments(club.id, clubStaff));
    clubDelegation.push(createDefaultClubDelegation(club.id));

    // Tag up to 4 youngest/youth-prospect players per playable club as U21 reserve squad
    // without changing squad counts, shirt uniqueness, or M1/M2 PRNG streams.
    const clubPlayers = players.filter((p) => p.clubId === club.id);
    const youthCandidates = clubPlayers
      .filter((p) => p.age <= 21)
      .sort((a, b) => {
        const aIsY = a.agreedPlayingTime === 'YOUTH_PROSPECT' ? 0 : 1;
        const bIsY = b.agreedPlayingTime === 'YOUTH_PROSPECT' ? 0 : 1;
        if (aIsY !== bIsY) return aIsY - bIsY;
        return a.age - b.age || a.hidden.ca - b.hidden.ca;
      });
    for (let i = 0; i < Math.min(4, youthCandidates.length); i++) {
      youthCandidates[i].squadTier = 'U21';
    }
  }

  let u21GenSalt = 0;
  for (const league of leagues) {
    const leagueClubIds = clubs.filter((c) => c.leagueId === league.id && !c.isOuterWorld).map((c) => c.id);
    if (leagueClubIds.length >= 2) {
      u21Fixtures.push(
        ...generateU21FixturesForLeague(
          league.id,
          leagueClubIds,
          seasonStartYear,
          rootRng.fork(930_001 + u21GenSalt++),
        ),
      );
    }
  }

  const boardExpectations = createInitialBoardExpectations(leagues, clubs, seasonStartYear);
  const managerState = createDefaultManagerState();

  const world: WorldSnapshot = {
    seed,
    seasonYear: seasonStartYear,
    currentDate: `${seasonStartYear}-07-01`,
    nations,
    leagues,
    clubs,
    players,
    staff,
    tactics: {},
    fixtures,
    inbox: [],
    matchReports: {},
    seasonHistory: [],
    transferOffers: [],
    contractNegotiations: [],
    activeLoans: [],
    pendingTransfers: [],
    installmentSchedules: [],
    transferClauses: [],
    transferHistory: [],
    shortlist: [],
    financeLedger: [],
    managerState,
    boardExpectations,
    revealAttributes: false,
    scoutingAssignments: [],
    scoutingKnowledge: [],
    trainingPlans: [],
    playerTrainingFocus: [],
    developmentLog: [],
    u21Fixtures,
    youthIntakes: [],
    staffCoachingAssignments,
    clubDelegation,
    cupCompetitions: [],
    cupTies: [],
    europeanStandings: [],
    awardsHistory: [],
    trophies: [],
    internationalStats: [],
    internationalTournaments: [],
  };

  // Initialize Milestone 5 Domestic Cups (5 nations) and 36-team European Competitions
  const domestic = generateDomesticCups(world, seasonStartYear, rootRng.fork(950_001));
  const european = generateEuropeanCompetitions(world, seasonStartYear, rootRng.fork(960_001));
  world.cupCompetitions = [...domestic.competitions, ...european.competitions];
  world.cupTies = [...domestic.ties, ...european.ties];
  world.europeanStandings = european.standings;

  return world;
}

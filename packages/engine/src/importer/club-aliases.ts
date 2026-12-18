/**
 * Maps normalized external club names (EA FC / SoFIFA CSV exports) to their canonical
 * starter-world template `slotKey` so imported clubs keep their matching kit colors and
 * stadium identities regardless of squad-rating rank or cross-tier promotion/relegation.
 */

export interface FallbackClubVisuals {
  primaryColor: string;
  secondaryColor: string;
  stadiumName: string;
}

export function normalizeClubAliasKey(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/['’`.]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

const SLOT_ALIAS_GROUPS: ReadonlyArray<readonly [slotKey: string, aliases: readonly string[]]> = [
  // England Tier 1
  ['eng-t1-01', ['Chelsea', 'Chelsea FC']],
  ['eng-t1-02', ['Arsenal', 'Arsenal FC']],
  ['eng-t1-03', ['Manchester City', 'Man City', 'Manchester City FC']],
  ['eng-t1-04', ['Liverpool', 'Liverpool FC']],
  ['eng-t1-05', ['Man Utd', 'Manchester United', 'Manchester Utd', 'Man United']],
  ['eng-t1-06', ['Spurs', 'Tottenham Hotspur', 'Tottenham', 'Tottenham Hotspur FC']],
  ['eng-t1-07', ['Newcastle Utd', 'Newcastle United', 'Newcastle']],
  ['eng-t1-08', ['Aston Villa', 'Aston Villa FC']],
  ['eng-t1-09', ['Brighton', 'Brighton & Hove Albion', 'Brighton and Hove Albion']],
  ['eng-t1-10', ['West Ham', 'West Ham United', 'West Ham Utd']],
  ['eng-t1-11', ['Fulham', 'Fulham FC']],
  ['eng-t1-12', ['Brentford', 'Brentford FC']],
  ['eng-t1-13', ['Crystal Palace', 'Crystal Palace FC']],
  ['eng-t1-14', ['Everton', 'Everton FC']],
  ['eng-t1-15', ['AFC Bournemouth', 'Bournemouth']],
  ['eng-t1-16', ['Wolves', 'Wolverhampton Wanderers', 'Wolverhampton']],
  ['eng-t1-17', ["Nott'm Forest", 'Nottingham Forest', 'Nottm Forest']],
  ['eng-t1-18', ['Leicester City', 'Leicester']],
  ['eng-t1-19', ['Ipswich', 'Ipswich Town']],
  ['eng-t1-20', ['Southampton', 'Southampton FC']],

  // England Tier 2
  ['eng-t2-01', ['Leeds United', 'Leeds Utd', 'Leeds']],
  ['eng-t2-02', ['Burnley', 'Burnley FC']],
  ['eng-t2-03', ['Luton Town', 'Luton']],
  ['eng-t2-04', ['Sheffield Utd', 'Sheffield United']],
  ['eng-t2-05', ['Middlesbrough', 'Middlesbrough FC']],
  ['eng-t2-06', ['Coventry City', 'Coventry']],
  ['eng-t2-07', ['West Brom', 'West Bromwich Albion', 'West Bromwich']],
  ['eng-t2-08', ['Norwich', 'Norwich City']],
  ['eng-t2-09', ['Hull City', 'Hull']],
  ['eng-t2-10', ['Sunderland', 'Sunderland AFC']],
  ['eng-t2-11', ['Sheffield Wednesday', 'Sheffield Wed']],
  ['eng-t2-12', ['Bristol City']],
  ['eng-t2-13', ['Swansea City', 'Swansea']],
  ['eng-t2-14', ['Cardiff City', 'Cardiff']],
  ['eng-t2-15', ['Millwall', 'Millwall FC']],
  ['eng-t2-16', ['Stoke City', 'Stoke']],
  ['eng-t2-17', ['QPR', 'Queens Park Rangers']],
  ['eng-t2-18', ['Blackburn Rovers', 'Blackburn']],
  ['eng-t2-19', ['Preston', 'Preston North End']],
  ['eng-t2-20', ['Watford', 'Watford FC']],
  ['eng-t2-21', ['Plymouth Argyle', 'Plymouth']],
  ['eng-t2-22', ['Oxford United', 'Oxford Utd']],
  ['eng-t2-23', ['Derby County', 'Derby']],
  ['eng-t2-24', ['Portsmouth', 'Portsmouth FC']],

  // Spain Tier 1
  ['esp-t1-01', ['Real Madrid', 'Real Madrid CF']],
  ['esp-t1-02', ['FC Barcelona', 'Barcelona']],
  ['esp-t1-03', ['Atlético de Madrid', 'Atletico de Madrid', 'Atletico Madrid', 'Atlético Madrid']],
  ['esp-t1-04', ['Athletic Club', 'Athletic Bilbao', 'Athletic Club de Bilbao']],
  ['esp-t1-05', ['Real Sociedad']],
  ['esp-t1-06', ['Villarreal CF', 'Villarreal']],
  ['esp-t1-07', ['Real Betis', 'Real Betis Balompié', 'Betis']],
  ['esp-t1-08', ['Sevilla FC', 'Sevilla']],
  ['esp-t1-09', ['Girona FC', 'Girona']],
  ['esp-t1-10', ['Valencia CF', 'Valencia']],
  ['esp-t1-11', ['CA Osasuna', 'Osasuna']],
  ['esp-t1-12', ['Celta', 'RC Celta', 'RC Celta de Vigo', 'Celta Vigo', 'Celta de Vigo']],
  ['esp-t1-13', ['Getafe CF', 'Getafe']],
  ['esp-t1-14', ['RCD Mallorca', 'Mallorca']],
  ['esp-t1-15', ['Rayo Vallecano']],
  ['esp-t1-16', ['D. Alavés', 'Deportivo Alavés', 'Deportivo Alaves', 'Alaves']],
  ['esp-t1-17', ['UD Las Palmas', 'Las Palmas']],
  ['esp-t1-18', ['RCD Espanyol', 'Espanyol']],
  ['esp-t1-19', ['R. Valladolid CF', 'Real Valladolid', 'Real Valladolid CF', 'Valladolid']],
  ['esp-t1-20', ['CD Leganés', 'CD Leganes', 'Leganes']],

  // Spain Tier 2
  ['esp-t2-01', ['UD Almería', 'UD Almeria', 'Almeria']],
  ['esp-t2-02', ['Málaga CF', 'Malaga CF', 'Malaga']],
  ['esp-t2-03', ['Granada CF', 'Granada']],
  ['esp-t2-04', ['Cádiz CF', 'Cadiz CF', 'Cadiz']],
  ['esp-t2-05', ['R. Racing Club', 'Racing de Santander', 'Racing Santander', 'Real Racing Club']],
  ['esp-t2-06', ['R. Oviedo', 'Real Oviedo', 'Oviedo']],
  ['esp-t2-07', ['R. Sporting', 'Real Sporting', 'Sporting de Gijon', 'Sporting Gijon']],
  ['esp-t2-08', ['Real Zaragoza', 'Zaragoza']],
  ['esp-t2-09', ['Levante UD', 'Levante']],
  ['esp-t2-10', ['Elche CF', 'Elche']],
  ['esp-t2-11', ['SD Eibar', 'Eibar']],
  ['esp-t2-12', ['Burgos CF', 'Burgos']],
  ['esp-t2-13', ['CD Mirandés', 'CD Mirandes', 'Mirandes']],
  ['esp-t2-14', ['CD Tenerife', 'Tenerife']],
  ['esp-t2-15', ['Albacete BP', 'Albacete']],
  ['esp-t2-16', ['Racing de Ferrol', 'Racing Ferrol']],
  ['esp-t2-17', ['FC Cartagena', 'Cartagena']],
  ['esp-t2-18', ['SD Huesca', 'Huesca']],
  ['esp-t2-19', ['CD Castellón', 'CD Castellon', 'Castellon']],
  ['esp-t2-20', ['Córdoba CF', 'Cordoba CF', 'Cordoba']],
  ['esp-t2-21', ['RC Deportivo', 'Deportivo La Coruna', 'Deportivo de La Coruna']],
  ['esp-t2-22', ['CD Eldense', 'Eldense']],

  // France Tier 1
  ['fra-t1-01', ['Paris SG', 'Paris Saint-Germain', 'PSG']],
  ['fra-t1-02', ['OM', 'Olympique de Marseille', 'Marseille']],
  ['fra-t1-03', ['AS Monaco', 'Monaco']],
  ['fra-t1-04', ['LOSC Lille', 'Lille', 'Lille OSC']],
  ['fra-t1-05', ['OL', 'Olympique Lyonnais', 'Lyon']],
  ['fra-t1-06', ['OGC Nice', 'Nice']],
  ['fra-t1-07', ['RC Lens', 'Lens']],
  ['fra-t1-08', ['Stade Rennais FC', 'Stade Rennais', 'Rennes']],
  ['fra-t1-09', ['Stade Brestois 29', 'Stade Brestois', 'Brest']],
  ['fra-t1-10', ['Strasbourg', 'RC Strasbourg', 'RC Strasbourg Alsace']],
  ['fra-t1-11', ['Stade de Reims', 'Reims']],
  ['fra-t1-12', ['Toulouse FC', 'Toulouse']],
  ['fra-t1-13', ['FC Nantes', 'Nantes']],
  ['fra-t1-14', ['Montpellier', 'Montpellier HSC']],
  ['fra-t1-15', ['Havre AC', 'Le Havre', 'Le Havre AC']],
  ['fra-t1-16', ['AJ Auxerre', 'Auxerre']],
  ['fra-t1-17', ['Angers SCO', 'Angers']],
  ['fra-t1-18', ['AS Saint-Étienne', 'AS Saint-Etienne', 'Saint-Etienne']],

  // France Tier 2
  ['fra-t2-01', ['FC Lorient', 'Lorient']],
  ['fra-t2-02', ['FC Metz', 'Metz']],
  ['fra-t2-03', ['Clermont Foot 63', 'Clermont Foot', 'Clermont']],
  ['fra-t2-04', ['Paris FC']],
  ['fra-t2-05', ['FC Girondins de Bordeaux', 'Girondins de Bordeaux', 'Bordeaux']],
  ['fra-t2-06', ['SM Caen', 'Caen']],
  ['fra-t2-07', ['Amiens SC', 'Amiens']],
  ['fra-t2-08', ['En Avant Guingamp', 'EA Guingamp', 'Guingamp']],
  ['fra-t2-09', ['AC Ajaccio', 'Ajaccio']],
  ['fra-t2-10', ['SC Bastia', 'Bastia']],
  ['fra-t2-11', ['Grenoble Foot 38', 'Grenoble']],
  ['fra-t2-12', ['Pau FC', 'Pau']],
  ['fra-t2-13', ['FC Annecy', 'Annecy']],
  ['fra-t2-14', ['ESTAC Troyes', 'Troyes']],
  ['fra-t2-15', ['Rodez AF', 'Rodez']],
  ['fra-t2-16', ['USL Dunkerque', 'Dunkerque']],
  ['fra-t2-17', ['Red Star FC', 'Red Star']],
  ['fra-t2-18', ['FC Martigues', 'Chamois Niortais']],

  // Italy Tier 1
  ['ita-t1-01', ['Lombardia FC', 'Inter', 'Inter Milan', 'FC Internazionale Milano']],
  ['ita-t1-02', ['Milano FC', 'AC Milan', 'Milan']],
  ['ita-t1-03', ['Juventus', 'Juventus FC']],
  ['ita-t1-04', ['SSC Napoli', 'Napoli']],
  ['ita-t1-05', ['Bergamo Calcio', 'Atalanta', 'Atalanta BC']],
  ['ita-t1-06', ['AS Roma', 'Roma']],
  ['ita-t1-07', ['Latium', 'SS Lazio', 'Lazio']],
  ['ita-t1-08', ['Fiorentina', 'ACF Fiorentina']],
  ['ita-t1-09', ['Bologna', 'Bologna FC', 'Bologna FC 1909']],
  ['ita-t1-10', ['Torino', 'Torino FC']],
  ['ita-t1-11', ['Udinese', 'Udinese Calcio']],
  ['ita-t1-12', ['Genoa', 'Genoa CFC']],
  ['ita-t1-13', ['Como', 'Como 1907']],
  ['ita-t1-14', ['Monza', 'AC Monza']],
  ['ita-t1-15', ['Cagliari', 'Cagliari Calcio']],
  ['ita-t1-16', ['Lecce', 'US Lecce']],
  ['ita-t1-17', ['Parma', 'Parma Calcio', 'Parma Calcio 1913']],
  ['ita-t1-18', ['Hellas Verona', 'Verona']],
  ['ita-t1-19', ['Empoli', 'Empoli FC']],
  ['ita-t1-20', ['Venezia', 'Venezia FC']],

  // Italy Tier 2
  ['ita-t2-01', ['Sassuolo', 'US Sassuolo']],
  ['ita-t2-02', ['Pisa', 'Pisa SC']],
  ['ita-t2-03', ['Spezia', 'Spezia Calcio']],
  ['ita-t2-04', ['Cremonese', 'US Cremonese']],
  ['ita-t2-05', ['Palermo', 'Palermo FC']],
  ['ita-t2-06', ['Sampdoria', 'UC Sampdoria']],
  ['ita-t2-07', ['Bari', 'SSC Bari']],
  ['ita-t2-08', ['Brescia', 'Brescia Calcio']],
  ['ita-t2-09', ['Südtirol', 'Sudtirol', 'FC Sudtirol']],
  ['ita-t2-10', ['Cosenza', 'Cosenza Calcio']],
  ['ita-t2-11', ['Catanzaro', 'US Catanzaro']],
  ['ita-t2-12', ['Frosinone', 'Frosinone Calcio']],
  ['ita-t2-13', ['Salernitana', 'US Salernitana']],
  ['ita-t2-14', ['SS Juve Stabia', 'Juve Stabia']],
  ['ita-t2-15', ['Modena', 'Modena FC']],
  ['ita-t2-16', ['Reggiana', 'AC Reggiana']],
  ['ita-t2-17', ['Cesena', 'Cesena FC']],
  ['ita-t2-18', ['Mantova', 'Mantova 1911']],
  ['ita-t2-19', ['Carrarese Calcio', 'Carrarese']],
  ['ita-t2-20', ['Cittadella', 'AS Cittadella']],

  // Germany Tier 1
  ['ger-t1-01', ['FC Bayern München', 'FC Bayern Munchen', 'Bayern Munich', 'Bayern München', 'Bayern']],
  ['ger-t1-02', ['Leverkusen', 'Bayer 04 Leverkusen', 'Bayer Leverkusen']],
  ['ger-t1-03', ['Borussia Dortmund', 'Dortmund', 'BVB']],
  ['ger-t1-04', ['RB Leipzig', 'Leipzig']],
  ['ger-t1-05', ['VfB Stuttgart', 'Stuttgart']],
  ['ger-t1-06', ['Frankfurt', 'Eintracht Frankfurt']],
  ['ger-t1-07', ['SC Freiburg', 'Freiburg']],
  ['ger-t1-08', ['VfL Wolfsburg', 'Wolfsburg']],
  ['ger-t1-09', ['TSG Hoffenheim', 'TSG 1899 Hoffenheim', 'Hoffenheim']],
  ['ger-t1-10', ['SV Werder Bremen', 'Werder Bremen']],
  ['ger-t1-11', ["M'gladbach", 'Borussia Mönchengladbach', 'Borussia Monchengladbach', 'Mgladbach']],
  ['ger-t1-12', ['FC Augsburg', 'Augsburg']],
  ['ger-t1-13', ['1. FSV Mainz 05', 'FSV Mainz 05', 'Mainz 05', 'Mainz']],
  ['ger-t1-14', ['Union Berlin', '1. FC Union Berlin']],
  ['ger-t1-15', ['VfL Bochum 1848', 'VfL Bochum', 'Bochum']],
  ['ger-t1-16', ['Heidenheim', '1. FC Heidenheim', '1. FC Heidenheim 1846']],
  ['ger-t1-17', ['FC St. Pauli', 'St. Pauli']],
  ['ger-t1-18', ['Holstein Kiel', 'Kiel']],

  // Germany Tier 2
  ['ger-t2-01', ['Hamburger SV', 'Hamburg', 'HSV']],
  ['ger-t2-02', ['1. FC Köln', '1. FC Koln', 'FC Koln', 'Cologne']],
  ['ger-t2-03', ['Hertha BSC', 'Hertha Berlin']],
  ['ger-t2-04', ['FC Schalke 04', 'Schalke 04', 'Schalke']],
  ['ger-t2-05', ['Hannover 96', 'Hannover']],
  ['ger-t2-06', ['Fortuna Düsseldorf', 'Fortuna Dusseldorf', 'Dusseldorf']],
  ['ger-t2-07', ['1. FC Nürnberg', '1. FC Nurnberg', 'FC Nurnberg', 'Nurnberg']],
  ['ger-t2-08', ['Karlsruher SC', 'Karlsruhe']],
  ['ger-t2-09', ['SV Darmstadt 98', 'Darmstadt 98', 'Darmstadt']],
  ['ger-t2-10', ['Kaiserslautern', '1. FC Kaiserslautern']],
  ['ger-t2-11', ['1. FC Magdeburg', 'Magdeburg']],
  ['ger-t2-12', ['SC Paderborn 07', 'Paderborn']],
  ['ger-t2-13', ['Fürth', 'Furth', 'SpVgg Greuther Fürth', 'Greuther Furth']],
  ['ger-t2-14', ['SV Elversberg', 'Elversberg']],
  ['ger-t2-15', ['Braunschweig', 'Eintracht Braunschweig']],
  ['ger-t2-16', ['Preußen Münster', 'Preussen Munster']],
  ['ger-t2-17', ['SSV Jahn Regensburg', 'Jahn Regensburg', 'Regensburg']],
  ['ger-t2-18', ['SSV Ulm 1846', 'Ulm']],
];

/**
 * Kit colors and stadium identities for commonly promoted Tier-3 clubs that are outside
 * the 198 baseline starter templates, so newly promoted clubs never inherit an unrelated club's kit.
 */
const EXTRA_CLUB_VISUALS_GROUPS: ReadonlyArray<
  readonly [aliases: readonly string[], visuals: FallbackClubVisuals]
> = [
  [['Birmingham City', 'Birmingham'], { primaryColor: '#0000FF', secondaryColor: '#FFFFFF', stadiumName: 'Bordesley Ground' }],
  [['Wrexham', 'Wrexham AFC'], { primaryColor: '#E4002B', secondaryColor: '#FFFFFF', stadiumName: 'Mold Road Ground' }],
  [['Charlton Ath', 'Charlton Athletic', 'Charlton'], { primaryColor: '#D4021D', secondaryColor: '#FFFFFF', stadiumName: 'Floyd Road Valley' }],
  [['Bolton', 'Bolton Wanderers'], { primaryColor: '#FFFFFF', secondaryColor: '#1B2D59', stadiumName: 'Horwich Arena' }],
  [['Lincoln City', 'Lincoln'], { primaryColor: '#D71920', secondaryColor: '#FFFFFF', stadiumName: 'Sincil Bank Park' }],
  [['FC Andorra', 'Andorra'], { primaryColor: '#0033A0', secondaryColor: '#FFCD00', stadiumName: 'Pyrenees Valley Park' }],
  [['CE Sabadell FC', 'Sabadell'], { primaryColor: '#0057B8', secondaryColor: '#FFFFFF', stadiumName: 'Valles Ground' }],
  [['AD Ceuta FC', 'Ceuta'], { primaryColor: '#FFFFFF', secondaryColor: '#111111', stadiumName: 'Strait View Arena' }],
  [['Real Sociedad B'], { primaryColor: '#0067B1', secondaryColor: '#FFFFFF', stadiumName: 'Zubieta Ground' }],
  [['Celta Fortuna'], { primaryColor: '#8AC3EE', secondaryColor: '#FFFFFF', stadiumName: 'Barreiro Field' }],
  [['Le Mans FC', 'Le Mans'], { primaryColor: '#D91A21', secondaryColor: '#FFCD00', stadiumName: 'Sarthe Arena' }],
  [['Laval MFC', 'Stade Lavallois', 'Laval'], { primaryColor: '#F36F21', secondaryColor: '#111111', stadiumName: 'Mayenne Park' }],
  [['AS Nancy Lorraine', 'Nancy'], { primaryColor: '#E11B22', secondaryColor: '#FFFFFF', stadiumName: 'Meurthe Stadium' }],
  [['US Boulogne', 'Boulogne'], { primaryColor: '#D40026', secondaryColor: '#111111', stadiumName: 'Opal Coast Park' }],
  [['Dijon Football Côte d’Or', 'Dijon FCO', 'Dijon'], { primaryColor: '#D40026', secondaryColor: '#FFFFFF', stadiumName: 'Burgundy East Park' }],
  [['FC Sochaux-Montbéliard', 'Sochaux'], { primaryColor: '#FFCD00', secondaryColor: '#0033A0', stadiumName: 'Doubs River Arena' }],
  [['Energie Cottbus', 'FC Energie Cottbus'], { primaryColor: '#D71920', secondaryColor: '#FFFFFF', stadiumName: 'Spreewald Ground' }],
  [['Dynamo Dresden', 'SG Dynamo Dresden'], { primaryColor: '#FFCD00', secondaryColor: '#111111', stadiumName: 'Elbe Terrace Arena' }],
  [['Arminia Bielefeld', 'DSC Arminia Bielefeld'], { primaryColor: '#004E9E', secondaryColor: '#111111', stadiumName: 'Teutoburg Park' }],
  [['VfL Osnabrück', 'Osnabruck'], { primaryColor: '#4B2884', secondaryColor: '#FFFFFF', stadiumName: 'Bremer Bridge Park' }],
  [['Padova', 'Calcio Padova'], { primaryColor: '#D40026', secondaryColor: '#FFFFFF', stadiumName: 'Euganean Park' }],
  [['Avellino', 'US Avellino'], { primaryColor: '#00843D', secondaryColor: '#FFFFFF', stadiumName: 'Irpinia Arena' }],
  [['Benevento', 'Benevento Calcio'], { primaryColor: '#FFCD00', secondaryColor: '#D40026', stadiumName: 'Samnite Park' }],
  [['Ascoli', 'Ascoli Calcio'], { primaryColor: '#111111', secondaryColor: '#FFFFFF', stadiumName: 'Tronto Ground' }],
  [['Entella', 'Virtus Entella'], { primaryColor: '#009FE3', secondaryColor: '#FFFFFF', stadiumName: 'Tigullio Park' }],
  [['Arezzo', 'SS Arezzo'], { primaryColor: '#7A1E2C', secondaryColor: '#FFFFFF', stadiumName: 'Chiana Valley Park' }],
  [['L. R. Vicenza', 'LR Vicenza', 'Vicenza'], { primaryColor: '#D40026', secondaryColor: '#FFFFFF', stadiumName: 'Berici Hill Park' }],
];

const ALIAS_TO_SLOT_KEY = new Map<string, string>();
for (const [slotKey, aliases] of SLOT_ALIAS_GROUPS) {
  for (const alias of aliases) {
    ALIAS_TO_SLOT_KEY.set(normalizeClubAliasKey(alias), slotKey);
  }
}

const ALIAS_TO_EXTRA_VISUALS = new Map<string, FallbackClubVisuals>();
for (const [aliases, visuals] of EXTRA_CLUB_VISUALS_GROUPS) {
  for (const alias of aliases) {
    ALIAS_TO_EXTRA_VISUALS.set(normalizeClubAliasKey(alias), visuals);
  }
}

/**
 * Resolves a real-world club name from an imported pack to its canonical starter-world `slotKey`
 * (e.g. `"Chelsea"` -> `"eng-t1-01"`, `"Sunderland"` -> `"eng-t2-10"`).
 * Restricts matching to the same nation prefix as `leagueSlotKey` to prevent cross-country collisions.
 */
export function resolveClubAliasSlotKey(clubName: string, leagueSlotKey?: string): string | null {
  const key = normalizeClubAliasKey(clubName);
  if (!key) return null;
  const matched = ALIAS_TO_SLOT_KEY.get(key);
  if (!matched) return null;
  if (leagueSlotKey) {
    const nationPrefix = leagueSlotKey.split('-')[0];
    if (nationPrefix && !matched.startsWith(`${nationPrefix}-`)) {
      return null;
    }
  }
  return matched;
}

export function resolveFallbackClubVisuals(clubName: string): FallbackClubVisuals | null {
  const key = normalizeClubAliasKey(clubName);
  if (!key) return null;
  return ALIAS_TO_EXTRA_VISUALS.get(key) ?? null;
}

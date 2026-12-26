export interface ClubSeedTemplate {
  slotKey: string;
  name: string;
  shortName: string;
  primaryColor: string;
  secondaryColor: string;
  reputation: number;
  stadiumName: string;
  stadiumCapacity: number;
}

export interface LeaguePyramidConfig {
  id: string;
  slotKey: string;
  nationId: string;
  name: string;
  tier: number;
  teamCount: number;
  promotionSpots: number;
  promotionPlayoffSpots: number;
  relegationSpots: number;
  relegationPlayoffSpots: number;
  reputation: number;
  clubs: readonly ClubSeedTemplate[];
}

export interface NationPyramidConfig {
  id: string;
  code: string;
  name: string;
  reputation: number;
  leagues: readonly LeaguePyramidConfig[];
}

export interface OuterWorldClubTemplate extends ClubSeedTemplate {
  nationId: string;
  nationCode: string;
  nationName: string;
  leagueId: string;
}

type RawClubTuple = readonly [
  name: string,
  shortName: string,
  primaryColor: string,
  secondaryColor: string,
  stadiumName: string,
];

function buildLeagueClubs(
  leagueSlotKey: string,
  tier: number,
  topReputation: number,
  bottomReputation: number,
  topCapacity: number,
  bottomCapacity: number,
  entries: readonly RawClubTuple[],
): ClubSeedTemplate[] {
  const count = entries.length;
  return entries.map(([name, shortName, primaryColor, secondaryColor, stadiumName], idx) => {
    const ratio = count <= 1 ? 0 : idx / (count - 1);
    const slotNum = String(idx + 1).padStart(2, '0');
    // Smooth curve with slight top-heavy weighting for Tier 1 elite clubs
    const curve = tier === 1 ? Math.pow(ratio, 0.85) : ratio;
    const reputation = Math.round(topReputation - curve * (topReputation - bottomReputation));
    const stadiumCapacity = Math.round((topCapacity - curve * (topCapacity - bottomCapacity)) / 100) * 100;
    return {
      slotKey: `${leagueSlotKey}-${slotNum}`,
      name,
      shortName,
      primaryColor,
      secondaryColor,
      reputation,
      stadiumName,
      stadiumCapacity,
    };
  });
}

const ENG_T1_CLUBS: readonly RawClubTuple[] = [
  ['West London Blues', 'WLB', '#034694', '#FFFFFF', 'Bridge Arena'],
  ['North London Red', 'NLR', '#EF0107', '#FFFFFF', 'Holloway Ground'],
  ['East Manchester Sky', 'EMS', '#6CABDD', '#1C2C5B', 'Eastlands Bowl'],
  ['Mersey Red FC', 'MRD', '#C8102E', '#00B2A9', 'Stanley Park Ground'],
  ['Trafford United', 'TRU', '#DA291C', '#FBE122', 'Canal End Stadium'],
  ['North London Lilywhites', 'NLL', '#132257', '#FFFFFF', 'Seven Sisters Park'],
  ['Tyneside Magpies', 'TYN', '#241F20', '#FFFFFF', 'Barrack Road Ground'],
  ['Birmingham Claret', 'BMC', '#670E36', '#95BFE5', 'Aston Brook Park'],
  ['Sussex Seagulls', 'SSX', '#0057B8', '#FFCD00', 'South Downs Arena'],
  ['East London Hammers', 'ELH', '#7A263A', '#1BB1E7', 'Stratford Park'],
  ['Thames Cottagers', 'THC', '#FFFFFF', '#111111', 'Putney Reach Ground'],
  ['West London Bees', 'WLBZ', '#E30613', '#FFFFFF', 'Kew Bridge Park'],
  ['South London Eagles', 'SLE', '#1B458F', '#C4122E', 'Norwood Ridge'],
  ['Mersey Royal Blues', 'MRB', '#003399', '#FFFFFF', 'Walton Lane Ground'],
  ['Dorset Cherries', 'DOR', '#B50E12', '#111111', 'Boscombe Green'],
  ['Black Country Wolves', 'BCW', '#FDB913', '#231F20', 'Waterloo Road Ground'],
  ['Trent Foresters', 'TRF', '#DD0000', '#FFFFFF', 'Trentside Meadow'],
  ['East Midlands Foxes', 'EMF', '#003090', '#FDBE11', 'Soar Valley Arena'],
  ['Suffolk Blues', 'SFB', '#3A64A3', '#FFFFFF', 'Orwell Fields'],
  ['Hampshire Saints', 'HMS', '#D71920', '#FFFFFF', 'Itchen Waterside'],
];

const ENG_T2_CLUBS: readonly RawClubTuple[] = [
  ['West Yorkshire Whites', 'WYW', '#FFCD00', '#1D428A', 'Beeston Hill Park'],
  ['Lancashire Clarets', 'LNC', '#6C1D45', '#99D6EA', 'Calder Moor Ground'],
  ['Bedfordshire Hatters', 'BED', '#F78F1E', '#002D62', 'Bury Park Ground'],
  ['Steel City Blades', 'SCB', '#EE2737', '#FFFFFF', 'Sheaf Bank Stadium'],
  ['Teesside Boro', 'TSB', '#E11B22', '#FFFFFF', 'Tees Dockland Arena'],
  ['Midlands Sky Blues', 'MSB', '#009ADE', '#FFFFFF', 'Spon End Stadium'],
  ['West Midlands Baggies', 'WMB', '#122F67', '#FFFFFF', 'Hawthorn Lane Park'],
  ['Norfolk Canaries', 'NFC', '#00A650', '#FFF200', 'Wensum Bank'],
  ['Humber Tigers', 'HMT', '#F5A12D', '#111111', 'Anlaby Park'],
  ['Wearside Black Cats', 'WBC', '#EB172B', '#FFFFFF', 'Monkwearmouth Arena'],
  ['South Yorkshire Owls', 'SYO', '#0033A0', '#FFFFFF', 'Don Valley North'],
  ['Severn Robins', 'SVR', '#E21836', '#FFFFFF', 'Ashton Meadow'],
  ['South Wales Swans', 'SWS', '#FFFFFF', '#111111', 'Tawe River Arena'],
  ['Glamorgan Bluebirds', 'GLB', '#0070B5', '#FFFFFF', 'Taff Valley Stadium'],
  ['Docklands Lions', 'DKL', '#001D5E', '#FFFFFF', 'Bermondsey Basin'],
  ['Potteries Potters', 'PTP', '#E03A3E', '#FFFFFF', 'Trent Vale Ground'],
  ['West London Hoops', 'WLH', '#1D5BA4', '#FFFFFF', 'Shepherds Green'],
  ['Lancashire Wanderers', 'LNW', '#0099DC', '#FFFFFF', 'Ribble Deep Park'],
  ['Ribble Invincibles', 'RBI', '#FFFFFF', '#00205B', 'Moor Park Ground'],
  ['Hertfordshire Hornets', 'HFH', '#FBEE23', '#111111', 'Cassiobury Park'],
  ['Devonshire Pilgrims', 'DVP', '#004D36', '#FFFFFF', 'Tamar Sound Ground'],
  ['Oxfordshire Scholars', 'OXS', '#002147', '#F6EB14', 'Headington Hill'],
  ['Derbyshire Rams', 'DBR', '#FFFFFF', '#1F1F1F', 'Derwent Park'],
  ['Solent Dockyard', 'SLD', '#001489', '#FFFFFF', 'Portsea Creek'],
];

const ENG_T3_CLUBS: readonly RawClubTuple[] = [
  ['West Midlands Blues', 'WBL', '#003B9A', '#FFFFFF', 'Bordesley Ground'],
  ['Berkshire Royals', 'BRR', '#004494', '#FFFFFF', 'Madejski Mead'],
  ['Tyne Valley Lions', 'TVL', '#E52320', '#FFFFFF', 'Stour Side Park'],
  ['Black Country Terriers', 'BCT', '#0075C9', '#FFFFFF', 'Colne Bridge'],
  ['South London Addicks', 'SLA', '#D4021D', '#FFFFFF', 'Floyd Valley'],
  ['Fenland Posh', 'FLP', '#0057B8', '#FFFFFF', 'Nene Embankment'],
  ['Staffordshire Brewers', 'STB', '#FFD200', '#111111', 'Princess Street Park'],
  ['South Yorkshire Millers', 'SYM', '#D6001C', '#FFFFFF', 'Don Dock Arena'],
  ['Lancashire Latics', 'LCL', '#0057B8', '#FFFFFF', 'Robin Moor Park'],
  ['Buckingham Chairboys', 'BCH', '#1B365D', '#7AB2E1', 'Hillbottom Park'],
  ['Cotswold Robins', 'CWR', '#D71920', '#FFFFFF', 'Whaddon Field'],
  ['Surrey Stags', 'SRS', '#0038A8', '#FFFFFF', 'Plough Way Ground'],
  ['Lincolnshire Imps', 'LCI', '#E30613', '#FFFFFF', 'Witham Bank'],
  ['Lancashire Seasiders', 'LCS', '#F48120', '#FFFFFF', 'Bloomfield Coast'],
  ['Cambridgeshire U', 'CMU', '#FFB81C', '#111111', 'Abbey Ditch'],
  ['Northampton Cobblers', 'NTC', '#7A1C33', '#FFFFFF', 'Sixfields Mead'],
  ['Shropshire Town', 'SHT', '#0033A0', '#FFD100', 'Oteley Meadow'],
  ['West Country Gas', 'WCG', '#0052A5', '#FFFFFF', 'Filton Memorial'],
  ['East Midlands Stags', 'EMS3', '#FDB913', '#0033A0', 'Quarry Lane'],
  ['Sussex Red Devils', 'SRD', '#E20E18', '#FFFFFF', 'Broadfield Green'],
  ['Devonshire Grecians', 'DVG', '#E41C23', '#FFFFFF', 'St James Mead'],
  ['South Yorkshire Tykes', 'SYT', '#E41B23', '#FFFFFF', 'Oakwell Hill'],
  ['Lancashire Trotters', 'LCT', '#FFFFFF', '#0B2352', 'Middlebrook Arena'],
  ['Stockport Hatters', 'STH', '#003A8F', '#FFFFFF', 'Edgeley Moor'],
];

const ENG_T4_CLUBS: readonly RawClubTuple[] = [
  ['West London Dons', 'WLD', '#1D428A', '#FFD100', 'Plough Meadow'],
  ['Bradford Bantams', 'BFB', '#6B1F3A', '#F39C12', 'Valley Parade Park'],
  ['Buckingham Dons', 'BKD', '#FFFFFF', '#111111', 'Denbigh Bowl'],
  ['South Yorkshire Rovers', 'SYV', '#E20613', '#FFFFFF', 'Eco-Power Heath'],
  ['Cheshire Magpies', 'CHM', '#111111', '#FFFFFF', 'Meadow Lane Park'],
  ['Greater Manchester Lions', 'GML', '#D41B23', '#FFFFFF', 'Moor Lane Ground'],
  ['Essex Shrimpers', 'ESS', '#002D72', '#FFFFFF', 'Colchester Ridge'],
  ['Kent Gills', 'KTG', '#0052B4', '#FFFFFF', 'Priestfield Heath'],
  ['Wiltshire Robins', 'WLR', '#E21836', '#FFFFFF', 'County Ground Mead'],
  ['Staffordshire Valiants', 'STV', '#FFFFFF', '#111111', 'Burslem Park'],
  ['Berkshire Saddlers', 'BKS', '#E20613', '#FFFFFF', 'Bescot Field'],
  ['Merseyside Whites', 'MSW', '#004B91', '#FFFFFF', 'Prenton Ridge'],
  ['Lancashire Shrimps', 'LSM', '#E31B23', '#FFFFFF', 'Globe Coast Park'],
  ['Salford Reds', 'SFR', '#C8102E', '#FFFFFF', 'Peninsula Mead'],
  ['Yorkshire Sulphurites', 'YKS', '#FFD200', '#111111', 'Wetherby Lane'],
  ['Cumbrian Blues', 'CMB', '#004C97', '#FFFFFF', 'Brunton Field'],
  ['East Anglian Mariners', 'EAM', '#111111', '#FFFFFF', 'Blundell Quay'],
  ['Lancashire Stanley', 'LCS4', '#E30613', '#FFFFFF', 'Wham Hill Park'],
  ['Midlands Ravens', 'MDR', '#222222', '#FFD700', 'Barrow Quay'],
  ['West Midlands Town', 'WMT', '#0057B8', '#FFFFFF', 'Cheltenham Road'],
  ['Lincolnshire Rovers', 'LCR', '#1A237E', '#E53935', 'Gresty Meadow'],
  ['South Wales Exiles', 'SWE', '#F6A800', '#111111', 'Rodney Parade'],
  ['Yorkshire Spireites', 'YSP', '#0038A8', '#FFFFFF', 'Whittington Park'],
  ['Greater London Hawks', 'LHK', '#006A4E', '#FFFFFF', 'Hayes Lane'],
];

const GER_T3_CLUBS: readonly RawClubTuple[] = [
  ['Saxony Dynamo', 'SXD', '#FFD100', '#111111', 'Elbe Field'],
  ['Bavaria Lions', 'BVL', '#4DA6FF', '#FFFFFF', 'Giesing Meadow'],
  ['Westphalia Eagles', 'WFE', '#111111', '#008A3E', 'Hammer Street'],
  ['Saarland Blue-Black', 'SLB', '#00468C', '#111111', 'Ludwigspark Heath'],
  ['Baden Foresters', 'BDF', '#004B93', '#FFFFFF', 'Alsenweg Ground'],
  ['Ruhr Red-White', 'RRW', '#E30613', '#FFFFFF', 'Hafenstrasse'],
  ['Osnabruck Violets', 'OSV', '#7A3E9D', '#FFFFFF', 'Bremer Bridge'],
  ['Swabian Schanzer', 'SWS3', '#111111', '#D6001C', 'Audi-Sport Heath'],
  ['Palatinate Reds', 'PLR', '#D71920', '#FFFFFF', 'Betzenberg Slope'],
  ['Thuringia Blue', 'THB', '#005CA9', '#FFFFFF', 'Steigerwald Mead'],
  ['Taunus Wiesbaden', 'TWS', '#004E98', '#FFFFFF', 'Brita Field'],
  ['Bavaria Schanzer II', 'BVS', '#C8102E', '#FFFFFF', 'Grünwald Park'],
  ['Westphalia Verl', 'WFV', '#FFFFFF', '#111111', 'Poststrasse'],
  ['Saxony Aue', 'SXA', '#5A2D81', '#FFFFFF', 'Erzgebirge Park'],
  ['Brandenburg Energy', 'BRE', '#E30613', '#FFFFFF', 'Freundschaft Field'],
  ['North Rhine Viktoria', 'NRV', '#111111', '#E30613', 'Sportpark Höhenberg'],
  ['Hesse Kickers', 'HSK', '#0052A5', '#FFFFFF', 'Bieberer Hill'],
  ['Lower Rhine Zebras', 'LRZ', '#005CA9', '#FFFFFF', 'Wedau Basin'],
  ['Baden Sand', 'BDS', '#111111', '#FFFFFF', 'Hardtwald Field'],
  ['Danube Spatzen', 'DSP', '#111111', '#FFFFFF', 'Donaustadion Heath'],
];

const ESP_T1_CLUBS: readonly RawClubTuple[] = [
  ['North Madrid', 'NMD', '#FFFFFF', '#FEBE10', 'Chamartin Grand'],
  ['Catalan Bay FC', 'CTB', '#004D98', '#A50044', 'Montjuic Slope'],
  ['Capital Red & White', 'CRW', '#CB3524', '#272E61', 'Manzanares Arena'],
  ['Basque Lions', 'BSL', '#EE2523', '#FFFFFF', 'Nervion Ground'],
  ['San Sebastian Blue', 'SSB', '#0067B1', '#FFFFFF', 'Zurriola Arena'],
  ['Castellon Yellow', 'CSY', '#FFE600', '#005187', 'Plana Ground'],
  ['Andalusian Green', 'ADG', '#0BB363', '#FFFFFF', 'Palmera Oval'],
  ['Nervion Sevillistas', 'NVS', '#F43333', '#FFFFFF', 'Guadalquivir Park'],
  ['Girona Crimson', 'GRC', '#CD2534', '#FFFFFF', 'Onyar Hill Park'],
  ['Turia Bats CF', 'TBC', '#FFFFFF', '#111111', 'Turia Gardens'],
  ['Navarra Reds', 'NVR', '#D91A21', '#0A346F', 'Arga Valley Ground'],
  ['Galician Sky', 'GLS', '#8AC3EE', '#FFFFFF', 'Vigo Estuary'],
  ['South Madrid Blues', 'SMB', '#005999', '#FFFFFF', 'Aluche Park'],
  ['Balearic Pirates', 'BLP', '#E20613', '#111111', 'Palma Bay Stadium'],
  ['Vallecas Lightning', 'VLL', '#E53027', '#FFFFFF', 'Puente Ground'],
  ['Alava Glorioso', 'ALG', '#0033A0', '#FFFFFF', 'Zadorra Field'],
  ['Canary Yellows', 'CNY', '#FFE400', '#005BAA', 'Atlantic Bowl'],
  ['Catalan Parakeets', 'CTP', '#007FC8', '#FFFFFF', 'Llobregat Park'],
  ['Pucela Violet', 'PCV', '#5A2D81', '#FFFFFF', 'Pisuerga Ground'],
  ['Leganes Laurels', 'LGL', '#0055A4', '#FFFFFF', 'South Madrid Field'],
];

const ESP_T2_CLUBS: readonly RawClubTuple[] = [
  ['Almeria Crimson', 'ALM', '#EE1119', '#FFFFFF', 'Indalo Stadium'],
  ['Andalusian Boquerones', 'ANB', '#006BB6', '#FFFFFF', 'Costa Sol Arena'],
  ['Granada Red', 'GRR', '#C8102E', '#FFFFFF', 'Sierra Nevada Park'],
  ['Cadiz Yellow', 'CDY', '#FCDD09', '#0033A0', 'La Caleta Ground'],
  ['Cantabria Racing', 'CTR', '#008E46', '#FFFFFF', 'Cantabria Bay'],
  ['Asturias Blues', 'ASB', '#0055A5', '#FFFFFF', 'Nalon Stadium'],
  ['Asturias Red', 'ASR', '#D40026', '#FFFFFF', 'Gijon Coast'],
  ['Aragon Lions', 'ARL', '#00529F', '#FFFFFF', 'Ebro Basin Park'],
  ['Levante Frogs', 'LVF', '#003B7B', '#A50034', 'Orriols Ground'],
  ['Elche Green', 'ELG', '#00843D', '#FFFFFF', 'Palm Grove Park'],
  ['Basque Armeros', 'BSA', '#8B1C38', '#004D98', 'Deba Valley'],
  ['Burgos Castles', 'BGC', '#FFFFFF', '#1D1D1B', 'Arlanzon Arena'],
  ['Castilla Whites', 'CSW', '#FFFFFF', '#004D98', 'Bierzo Ground'],
  ['Tenerife Atlantic', 'TFA', '#005596', '#FFFFFF', 'Teide View Park'],
  ['La Mancha Whites', 'LMW', '#FFFFFF', '#8C1D40', 'Jucar Field'],
  ['Galician Seagulls', 'GLG', '#0047AB', '#FFFFFF', 'Ferrol Harbor'],
  ['Murcia Port CF', 'MPC', '#002F6C', '#FFFFFF', 'Cartagena Bay'],
  ['Aragon Mountain', 'ARM', '#004C97', '#A50034', 'Pyrenees Ground'],
  ['Castellon Stripes', 'CST', '#111111', '#FFFFFF', 'Mijares Field'],
  ['Cordoba Caliphate', 'CRC', '#008040', '#FFFFFF', 'Mezquita Park'],
  ['Coruna Blues', 'CRB', '#0057B8', '#FFFFFF', 'Orzan Bay Arena'],
  ['Elda Red & Blue', 'ERB', '#004B87', '#C8102E', 'Vinalopo Ground'],
];

const FRA_T1_CLUBS: readonly RawClubTuple[] = [
  ['Paris Seine FC', 'PRS', '#004170', '#DA291C', 'Boulogne Park'],
  ['Mediterranean Sky', 'MDS', '#2FAEE0', '#FFFFFF', 'Old Port Arena'],
  ['Principality Red', 'PCR', '#E11B22', '#FFFFFF', 'Fontvieille Rock'],
  ['Flanders Mastiffs', 'FLM', '#E01E13', '#222944', 'Deule Stadium'],
  ['Rhone Lions', 'RHL', '#0033A0', '#DA291C', 'Confluence Park'],
  ['Riviera Eagles', 'RVE', '#CC0000', '#111111', 'Promenade Arena'],
  ['Artois Blood & Gold', 'ABG', '#E41B17', '#FFD700', 'Scarpe Basin'],
  ['Brittany Red', 'BTR', '#E11B22', '#111111', 'Vilaine Ground'],
  ['Finistere Pirates', 'FNP', '#E30613', '#FFFFFF', 'Penfeld Stadium'],
  ['Alsace Storks', 'ALS', '#009FE3', '#FFFFFF', 'Rhine Canal Park'],
  ['Champagne Royals', 'CHR', '#D71920', '#FFFFFF', 'Vesle Grounds'],
  ['Garonne Violets', 'GRV', '#5F259F', '#FFFFFF', 'Canal du Midi Park'],
  ['Loire Canaries', 'LRC', '#FFE600', '#00843D', 'Erdre Meadow'],
  ['Herault Orange', 'HRO', '#003D7C', '#F36F21', 'Mosson Valley'],
  ['Normandy Sky', 'NMS', '#003B71', '#89CFF0', 'Seine Estuary'],
  ['Burgundy Blues', 'BGB', '#0055A4', '#FFFFFF', 'Yonne River Park'],
  ['Anjou Black & White', 'ABW', '#111111', '#FFFFFF', 'Maine Park'],
  ['Forez Greens', 'FRG', '#008E46', '#FFFFFF', 'Loire Hills'],
];

const FRA_T2_CLUBS: readonly RawClubTuple[] = [
  ['Morbihan Merlus', 'MBM', '#F36F21', '#111111', 'Scorff Stadium'],
  ['Lorraine Garnets', 'LRG', '#7E1938', '#FFFFFF', 'Moselle Island'],
  ['Auvergne Volcanoes', 'AUV', '#C8102E', '#002F6C', 'Puy de Dome Park'],
  ['Paris Capital FC', 'PCF', '#1C355E', '#00A8B5', 'Vincennes Field'],
  ['Aquitaine Anchors', 'AQA', '#0B2241', '#FFFFFF', 'Gironde Quay'],
  ['Calvados Vikings', 'CLV', '#0055A4', '#D2232A', 'Orne Meadow'],
  ['Picardy Unicorns', 'PCU', '#111111', '#FFFFFF', 'Somme Bank'],
  ['Brittany En Avant', 'BEA', '#E30613', '#111111', 'Trieux Stadium'],
  ['Corsica Bears', 'CSB', '#DA291C', '#FFFFFF', 'Gulf Shore Park'],
  ['Corsica Lions', 'CSL', '#0055A4', '#FFFFFF', 'Cap Corse Ground'],
  ['Isere Alpine', 'ISA', '#005CA9', '#FFFFFF', 'Drac Valley'],
  ['Bearn Yellow', 'BRY', '#FFDD00', '#003DA5', 'Gave River Park'],
  ['Savoie Reds', 'SVF', '#D40026', '#FFFFFF', 'Lake Bourget Arena'],
  ['Champagne Blues', 'CHB', '#0055A4', '#FFFFFF', 'Aube River Field'],
  ['Aveyron Blood', 'AVB', '#D52B1E', '#FFCD00', 'Tarn Ridge'],
  ['North Sea Corsairs', 'NSC', '#0072CE', '#FFFFFF', 'Flanders Coast'],
  ['Saint-Ouen Star', 'SOS', '#007A33', '#FFFFFF', 'Clichy Park'],
  ['Maritime Chamois', 'MTC', '#0055A4', '#FFFFFF', 'Sevre Plain'],
];

const ITA_T1_CLUBS: readonly RawClubTuple[] = [
  ['Lombardy Black & Blue', 'LBB', '#010E80', '#111111', 'Navigli Arena'],
  ['Lombardy Red & Black', 'LRB', '#FB090B', '#111111', 'Lombard North'],
  ['Turin Stripes', 'TRS', '#111111', '#FFFFFF', 'Alpine Bowl'],
  ['Bay of Naples Sky', 'BNS', '#12A0D7', '#FFFFFF', 'Vesuvio Park'],
  ['Bergamo Goddess', 'BGG', '#1E71B8', '#111111', 'Serio Stadium'],
  ['Capital Wolves', 'CPW', '#8E1F2F', '#F0BC42', 'Tiber South'],
  ['Capital Eagles', 'CPE', '#87D8F7', '#FFFFFF', 'Flaminio Hills'],
  ['Tuscan Violets', 'TSV', '#482E92', '#FFFFFF', 'Arno Field'],
  ['Emilia Red & Blue', 'ERL', '#1A2F48', '#A21C26', 'Reno Towers'],
  ['Piedmont Bulls', 'PDB', '#8A1E03', '#FFFFFF', 'Po River Park'],
  ['Friuli Bianconeri', 'FRB', '#111111', '#FFFFFF', 'Tagliamento Arena'],
  ['Ligurian Griffins', 'LGG', '#A21C26', '#04244B', 'Bisagno Stadium'],
  ['Lake Como Blues', 'LCB', '#00529F', '#FFFFFF', 'Lario Shore'],
  ['Brianzoli Reds', 'BZR', '#E3001B', '#FFFFFF', 'Lambro Park'],
  ['Sardinia Islanders', 'SDI', '#002350', '#A21C26', 'Campidano Arena'],
  ['Salento Yellow & Red', 'SYR', '#FFED00', '#DA291C', 'Adriatic Heel'],
  ['Ducal Crusaders', 'DCC', '#FFFFFF', '#111111', 'Taro Ground'],
  ['Adige Scaligeri', 'ADS', '#0033A0', '#FFCC00', 'Adige Bend'],
  ['Tuscan Blues', 'TUB', '#0057A4', '#FFFFFF', 'Arno West'],
  ['Venetian Lagoon', 'VNL', '#006847', '#F36F21', 'Sant Elena Park'],
];

const ITA_T2_CLUBS: readonly RawClubTuple[] = [
  ['Emilia Green & Black', 'EGB', '#00A650', '#111111', 'Secchia Park'],
  ['Tuscan Leaning Towers', 'TLT', '#0033A0', '#111111', 'Pisan Meadow'],
  ['Ligurian Eagles', 'LGE', '#FFFFFF', '#111111', 'Gulf of Poets'],
  ['Lombardy Cremona', 'LGC', '#8C8C8C', '#D40026', 'Po Plain Ground'],
  ['Sicily Eagles', 'SCE', '#F2A7B5', '#111111', 'Conca d Oro'],
  ['Genoa Sailors', 'GNS', '#0057A4', '#E11B22', 'Lanterna Harbor'],
  ['Apulia Roosters', 'APR', '#E31B23', '#FFFFFF', 'Murge Stadium'],
  ['Brescia Swallows', 'BSW', '#0055A4', '#FFFFFF', 'Mella Park'],
  ['South Tyrol Alps', 'STA', '#D40026', '#FFFFFF', 'Dolomite Field'],
  ['Calabria Wolves', 'CLW', '#0033A0', '#D40026', 'Crati Valley'],
  ['Calabria Eagles', 'CLE', '#FFD100', '#D40026', 'Ionian Hill'],
  ['Lazio Canaries', 'LZC', '#FFCD00', '#0055A4', 'Cosa River'],
  ['Campania Sea Horses', 'CSH', '#7B1F30', '#FFFFFF', 'Amalfi Gate'],
  ['Campania Wasps', 'CPV', '#FFCD00', '#0033A0', 'Sorrento Coast'],
  ['Modena Canaries', 'MDC', '#FFDD00', '#0033A0', 'Panaro Field'],
  ['Emilia Maroons', 'EMM', '#7A1E2C', '#FFFFFF', 'Crostolo Park'],
  ['Romagna Seahawks', 'RMS', '#111111', '#FFFFFF', 'Savio Ground'],
  ['Mantova Virgils', 'MNV', '#D40026', '#FFFFFF', 'Mincio Lakes'],
  ['Carrara Marble', 'CRM', '#0055A4', '#FFCD00', 'Apuan Quarry'],
  ['Cittadella Towers', 'CTT', '#7E1938', '#FFFFFF', 'Brenta Walls'],
];

const GER_T1_CLUBS: readonly RawClubTuple[] = [
  ['Bavarian Giants', 'BVG', '#DC052D', '#FFFFFF', 'Isar Arena'],
  ['Rhineland Cross', 'RHC', '#E32221', '#111111', 'Wupper Park'],
  ['Westphalia Yellow', 'WPY', '#FDE100', '#111111', 'Emscher Bowl'],
  ['Saxony Bulls', 'SXB', '#DD0741', '#FFFFFF', 'Elster Arena'],
  ['Neckar Swabians', 'NKS', '#E32219', '#FFFFFF', 'Cannstatt Oval'],
  ['Main Eagles', 'MNE', '#E1000F', '#111111', 'Taunus Forest'],
  ['Black Forest Griffins', 'BFG', '#E30613', '#111111', 'Dreisam Park'],
  ['Lower Saxony Wolves', 'LSW', '#65B32E', '#FFFFFF', 'Aller Meadow'],
  ['Kraichgau Village', 'KHV', '#1961B5', '#FFFFFF', 'Elsenz Ground'],
  ['Weser River Greens', 'WRG', '#1D9053', '#FFFFFF', 'Weser Island'],
  ['Rhineland Foals', 'RHF', '#FFFFFF', '#111111', 'Niers Park'],
  ['Swabian Fugger', 'SWF', '#BA3733', '#006837', 'Lech Stadium'],
  ['Rhine Carnival', 'RHN', '#C3141E', '#FFFFFF', 'Rhine Terrace'],
  ['East Berlin Iron', 'EBI', '#D4011D', '#FFFFFF', 'Spree Forest'],
  ['Ruhr Deep Miners', 'RDM', '#005CA9', '#FFFFFF', 'Castroper Park'],
  ['East Alb Red & Blue', 'EAR', '#003E7E', '#E2001A', 'Brenz Hill'],
  ['Elbe Harbour Pirates', 'EHP', '#62422B', '#FFFFFF', 'Altona Dock'],
  ['Baltic Storks', 'BLS', '#0055A4', '#E11B22', 'Kiel Fjord'],
];

const GER_T2_CLUBS: readonly RawClubTuple[] = [
  ['Hanseatic Rothosen', 'HSR', '#0A3F86', '#FFFFFF', 'Alster Park'],
  ['Rhine Billy Goats', 'RBG', '#ED1C24', '#FFFFFF', 'Cathedral Meadow'],
  ['Spree Old Lady', 'SOL', '#005CA9', '#FFFFFF', 'Havel Grounds'],
  ['Ruhr Royal Miners', 'RRM', '#004D9D', '#FFFFFF', 'Emscher North'],
  ['Lower Saxony Reds', 'LSR', '#E30613', '#111111', 'Leine Valley'],
  ['Rhine Fortuna', 'RFT', '#EE1C25', '#FFFFFF', 'Golzheim Park'],
  ['Franconia Red', 'FNR', '#8C142A', '#FFFFFF', 'Pegnitz Ground'],
  ['Baden Wildpark', 'BDW', '#005CA9', '#FFFFFF', 'Hardtwald North'],
  ['Hesse Lilies', 'HSL', '#004E9E', '#FFFFFF', 'Odenwald Gate'],
  ['Palatinate Red Devils', 'PRD', '#C4161C', '#FFFFFF', 'Palatinate Ridge'],
  ['Elbe Blue & White', 'EBW', '#0066B3', '#FFFFFF', 'Borde Stadium'],
  ['Ostwestfalen Blues', 'OWB', '#004B93', '#FFFFFF', 'Lippe Springs'],
  ['Franconia Clover', 'FNC', '#008040', '#FFFFFF', 'Rednitz Field'],
  ['Saar Village', 'SRV', '#111111', '#FFFFFF', 'Spiesen Valley'],
  ['Brunswick Lions', 'BRL', '#FFD500', '#004B93', 'Oker Stadium'],
  ['Westphalia Hawks', 'WPH', '#008040', '#111111', 'Aa River Park'],
  ['Danube Jahn', 'DNJ', '#E30613', '#FFFFFF', 'Regen Bend'],
  ['Swabian Sparrows', 'SWU', '#111111', '#FFFFFF', 'Danube North'],
];

/** Exact Top-5 European nation 2-tier pyramids from Spec Section 5.1. */
export const TOP_FIVE_PYRAMIDS: readonly NationPyramidConfig[] = [
  {
    id: 'nation-eng',
    code: 'ENG',
    name: 'England',
    reputation: 9400,
    leagues: [
      {
        id: 'league-eng-t1',
        slotKey: 'eng-t1',
        nationId: 'nation-eng',
        name: 'Premier Tier',
        tier: 1,
        teamCount: 20,
        promotionSpots: 0,
        promotionPlayoffSpots: 0,
        relegationSpots: 3,
        relegationPlayoffSpots: 0,
        reputation: 9200,
        clubs: buildLeagueClubs('eng-t1', 1, 9000, 6500, 68000, 24000, ENG_T1_CLUBS),
      },
      {
        id: 'league-eng-t2',
        slotKey: 'eng-t2',
        nationId: 'nation-eng',
        name: 'Championship Tier',
        tier: 2,
        teamCount: 24,
        promotionSpots: 2,
        promotionPlayoffSpots: 4,
        relegationSpots: 3,
        relegationPlayoffSpots: 0,
        reputation: 7600,
        clubs: buildLeagueClubs('eng-t2', 2, 6550, 4400, 36000, 12500, ENG_T2_CLUBS),
      },
      {
        id: 'league-eng-t3',
        slotKey: 'eng-t3',
        nationId: 'nation-eng',
        name: 'League One Tier',
        tier: 3,
        teamCount: 24,
        promotionSpots: 2,
        promotionPlayoffSpots: 4,
        relegationSpots: 4,
        relegationPlayoffSpots: 0,
        reputation: 6100,
        clubs: buildLeagueClubs('eng-t3', 3, 5200, 3600, 26000, 6500, ENG_T3_CLUBS),
      },
      {
        id: 'league-eng-t4',
        slotKey: 'eng-t4',
        nationId: 'nation-eng',
        name: 'League Two Tier',
        tier: 4,
        teamCount: 24,
        promotionSpots: 3,
        promotionPlayoffSpots: 4,
        relegationSpots: 0,
        relegationPlayoffSpots: 0,
        reputation: 4900,
        clubs: buildLeagueClubs('eng-t4', 4, 4200, 3000, 18000, 4000, ENG_T4_CLUBS),
      },
    ],
  },
  {
    id: 'nation-esp',
    code: 'ESP',
    name: 'Spain',
    reputation: 9100,
    leagues: [
      {
        id: 'league-esp-t1',
        slotKey: 'esp-t1',
        nationId: 'nation-esp',
        name: 'Primera Tier',
        tier: 1,
        teamCount: 20,
        promotionSpots: 0,
        promotionPlayoffSpots: 0,
        relegationSpots: 3,
        relegationPlayoffSpots: 0,
        reputation: 9000,
        clubs: buildLeagueClubs('esp-t1', 1, 9100, 6250, 76000, 16000, ESP_T1_CLUBS),
      },
      {
        id: 'league-esp-t2',
        slotKey: 'esp-t2',
        nationId: 'nation-esp',
        name: 'Segunda Tier',
        tier: 2,
        teamCount: 22,
        promotionSpots: 2,
        promotionPlayoffSpots: 4,
        relegationSpots: 3,
        relegationPlayoffSpots: 0,
        reputation: 7300,
        clubs: buildLeagueClubs('esp-t2', 2, 6300, 4250, 32000, 10000, ESP_T2_CLUBS),
      },
    ],
  },
  {
    id: 'nation-fra',
    code: 'FRA',
    name: 'France',
    reputation: 8600,
    leagues: [
      {
        id: 'league-fra-t1',
        slotKey: 'fra-t1',
        nationId: 'nation-fra',
        name: 'Ligue Tier 1',
        tier: 1,
        teamCount: 18,
        promotionSpots: 0,
        promotionPlayoffSpots: 0,
        relegationSpots: 2,
        relegationPlayoffSpots: 1,
        reputation: 8500,
        clubs: buildLeagueClubs('fra-t1', 1, 8850, 6100, 58000, 16500, FRA_T1_CLUBS),
      },
      {
        id: 'league-fra-t2',
        slotKey: 'fra-t2',
        nationId: 'nation-fra',
        name: 'Ligue Tier 2',
        tier: 2,
        teamCount: 18,
        promotionSpots: 2,
        promotionPlayoffSpots: 3,
        relegationSpots: 2,
        relegationPlayoffSpots: 1,
        reputation: 6900,
        clubs: buildLeagueClubs('fra-t2', 2, 6100, 4200, 29000, 9500, FRA_T2_CLUBS),
      },
    ],
  },
  {
    id: 'nation-ita',
    code: 'ITA',
    name: 'Italy',
    reputation: 8900,
    leagues: [
      {
        id: 'league-ita-t1',
        slotKey: 'ita-t1',
        nationId: 'nation-ita',
        name: 'Serie Tier A',
        tier: 1,
        teamCount: 20,
        promotionSpots: 0,
        promotionPlayoffSpots: 0,
        relegationSpots: 3,
        relegationPlayoffSpots: 0,
        reputation: 8800,
        clubs: buildLeagueClubs('ita-t1', 1, 8900, 6200, 72000, 14000, ITA_T1_CLUBS),
      },
      {
        id: 'league-ita-t2',
        slotKey: 'ita-t2',
        nationId: 'nation-ita',
        name: 'Serie Tier B',
        tier: 2,
        teamCount: 20,
        promotionSpots: 2,
        promotionPlayoffSpots: 6,
        relegationSpots: 3,
        relegationPlayoffSpots: 0,
        reputation: 7100,
        clubs: buildLeagueClubs('ita-t2', 2, 6200, 4250, 34000, 9500, ITA_T2_CLUBS),
      },
    ],
  },
  {
    id: 'nation-ger',
    code: 'GER',
    name: 'Germany',
    reputation: 9000,
    leagues: [
      {
        id: 'league-ger-t1',
        slotKey: 'ger-t1',
        nationId: 'nation-ger',
        name: 'Bundesliga Tier 1',
        tier: 1,
        teamCount: 18,
        promotionSpots: 0,
        promotionPlayoffSpots: 0,
        relegationSpots: 2,
        relegationPlayoffSpots: 1,
        reputation: 8900,
        clubs: buildLeagueClubs('ger-t1', 1, 9050, 6250, 74000, 15500, GER_T1_CLUBS),
      },
      {
        id: 'league-ger-t2',
        slotKey: 'ger-t2',
        nationId: 'nation-ger',
        name: 'Bundesliga Tier 2',
        tier: 2,
        teamCount: 18,
        promotionSpots: 2,
        promotionPlayoffSpots: 1,
        relegationSpots: 2,
        relegationPlayoffSpots: 1,
        reputation: 7250,
        clubs: buildLeagueClubs('ger-t2', 2, 6400, 4350, 48000, 12000, GER_T2_CLUBS),
      },
      {
        id: 'league-ger-t3',
        slotKey: 'ger-t3',
        nationId: 'nation-ger',
        name: '3. Liga Tier',
        tier: 3,
        teamCount: 20,
        promotionSpots: 2,
        promotionPlayoffSpots: 1,
        relegationSpots: 0,
        relegationPlayoffSpots: 0,
        reputation: 5800,
        clubs: buildLeagueClubs('ger-t3', 3, 5000, 3450, 32000, 8000, GER_T3_CLUBS),
      },
    ],
  },
];

type RawOuterTuple = readonly [
  nationCode: string,
  nationName: string,
  name: string,
  shortName: string,
  primaryColor: string,
  secondaryColor: string,
  reputation: number,
  stadiumName: string,
  stadiumCapacity: number,
];

const RAW_OUTER_CLUBS: readonly RawOuterTuple[] = [
  ['PRT', 'Portugal', 'Lisbon Eagles', 'LSE', '#E30613', '#FFFFFF', 8350, 'Carnide Terrace', 64000],
  ['PRT', 'Portugal', 'Douro Dragons', 'DRD', '#004B9B', '#FFFFFF', 8300, 'Campanha Hill', 50000],
  ['PRT', 'Portugal', 'Lisbon Lions', 'LSL', '#008040', '#FFFFFF', 8250, 'Lumiar Park', 50000],
  ['PRT', 'Portugal', 'Minho Archbishops', 'MNA', '#C8102E', '#FFFFFF', 7450, 'Quarry Stadium', 30000],
  ['NED', 'Netherlands', 'Amstel Lancers', 'AML', '#D2122E', '#FFFFFF', 8200, 'Amstel Arena', 55000],
  ['NED', 'Netherlands', 'Brabant Lamps', 'BRLP', '#EE1C25', '#FFFFFF', 8150, 'Eindhoven Bowl', 35000],
  ['NED', 'Netherlands', 'Maas Dockers', 'MSD', '#E30613', '#FFFFFF', 8050, 'Meuse Basin', 51000],
  ['NED', 'Netherlands', 'Alkmaar Cheeseheads', 'ALK', '#DA291C', '#FFFFFF', 7350, 'North Holland Ground', 19500],
  ['BEL', 'Belgium', 'Flanders Bruges', 'FLB', '#0055A4', '#111111', 7850, 'Belfry Park', 29000],
  ['BEL', 'Belgium', 'Brussels Mauves', 'BRM', '#5E2B86', '#FFFFFF', 7600, 'Senne Valley', 22500],
  ['BEL', 'Belgium', 'Brussels Unionists', 'BRU', '#FFD100', '#003B7B', 7500, 'Duden Park', 12000],
  ['SCO', 'Scotland', 'Glasgow Hoops', 'GLH', '#018749', '#FFFFFF', 7800, 'Clyde East', 60400],
  ['SCO', 'Scotland', 'Glasgow Blues', 'GGB', '#1B458F', '#FFFFFF', 7700, 'Clyde South', 50800],
  ['AUT', 'Austria', 'Mozart Bulls', 'MZB', '#DD0741', '#FFFFFF', 7650, 'Salzach Arena', 30100],
  ['AUT', 'Austria', 'Vienna Greens', 'VNG', '#008040', '#FFFFFF', 7150, 'Danube West', 28000],
  ['SUI', 'Switzerland', 'Bernese Bears', 'BNB', '#FFD200', '#111111', 7550, 'Aare Stadium', 31500],
  ['SUI', 'Switzerland', 'Rhine Red & Blue', 'RRB', '#E30613', '#004B9B', 7350, 'Saint Jakob Park', 38500],
  ['TUR', 'Turkey', 'Bosphorus Lions', 'BSLN', '#A90432', '#FDB912', 8050, 'Golden Horn Park', 52000],
  ['TUR', 'Turkey', 'Kadikoy Canaries', 'KDK', '#FFED00', '#002D72', 7950, 'Marmara Arena', 47800],
  ['TUR', 'Turkey', 'Bosphorus Eagles', 'BSE', '#111111', '#FFFFFF', 7700, 'Dolmabahce Bowl', 42500],
  ['GRE', 'Greece', 'Piraeus Legends', 'PRL', '#D40026', '#FFFFFF', 7600, 'Aegean Port', 33000],
  ['GRE', 'Greece', 'Thessaloniki Double Eagles', 'TDE', '#111111', '#FFFFFF', 7400, 'Thermaic Ground', 28700],
  ['DEN', 'Denmark', 'Zealand Lions', 'ZLL', '#003B7B', '#FFFFFF', 7550, 'Oresund Park', 38000],
  ['DEN', 'Denmark', 'Jutland Wolves', 'JTW', '#111111', '#D40026', 7150, 'Heath Arena', 12000],
  ['NOR', 'Norway', 'Arctic Yellows', 'ARY', '#FFDD00', '#111111', 7400, 'Lofoten Wind Park', 10000],
  ['NOR', 'Norway', 'Fjord Blues', 'FJB', '#0055A4', '#FFFFFF', 7000, 'Romsdal Ground', 11200],
  ['SWE', 'Sweden', 'Scania Sky Blues', 'SCK', '#6CAEE0', '#FFFFFF', 7250, 'Oresund South', 22500],
  ['POL', 'Poland', 'Vistula Royals', 'VSR', '#00843D', '#FFFFFF', 7200, 'Warsaw Bank', 31800],
  ['CZE', 'Czechia', 'Bohemian Maroons', 'BHM', '#7B112C', '#FFFFFF', 7450, 'Vltava Hill', 18800],
  ['CZE', 'Czechia', 'Vltava Stars', 'VLS', '#E30613', '#FFFFFF', 7400, 'Eden Terrace', 19300],
  ['CRO', 'Croatia', 'Zagreb Blues', 'ZGB', '#0047AB', '#FFFFFF', 7500, 'Sava Stadium', 25000],
  ['UKR', 'Ukraine', 'Donbas Miners', 'DBM', '#F36F21', '#111111', 7750, 'Steppe Arena', 35000],
  ['UKR', 'Ukraine', 'Dnipro Whites', 'DNW', '#0055A4', '#FFFFFF', 7450, 'Dnieper Bowl', 42000],
  ['BRA', 'Brazil', 'Rio Scarlet', 'RSC', '#C8102E', '#111111', 8250, 'Guanabara Bowl', 78000],
  ['BRA', 'Brazil', 'Sao Paulo Greens', 'SPG', '#006437', '#FFFFFF', 8200, 'Pompeia Arena', 43700],
  ['BRA', 'Brazil', 'Minas Roosters', 'MNR', '#111111', '#FFFFFF', 7850, 'Belo Horizonte Bowl', 46000],
  ['BRA', 'Brazil', 'Rio Lone Stars', 'RLS', '#111111', '#FFFFFF', 7800, 'Engenho Park', 44600],
  ['ARG', 'Argentina', 'Nunez Crimson', 'NCR', '#FFFFFF', '#D52B1E', 8200, 'Nunez Monument', 84000],
  ['ARG', 'Argentina', 'Porteno Sailors', 'PTS', '#003876', '#F5B800', 8100, 'Riachuelo Bowl', 54000],
  ['ARG', 'Argentina', 'Avellaneda Academy', 'AVA', '#6CAEE0', '#FFFFFF', 7750, 'Cilindro Park', 51000],
  ['URU', 'Uruguay', 'Montevideo Tricolor', 'MVT', '#003893', '#D40026', 7500, 'Parque Central', 34000],
  ['COL', 'Colombia', 'Medellin Verdolagas', 'MDV', '#00843D', '#FFFFFF', 7450, 'Aburra Stadium', 40900],
  ['USA', 'United States', 'Flamingo South', 'FLS', '#F5B5C8', '#111111', 7600, 'Biscayne Field', 25000],
  ['USA', 'United States', 'Angel City Gold', 'ACG', '#C59B27', '#111111', 7450, 'Exposition Bowl', 22000],
  ['MEX', 'Mexico', 'Azteca Eagles', 'AZE', '#FDE100', '#002D72', 7650, 'Pedregal Arena', 81000],
  ['MEX', 'Mexico', 'Nuevo Leon Tigers', 'NLT', '#FBB016', '#003876', 7450, 'Monterrey Ridge', 42000],
  ['JPN', 'Japan', 'Kobe Crimson', 'KBC', '#9E1B32', '#FFFFFF', 7250, 'Hyogo Harbor', 30100],
  ['KOR', 'South Korea', 'Ulsan Tigers', 'ULT', '#0047A0', '#FFD100', 7200, 'East Sea Bowl', 44100],
];

/** 48 outer-world European & global clubs for continental cups and international scouting. */
export const OUTER_WORLD_CLUBS: readonly OuterWorldClubTemplate[] = RAW_OUTER_CLUBS.map(
  (
    [
      nationCode,
      nationName,
      name,
      shortName,
      primaryColor,
      secondaryColor,
      reputation,
      stadiumName,
      stadiumCapacity,
    ],
    idx,
  ) => {
    const num = String(idx + 1).padStart(2, '0');
    const codeLower = nationCode.toLowerCase();
    return {
      slotKey: `outer-${num}`,
      nationId: `outer-${codeLower}`,
      nationCode,
      nationName,
      leagueId: `outer-${codeLower}-t1`,
      name,
      shortName,
      primaryColor,
      secondaryColor,
      reputation,
      stadiumName,
      stadiumCapacity,
    };
  },
);

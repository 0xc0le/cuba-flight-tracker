// Everything you are likely to want to change lives here.

// Cuban airports to watch. "primary" is polled on every run; the rest once a day.
export const AIRPORTS = {
  MUHA: { iata: 'HAV', city: 'Havana', primary: true },
  MUVR: { iata: 'VRA', city: 'Varadero' },
  MUHG: { iata: 'HOG', city: 'Holguín' },
  MUSC: { iata: 'SNU', city: 'Santa Clara' },
  MUCM: { iata: 'CMW', city: 'Camagüey' },
  MUCU: { iata: 'SCU', city: 'Santiago de Cuba' },
};

// Operators counted as REGULAR scheduled service. Regional affiliates roll up
// into the brand that sells the ticket. Any other operator arriving from the US
// (charters, cargo, government contract flights) is stored but reported separately.
export const CARRIERS = {
  AAL: 'American', ENY: 'American', RPA: 'American', JIA: 'American', PDT: 'American',
  DAL: 'Delta', EDV: 'Delta',
  SWA: 'Southwest',
  JBU: 'JetBlue',
  UAL: 'United',
};

// Names for non-US passenger airlines seen in Havana. Unknown codes are shown as they are.
export const FOREIGN = {
  CMP: 'Copa', VIV: 'Viva', RPB: 'Wingo', AMX: 'Aeroméxico', SHH: 'Sky High', AEA: 'Air Europa', CCA: 'Air China', BWA: 'Caribbean Airlines',
  IWY: 'interCaribbean', BHS: 'Bahamasair', NOS: 'Neos', IBE: 'Iberia', WFL: 'World2Fly', THY: 'Turkish Airlines', CFG: 'Condor', AVA: 'Avianca',
  ACA: 'Air Canada', SWG: 'Sunwing', TSC: 'Air Transat', WJA: 'WestJet', CUB: 'Cubana', AFR: 'Air France', TPU: 'Avianca Perú', VOI: 'Volaris', CVA: 'Conviasa', EVE: 'Iberojet',
};
export const CARGO = ['CJT', 'FDX', 'UPS', 'GTI', 'DHK', 'MAA', 'TPA', 'ABX'];

// ICAO codes beginning with K are the contiguous 48 states + DC.
// Alaska/Hawaii (P...) and Puerto Rico (TJ...) are therefore excluded.
export const isConus = (icao) => /^K[A-Z0-9]{3}$/.test(icao || '');

export const TIME_ZONE = 'America/New_York';

export const RULES = {
  haltHours: 24,        // no regular US arrival in Havana for this long => HALTED
  ceasedHours: 72,      // ...and this long => CEASED
  sharpDropRatio: 0.5,  // last 24h below this share of baseline => SHARP DROP
  reducedRatio: 0.75,   // 7-day average below this share of baseline => REDUCED
  baselineDays: 28,     // baseline = median full day over this window
  minBaselineDays: 4,
  keepDays: 730,
};

/**
 * The time zone of one lead: from a `timezone` CSV column when it names a real
 * zone, else guessed from the lead's location. Null when neither tells it, so
 * the campaign's own zone applies. A guess is only made when the place maps to
 * one zone: "USA" alone does not, "Austin, TX" does.
 */

export function isTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

/** Short names people type in a CSV. Each maps to the zone most of its users mean. */
const ABBREVIATIONS: Record<string, string> = {
  est: 'America/New_York',
  edt: 'America/New_York',
  et: 'America/New_York',
  eastern: 'America/New_York',
  cst: 'America/Chicago',
  cdt: 'America/Chicago',
  ct: 'America/Chicago',
  central: 'America/Chicago',
  mst: 'America/Denver',
  mdt: 'America/Denver',
  mt: 'America/Denver',
  mountain: 'America/Denver',
  pst: 'America/Los_Angeles',
  pdt: 'America/Los_Angeles',
  pt: 'America/Los_Angeles',
  pacific: 'America/Los_Angeles',
  akst: 'America/Anchorage',
  hst: 'Pacific/Honolulu',
  bst: 'Europe/London',
  cet: 'Europe/Paris',
  cest: 'Europe/Paris',
  eet: 'Europe/Athens',
  eest: 'Europe/Athens',
  ist: 'Asia/Kolkata',
  sgt: 'Asia/Singapore',
  jst: 'Asia/Tokyo',
  kst: 'Asia/Seoul',
  aest: 'Australia/Sydney',
  aedt: 'Australia/Sydney',
  awst: 'Australia/Perth',
  nzst: 'Pacific/Auckland',
  nzdt: 'Pacific/Auckland',
};

/** A zone name, an abbreviation, or a whole-hour offset such as "UTC+2". */
export function readZone(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (!text || text.length > 64) return null;
  const short = ABBREVIATIONS[text.toLowerCase()];
  if (short) return short;
  const offset = /^(?:utc|gmt)\s*([+-])\s*(\d{1,2})(?::?00)?$/i.exec(text);
  if (offset) {
    const hours = Number(offset[2]);
    if (hours > 14) return null;
    // The Etc zones have the sign turned round: UTC+2 is Etc/GMT-2.
    return hours === 0 ? 'UTC' : `Etc/GMT${offset[1] === '+' ? '-' : '+'}${hours}`;
  }
  if (/^(utc|gmt|z)$/i.test(text)) return 'UTC';
  // Only names with a slash, so "Paris" or "EST5EDT" style values do not pass by accident.
  return text.includes('/') && isTimeZone(text) ? text : null;
}

const US_STATES: Array<[string, string, string]> = [
  ['alabama', 'al', 'America/Chicago'],
  ['alaska', 'ak', 'America/Anchorage'],
  ['arizona', 'az', 'America/Phoenix'],
  ['arkansas', 'ar', 'America/Chicago'],
  ['california', 'ca', 'America/Los_Angeles'],
  ['colorado', 'co', 'America/Denver'],
  ['connecticut', 'ct', 'America/New_York'],
  ['delaware', 'de', 'America/New_York'],
  ['district of columbia', 'dc', 'America/New_York'],
  ['florida', 'fl', 'America/New_York'],
  ['georgia', 'ga', 'America/New_York'],
  ['hawaii', 'hi', 'Pacific/Honolulu'],
  ['idaho', 'id', 'America/Boise'],
  ['illinois', 'il', 'America/Chicago'],
  ['indiana', 'in', 'America/Indiana/Indianapolis'],
  ['iowa', 'ia', 'America/Chicago'],
  ['kansas', 'ks', 'America/Chicago'],
  ['kentucky', 'ky', 'America/New_York'],
  ['louisiana', 'la', 'America/Chicago'],
  ['maine', 'me', 'America/New_York'],
  ['maryland', 'md', 'America/New_York'],
  ['massachusetts', 'ma', 'America/New_York'],
  ['michigan', 'mi', 'America/Detroit'],
  ['minnesota', 'mn', 'America/Chicago'],
  ['mississippi', 'ms', 'America/Chicago'],
  ['missouri', 'mo', 'America/Chicago'],
  ['montana', 'mt', 'America/Denver'],
  ['nebraska', 'ne', 'America/Chicago'],
  ['nevada', 'nv', 'America/Los_Angeles'],
  ['new hampshire', 'nh', 'America/New_York'],
  ['new jersey', 'nj', 'America/New_York'],
  ['new mexico', 'nm', 'America/Denver'],
  ['new york', 'ny', 'America/New_York'],
  ['north carolina', 'nc', 'America/New_York'],
  ['north dakota', 'nd', 'America/Chicago'],
  ['ohio', 'oh', 'America/New_York'],
  ['oklahoma', 'ok', 'America/Chicago'],
  ['oregon', 'or', 'America/Los_Angeles'],
  ['pennsylvania', 'pa', 'America/New_York'],
  ['rhode island', 'ri', 'America/New_York'],
  ['south carolina', 'sc', 'America/New_York'],
  ['south dakota', 'sd', 'America/Chicago'],
  ['tennessee', 'tn', 'America/Chicago'],
  ['texas', 'tx', 'America/Chicago'],
  ['utah', 'ut', 'America/Denver'],
  ['vermont', 'vt', 'America/New_York'],
  ['virginia', 'va', 'America/New_York'],
  ['washington', 'wa', 'America/Los_Angeles'],
  ['west virginia', 'wv', 'America/New_York'],
  ['wisconsin', 'wi', 'America/Chicago'],
  ['wyoming', 'wy', 'America/Denver'],
];

/** Regions of countries that span several zones. */
const REGIONS: Record<string, string> = {
  ...Object.fromEntries(US_STATES.map(([name, , zone]) => [name, zone])),
  'british columbia': 'America/Vancouver',
  alberta: 'America/Edmonton',
  saskatchewan: 'America/Regina',
  manitoba: 'America/Winnipeg',
  ontario: 'America/Toronto',
  quebec: 'America/Toronto',
  'nova scotia': 'America/Halifax',
  'new brunswick': 'America/Moncton',
  newfoundland: 'America/St_Johns',
  'new south wales': 'Australia/Sydney',
  nsw: 'Australia/Sydney',
  victoria: 'Australia/Melbourne',
  queensland: 'Australia/Brisbane',
  'western australia': 'Australia/Perth',
  'south australia': 'Australia/Adelaide',
  tasmania: 'Australia/Hobart',
  act: 'Australia/Sydney',
  'northern territory': 'Australia/Darwin',
};

const CITIES: Record<string, string> = {
  'new york': 'America/New_York',
  'new york city': 'America/New_York',
  nyc: 'America/New_York',
  manhattan: 'America/New_York',
  brooklyn: 'America/New_York',
  boston: 'America/New_York',
  philadelphia: 'America/New_York',
  'washington dc': 'America/New_York',
  // Before the regions, so "Washington, DC" is not read as the state of Washington.
  dc: 'America/New_York',
  atlanta: 'America/New_York',
  miami: 'America/New_York',
  charlotte: 'America/New_York',
  pittsburgh: 'America/New_York',
  detroit: 'America/Detroit',
  chicago: 'America/Chicago',
  austin: 'America/Chicago',
  dallas: 'America/Chicago',
  houston: 'America/Chicago',
  'san antonio': 'America/Chicago',
  nashville: 'America/Chicago',
  minneapolis: 'America/Chicago',
  denver: 'America/Denver',
  boulder: 'America/Denver',
  'salt lake city': 'America/Denver',
  phoenix: 'America/Phoenix',
  'los angeles': 'America/Los_Angeles',
  'san francisco': 'America/Los_Angeles',
  'san jose': 'America/Los_Angeles',
  'san diego': 'America/Los_Angeles',
  'palo alto': 'America/Los_Angeles',
  'bay area': 'America/Los_Angeles',
  seattle: 'America/Los_Angeles',
  portland: 'America/Los_Angeles',
  'las vegas': 'America/Los_Angeles',
  toronto: 'America/Toronto',
  ottawa: 'America/Toronto',
  montreal: 'America/Toronto',
  vancouver: 'America/Vancouver',
  calgary: 'America/Edmonton',
  edmonton: 'America/Edmonton',
  winnipeg: 'America/Winnipeg',
  'mexico city': 'America/Mexico_City',
  'sao paulo': 'America/Sao_Paulo',
  'rio de janeiro': 'America/Sao_Paulo',
  'buenos aires': 'America/Argentina/Buenos_Aires',
  santiago: 'America/Santiago',
  bogota: 'America/Bogota',
  lima: 'America/Lima',
  london: 'Europe/London',
  manchester: 'Europe/London',
  edinburgh: 'Europe/London',
  dublin: 'Europe/Dublin',
  paris: 'Europe/Paris',
  berlin: 'Europe/Berlin',
  munich: 'Europe/Berlin',
  hamburg: 'Europe/Berlin',
  frankfurt: 'Europe/Berlin',
  amsterdam: 'Europe/Amsterdam',
  brussels: 'Europe/Brussels',
  madrid: 'Europe/Madrid',
  barcelona: 'Europe/Madrid',
  lisbon: 'Europe/Lisbon',
  rome: 'Europe/Rome',
  milan: 'Europe/Rome',
  zurich: 'Europe/Zurich',
  geneva: 'Europe/Zurich',
  vienna: 'Europe/Vienna',
  stockholm: 'Europe/Stockholm',
  oslo: 'Europe/Oslo',
  copenhagen: 'Europe/Copenhagen',
  helsinki: 'Europe/Helsinki',
  warsaw: 'Europe/Warsaw',
  prague: 'Europe/Prague',
  athens: 'Europe/Athens',
  istanbul: 'Europe/Istanbul',
  moscow: 'Europe/Moscow',
  kyiv: 'Europe/Kyiv',
  dubai: 'Asia/Dubai',
  'abu dhabi': 'Asia/Dubai',
  riyadh: 'Asia/Riyadh',
  'tel aviv': 'Asia/Jerusalem',
  cairo: 'Africa/Cairo',
  lagos: 'Africa/Lagos',
  nairobi: 'Africa/Nairobi',
  johannesburg: 'Africa/Johannesburg',
  'cape town': 'Africa/Johannesburg',
  mumbai: 'Asia/Kolkata',
  bangalore: 'Asia/Kolkata',
  bengaluru: 'Asia/Kolkata',
  delhi: 'Asia/Kolkata',
  'new delhi': 'Asia/Kolkata',
  hyderabad: 'Asia/Kolkata',
  chennai: 'Asia/Kolkata',
  pune: 'Asia/Kolkata',
  karachi: 'Asia/Karachi',
  dhaka: 'Asia/Dhaka',
  singapore: 'Asia/Singapore',
  'kuala lumpur': 'Asia/Kuala_Lumpur',
  jakarta: 'Asia/Jakarta',
  bangkok: 'Asia/Bangkok',
  manila: 'Asia/Manila',
  'hong kong': 'Asia/Hong_Kong',
  shanghai: 'Asia/Shanghai',
  beijing: 'Asia/Shanghai',
  shenzhen: 'Asia/Shanghai',
  taipei: 'Asia/Taipei',
  seoul: 'Asia/Seoul',
  tokyo: 'Asia/Tokyo',
  osaka: 'Asia/Tokyo',
  sydney: 'Australia/Sydney',
  melbourne: 'Australia/Melbourne',
  brisbane: 'Australia/Brisbane',
  perth: 'Australia/Perth',
  adelaide: 'Australia/Adelaide',
  auckland: 'Pacific/Auckland',
  wellington: 'Pacific/Auckland',
};

/** Countries that keep one zone, or one zone for nearly all of their people. */
const COUNTRIES: Record<string, string> = {
  'united kingdom': 'Europe/London',
  uk: 'Europe/London',
  'great britain': 'Europe/London',
  england: 'Europe/London',
  scotland: 'Europe/London',
  wales: 'Europe/London',
  ireland: 'Europe/Dublin',
  france: 'Europe/Paris',
  germany: 'Europe/Berlin',
  deutschland: 'Europe/Berlin',
  netherlands: 'Europe/Amsterdam',
  'the netherlands': 'Europe/Amsterdam',
  belgium: 'Europe/Brussels',
  luxembourg: 'Europe/Luxembourg',
  spain: 'Europe/Madrid',
  portugal: 'Europe/Lisbon',
  italy: 'Europe/Rome',
  switzerland: 'Europe/Zurich',
  austria: 'Europe/Vienna',
  sweden: 'Europe/Stockholm',
  norway: 'Europe/Oslo',
  denmark: 'Europe/Copenhagen',
  finland: 'Europe/Helsinki',
  poland: 'Europe/Warsaw',
  'czech republic': 'Europe/Prague',
  czechia: 'Europe/Prague',
  hungary: 'Europe/Budapest',
  romania: 'Europe/Bucharest',
  greece: 'Europe/Athens',
  turkey: 'Europe/Istanbul',
  turkiye: 'Europe/Istanbul',
  ukraine: 'Europe/Kyiv',
  israel: 'Asia/Jerusalem',
  'united arab emirates': 'Asia/Dubai',
  uae: 'Asia/Dubai',
  'saudi arabia': 'Asia/Riyadh',
  egypt: 'Africa/Cairo',
  nigeria: 'Africa/Lagos',
  kenya: 'Africa/Nairobi',
  'south africa': 'Africa/Johannesburg',
  india: 'Asia/Kolkata',
  pakistan: 'Asia/Karachi',
  bangladesh: 'Asia/Dhaka',
  'sri lanka': 'Asia/Colombo',
  nepal: 'Asia/Kathmandu',
  singapore: 'Asia/Singapore',
  malaysia: 'Asia/Kuala_Lumpur',
  thailand: 'Asia/Bangkok',
  vietnam: 'Asia/Ho_Chi_Minh',
  philippines: 'Asia/Manila',
  china: 'Asia/Shanghai',
  taiwan: 'Asia/Taipei',
  'south korea': 'Asia/Seoul',
  korea: 'Asia/Seoul',
  japan: 'Asia/Tokyo',
  'new zealand': 'Pacific/Auckland',
  argentina: 'America/Argentina/Buenos_Aires',
  colombia: 'America/Bogota',
  peru: 'America/Lima',
  chile: 'America/Santiago',
};

const clean = (value: string) =>
  value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[.]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

const STATE_CODES = new Map(US_STATES.map(([, code, zone]) => [code, zone]));

/** The zone a free-text place like "Austin, TX, USA" lies in, when it lies in one. */
export function zoneOfPlace(location: string): string | null {
  if (location.length > 200) return null;
  const parts = location
    .split(/[,;|/()]| - /)
    .map(clean)
    .filter(Boolean);
  for (const part of parts) {
    if (CITIES[part]) return CITIES[part];
  }
  for (const part of parts) {
    if (REGIONS[part]) return REGIONS[part];
  }
  // "Austin, TX": a two-letter code after a place is a US state.
  for (const part of parts.slice(1)) {
    if (STATE_CODES.has(part)) return STATE_CODES.get(part)!;
  }
  for (const part of parts) {
    if (COUNTRIES[part]) return COUNTRIES[part];
  }
  return null;
}

const ZONE_KEYS = new Set(['timezone', 'tz', 'zone']);

/** The zone of one lead, or null to use the campaign's zone. */
export function leadZone(lead: { custom: unknown; location: string }): string | null {
  if (lead.custom && typeof lead.custom === 'object') {
    for (const [key, value] of Object.entries(lead.custom as Record<string, unknown>)) {
      if (!ZONE_KEYS.has(key.toLowerCase().replace(/[^a-z]/g, ''))) continue;
      const zone = readZone(value);
      if (zone) return zone;
    }
  }
  return lead.location ? zoneOfPlace(lead.location) : null;
}

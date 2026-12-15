// backend/src/modules/siteTracking/classify.js
// Turns what a browser sends into readable fields: traffic channel and source,
// device / browser / OS from the user agent, and an approximate country.
// No IP address is stored or looked up.

const AI_HOSTS = [
  [/chatgpt\.com|chat\.openai|openai\.com/, 'ChatGPT'],
  [/perplexity\.ai/, 'Perplexity'],
  [/gemini\.google|bard\.google/, 'Gemini'],
  [/claude\.ai/, 'Claude'],
  [/copilot\.microsoft|copilot\.cloud\.microsoft/, 'Copilot'],
  [/deepseek\./, 'DeepSeek'],
  [/meta\.ai/, 'Meta AI'],
  [/you\.com/, 'You.com'],
  [/grok\.com|x\.ai/, 'Grok'],
  [/mistral\.ai|chat\.mistral/, 'Mistral'],
];
const SEARCH_HOSTS = /(^|\.)(google\.[a-z.]+|bing\.com|yahoo\.[a-z.]+|duckduckgo\.com|yandex\.[a-z.]+|baidu\.com|ecosia\.org|search\.brave\.com|naver\.com|seznam\.cz|qwant\.com|startpage\.com|aol\.com)$/;
const SOCIAL_HOSTS = /(^|\.)(facebook\.com|fb\.com|fb\.me|instagram\.com|t\.co|twitter\.com|x\.com|linkedin\.com|lnkd\.in|pinterest\.[a-z.]+|pin\.it|reddit\.com|youtube\.com|youtu\.be|tiktok\.com|quora\.com|whatsapp\.com|wa\.me|telegram\.org|t\.me|threads\.net|snapchat\.com|medium\.com|tumblr\.com|vk\.com)$/;
const EMAIL_HOSTS = /(^|\.)(mail\.google\.com|outlook\.(live|office)\.com|mail\.yahoo\.com)$/;

// Apps that open links in their own built-in browser and name themselves in
// the user agent. Many of them send no referrer, so without this the visit
// would look "Direct" (e.g. most TikTok traffic). Order matters: Messenger and
// Instagram also carry Facebook's tokens.
const IN_APP = [
  [/FBAN\/Messenger|MessengerForiOS|FB_IAB\/Orca|Orca-Android|MessengerLite/i, 'Facebook Messenger', 'Organic Social'],
  [/Instagram/i, 'Instagram', 'Organic Social'],
  [/Barcelona/, 'Threads', 'Organic Social'],
  [/FBAN|FBAV|FB_IAB|FBIOS|\[FB/i, 'Facebook', 'Organic Social'],
  [/BytedanceWebview|musical_ly|trill_\d|TikTok|ByteLocale/i, 'TikTok', 'Organic Social'],
  [/LinkedInApp/i, 'LinkedIn', 'Organic Social'],
  [/Snapchat/i, 'Snapchat', 'Organic Social'],
  [/Pinterest/i, 'Pinterest', 'Organic Social'],
  [/Twitter for|TwitterAndroid|\bX\/\d/i, 'X (Twitter)', 'Organic Social'],
  [/Reddit\//i, 'Reddit', 'Organic Social'],
  [/\bLine\/\d/i, 'LINE', 'Organic Social'],
  [/Telegram/i, 'Telegram', 'Organic Social'],
  [/\bGSA\/\d/, 'Google', 'Organic Search'],
];

/** The app whose built-in browser this is, if any: [name, channel]. */
export function inAppSource(ua = '') {
  const hit = IN_APP.find(([re]) => re.test(ua || ''));
  return hit ? [hit[1], hit[2]] : null;
}

function hostOf(url) {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
}
const clip = (v, n) => (v ? String(v).slice(0, n) : null);

/**
 * Channel and source for a session, from its first page's address (utm tags,
 * click ids) and the site it came from.
 */
export function classifyTraffic(landingQuery, referrer, siteHost, userAgent = '') {
  let q;
  try {
    q = new URLSearchParams(landingQuery || '');
  } catch {
    q = new URLSearchParams();
  }
  const utmSource = (q.get('utm_source') || '').trim().toLowerCase();
  const utmMedium = (q.get('utm_medium') || '').trim().toLowerCase();
  const campaign = clip(q.get('utm_campaign'), 255);
  const term = clip(q.get('utm_term'), 255);
  const refHost = hostOf(referrer);
  const internal = refHost && siteHost && (refHost === siteHost || refHost.endsWith(`.${siteHost}`) || siteHost.endsWith(`.${refHost}`));
  const ref = internal ? '' : refHost;
  const ai = AI_HOSTS.find(([re]) => re.test(ref) || re.test(utmSource));

  let channel;
  if (q.get('gclid') || q.get('gbraid') || q.get('wbraid') || q.get('msclkid') || /^(cpc|ppc|paidsearch|paid_search|sem)$/.test(utmMedium)) {
    channel = 'Paid Search';
  } else if (/^(paid_?social|social_?paid|paid-social|cpm)$/.test(utmMedium) || ((q.get('fbclid') || q.get('ttclid') || q.get('li_fat_id')) && /paid|cpc|ad/.test(utmMedium))) {
    channel = 'Paid Social';
  } else if (/display|banner|cpm/.test(utmMedium)) channel = 'Display';
  else if (/^e-?mail|newsletter/.test(utmMedium) || EMAIL_HOSTS.test(ref)) channel = 'Email';
  else if (/affiliate/.test(utmMedium)) channel = 'Affiliate';
  else if (ai) channel = 'AI Assistant';
  else if (/social|sm/.test(utmMedium) || SOCIAL_HOSTS.test(ref) || q.get('fbclid')) channel = 'Organic Social';
  else if (SEARCH_HOSTS.test(ref) || utmMedium === 'organic') channel = 'Organic Search';
  else if (utmMedium === 'referral' || ref) channel = 'Referral';
  else if (utmSource) channel = 'Other campaign';
  else channel = 'Direct';

  // No referrer and no tags, but opened inside a known app: credit the app
  let appSource = null;
  if (channel === 'Direct') {
    const app = inAppSource(userAgent);
    if (app) {
      channel = app[1];
      appSource = `${app[0]} (app)`;
    }
  }

  const source = utmSource || (ai ? ai[1] : ref) || appSource || '(direct)';
  const medium =
    utmMedium ||
    (channel === 'Organic Search' ? 'organic' : channel === 'Paid Search' ? 'cpc' : channel === 'Direct' ? '(none)' : channel === 'Organic Social' ? 'social' : channel === 'AI Assistant' ? 'ai' : 'referral');

  return { channel, source: clip(source, 255), medium: clip(medium, 100), campaign, term, refHost: clip(ref || null, 255), referrer: internal ? null : clip(referrer, 700) };
}

const BOT_RE = /bot|crawl|spider|slurp|headless|lighthouse|pagespeed|preview|facebookexternalhit|bingpreview|pingdom|uptime|gtmetrix|python|curl|wget|axios|node-fetch|go-http|java\/|phantom|selenium|puppeteer|playwright/i;
export const isBot = (ua) => !ua || BOT_RE.test(ua);

export function parseUserAgent(ua = '') {
  const device = /iPad|Tablet|PlayBook|Silk|(Android(?!.*Mobile))/i.test(ua) ? 'tablet' : /Mobi|iPhone|iPod|Android|BlackBerry|IEMobile|Opera Mini/i.test(ua) ? 'mobile' : 'desktop';
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /OPR\/|Opera/.test(ua)
      ? 'Opera'
      : /SamsungBrowser/.test(ua)
        ? 'Samsung Internet'
        : /FBAN|FBAV|Instagram/.test(ua)
          ? 'In-app (Meta)'
          : /CriOS|Chrome\//.test(ua)
            ? 'Chrome'
            : /FxiOS|Firefox\//.test(ua)
              ? 'Firefox'
              : /Safari\//.test(ua)
                ? 'Safari'
                : 'Other';
  const os = /Windows/.test(ua)
    ? 'Windows'
    : /Android/.test(ua)
      ? 'Android'
      : /iPhone|iPad|iPod/.test(ua)
        ? 'iOS'
        : /CrOS/.test(ua)
          ? 'ChromeOS'
          : /Mac OS X|Macintosh/.test(ua)
            ? 'macOS'
            : /Linux/.test(ua)
              ? 'Linux'
              : 'Other';
  return { device, browser, os };
}

// Browser time zone → country (approximate, no IP lookup)
const TZ_COUNTRY = {
  'Asia/Kolkata': 'IN', 'Asia/Calcutta': 'IN',
  'America/New_York': 'US', 'America/Chicago': 'US', 'America/Denver': 'US', 'America/Los_Angeles': 'US', 'America/Phoenix': 'US',
  'America/Anchorage': 'US', 'Pacific/Honolulu': 'US', 'America/Detroit': 'US', 'America/Boise': 'US', 'America/Indiana/Indianapolis': 'US',
  'America/Kentucky/Louisville': 'US', 'America/Juneau': 'US', 'America/Puerto_Rico': 'PR',
  'America/Toronto': 'CA', 'America/Vancouver': 'CA', 'America/Edmonton': 'CA', 'America/Winnipeg': 'CA', 'America/Halifax': 'CA',
  'America/St_Johns': 'CA', 'America/Regina': 'CA', 'America/Montreal': 'CA',
  'Europe/London': 'GB', 'Europe/Dublin': 'IE', 'Europe/Paris': 'FR', 'Europe/Berlin': 'DE', 'Europe/Madrid': 'ES', 'Europe/Rome': 'IT',
  'Europe/Amsterdam': 'NL', 'Europe/Brussels': 'BE', 'Europe/Zurich': 'CH', 'Europe/Vienna': 'AT', 'Europe/Stockholm': 'SE', 'Europe/Oslo': 'NO',
  'Europe/Copenhagen': 'DK', 'Europe/Helsinki': 'FI', 'Europe/Warsaw': 'PL', 'Europe/Prague': 'CZ', 'Europe/Budapest': 'HU', 'Europe/Bucharest': 'RO',
  'Europe/Sofia': 'BG', 'Europe/Athens': 'GR', 'Europe/Lisbon': 'PT', 'Europe/Istanbul': 'TR', 'Europe/Kiev': 'UA', 'Europe/Kyiv': 'UA',
  'Europe/Moscow': 'RU', 'Europe/Minsk': 'BY', 'Europe/Riga': 'LV', 'Europe/Vilnius': 'LT', 'Europe/Tallinn': 'EE', 'Europe/Belgrade': 'RS',
  'Europe/Zagreb': 'HR', 'Europe/Ljubljana': 'SI', 'Europe/Bratislava': 'SK', 'Europe/Luxembourg': 'LU', 'Europe/Malta': 'MT', 'Asia/Nicosia': 'CY',
  'Atlantic/Reykjavik': 'IS', 'Europe/Chisinau': 'MD', 'Europe/Sarajevo': 'BA', 'Europe/Skopje': 'MK', 'Europe/Tirane': 'AL',
  'Asia/Dubai': 'AE', 'Asia/Riyadh': 'SA', 'Asia/Qatar': 'QA', 'Asia/Kuwait': 'KW', 'Asia/Bahrain': 'BH', 'Asia/Muscat': 'OM',
  'Asia/Tehran': 'IR', 'Asia/Baghdad': 'IQ', 'Asia/Jerusalem': 'IL', 'Asia/Tel_Aviv': 'IL', 'Asia/Amman': 'JO', 'Asia/Beirut': 'LB',
  'Asia/Karachi': 'PK', 'Asia/Dhaka': 'BD', 'Asia/Kathmandu': 'NP', 'Asia/Katmandu': 'NP', 'Asia/Colombo': 'LK', 'Asia/Thimphu': 'BT',
  'Indian/Maldives': 'MV', 'Asia/Kabul': 'AF', 'Asia/Tashkent': 'UZ', 'Asia/Almaty': 'KZ', 'Asia/Baku': 'AZ', 'Asia/Tbilisi': 'GE', 'Asia/Yerevan': 'AM',
  'Asia/Singapore': 'SG', 'Asia/Kuala_Lumpur': 'MY', 'Asia/Jakarta': 'ID', 'Asia/Makassar': 'ID', 'Asia/Bangkok': 'TH', 'Asia/Ho_Chi_Minh': 'VN',
  'Asia/Saigon': 'VN', 'Asia/Manila': 'PH', 'Asia/Yangon': 'MM', 'Asia/Phnom_Penh': 'KH', 'Asia/Shanghai': 'CN', 'Asia/Hong_Kong': 'HK',
  'Asia/Taipei': 'TW', 'Asia/Seoul': 'KR', 'Asia/Tokyo': 'JP', 'Asia/Macau': 'MO', 'Asia/Ulaanbaatar': 'MN',
  'Australia/Sydney': 'AU', 'Australia/Melbourne': 'AU', 'Australia/Brisbane': 'AU', 'Australia/Perth': 'AU', 'Australia/Adelaide': 'AU',
  'Australia/Hobart': 'AU', 'Australia/Darwin': 'AU', 'Pacific/Auckland': 'NZ', 'Pacific/Fiji': 'FJ',
  'Africa/Johannesburg': 'ZA', 'Africa/Lagos': 'NG', 'Africa/Nairobi': 'KE', 'Africa/Cairo': 'EG', 'Africa/Casablanca': 'MA', 'Africa/Accra': 'GH',
  'Africa/Algiers': 'DZ', 'Africa/Tunis': 'TN', 'Africa/Addis_Ababa': 'ET', 'Africa/Dar_es_Salaam': 'TZ', 'Africa/Kampala': 'UG', 'Africa/Harare': 'ZW',
  'Indian/Mauritius': 'MU',
  'America/Sao_Paulo': 'BR', 'America/Argentina/Buenos_Aires': 'AR', 'America/Buenos_Aires': 'AR', 'America/Mexico_City': 'MX', 'America/Bogota': 'CO',
  'America/Lima': 'PE', 'America/Santiago': 'CL', 'America/Caracas': 'VE', 'America/Guayaquil': 'EC', 'America/Montevideo': 'UY',
  'America/Panama': 'PA', 'America/Costa_Rica': 'CR', 'America/Jamaica': 'JM', 'America/Santo_Domingo': 'DO',
};

export function countryFrom(timezone, language) {
  if (timezone && TZ_COUNTRY[timezone]) return TZ_COUNTRY[timezone];
  const region = String(language || '').split(/[-_]/)[1];
  return region && /^[A-Za-z]{2}$/.test(region) ? region.toUpperCase() : null;
}

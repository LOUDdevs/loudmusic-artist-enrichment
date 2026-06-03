'use strict';

const axios = require('axios');
const { config } = require('../config');
const { createRateLimitedQueue, withRetry } = require('../rateLimit');

const queue = createRateLimitedQueue('socialScraper', {
  concurrency: 1,
  intervalCap: Math.max(1, parseInt(process.env.SOCIAL_SCRAPER_INTERVAL_CAP, 10) || 2),
  interval: Math.max(500, parseInt(process.env.SOCIAL_SCRAPER_INTERVAL_MS, 10) || 2000),
});
const linkInBioQueue = createRateLimitedQueue('socialScraperLinkInBio', {
  concurrency: 1,
  intervalCap: Math.max(1, parseInt(process.env.LINK_IN_BIO_INTERVAL_CAP, 10) || 1),
  interval: Math.max(500, parseInt(process.env.LINK_IN_BIO_INTERVAL_MS, 10) || 1500),
});

const EMAIL_REGEX = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
const MAILTO_REGEX = /mailto:(?:[^?&\s]+@[^?&\s]+)/gi;
const PLACEHOLDER_DOMAINS = ['example.com', 'example.org', 'domain.com', 'email.com', 'test.com', 'yoursite.com'];
const PLACEHOLDER_LOCAL = ['noreply', 'no-reply', 'donotreply', 'no_reply', 'mailer-daemon'];

/** Hosts that use ScrapingDog with JS rendering (link-in-bio platforms). */
const SCRAPINGDOG_HOSTS = ['linktr.ee', 'linkin.bio', 'beacons.ai', 'bio.link', 'lnk.bio', 'carrd.co'];

/** Hosts we skip for link-in-bio email (big platforms, not artist sites). */
const SKIP_HOSTS = [
  'youtube.com', 'youtu.be', 'spotify.com', 'apple.com', 'music.apple.com',
  'instagram.com', 'facebook.com', 'twitter.com', 'x.com', 'tiktok.com', 'soundcloud.com',
];

function getHost(url) {
  if (!url || typeof url !== 'string') return '';
  try {
    const u = new URL(url.trim().startsWith('http') ? url : `https://${url}`);
    const host = (u.hostname || '').toLowerCase();
    return host.replace(/^www\./, '');
  } catch (_) {
    return '';
  }
}

function isLinkInBioHost(url) {
  const host = getHost(url);
  return host ? SCRAPINGDOG_HOSTS.includes(host) : false;
}

function isSkipHost(url) {
  const host = getHost(url);
  return host ? SKIP_HOSTS.includes(host) : false;
}

function normalizeLinkInBioUrl(url) {
  if (!url || typeof url !== 'string') return null;
  const s = url.trim();
  if (!s) return null;
  if (!/^https?:\/\//i.test(s)) return `https://${s}`;
  return s;
}

function isPlaceholderEmail(email) {
  if (!email || typeof email !== 'string') return true;
  const lower = email.toLowerCase();
  const local = lower.split('@')[0] || '';
  const domain = lower.split('@')[1] || '';
  if (PLACEHOLDER_LOCAL.some((p) => local === p || local.startsWith(p + '.'))) return true;
  if (PLACEHOLDER_DOMAINS.some((d) => domain === d || domain.endsWith('.' + d))) return true;
  if (domain.includes('example') || domain.includes('test.') || domain === 'test.com') return true;
  return false;
}

/** ASCII and Unicode/smart quotes to strip from start/end of scraped emails. */
const QUOTE_CHARS = /^["'\u201C\u201D\u2018\u2019\u00AB\u00BB\s]+|["'\u201C\u201D\u2018\u2019\u00AB\u00BB\s]+$/g;
/** Strip any leading/trailing character that isn't valid in an email (fallback for odd quotes/encoding). */
const NON_EMAIL_EDGE = /^[^a-z0-9._%+-@]+|[^a-z0-9._%+-@]+$/gi;

/**
 * Strip surrounding quotes (including smart/curly quotes) and trim so scraped emails don't get stored with junk.
 * Also strips any other non-email character from start/end (handles unknown Unicode quotes, backticks, etc.).
 * @param {string} s
 * @returns {string}
 */
function normalizeEmailString(s) {
  if (!s || typeof s !== 'string') return '';
  let out = s
    .trim()
    .replace(QUOTE_CHARS, '')
    .trim()
    .toLowerCase();
  out = out.replace(NON_EMAIL_EDGE, '');
  return out;
}

/**
 * Extract unique, non-placeholder emails from a string (HTML or text).
 * Looks for mailto: links first, then any email-like pattern.
 * @param {string} text
 * @returns {string[]}
 */
function collectEmailsFromText(text) {
  if (!text || typeof text !== 'string') return [];
  const seen = new Set();
  const out = [];
  const add = (e) => {
    const normalized = normalizeEmailString(e);
    if (!normalized || seen.has(normalized) || isPlaceholderEmail(normalized)) return;
    seen.add(normalized);
    out.push(normalized);
  };
  const mailtoMatches = text.match(MAILTO_REGEX) || [];
  for (const m of mailtoMatches) {
    const afterMailto = m.replace(/^mailto:/i, '').trim();
    const emailPart = afterMailto.split('?')[0].split('&')[0].trim();
    const cleaned = normalizeEmailString(emailPart);
    if (cleaned && /@/.test(cleaned)) add(cleaned);
  }
  const plainMatches = text.match(EMAIL_REGEX) || [];
  for (const m of plainMatches) add(m);
  return out;
}

const LINK_IN_BIO_DEBUG = process.env.LINK_IN_BIO_DEBUG === '1' || process.env.LINK_IN_BIO_DEBUG === 'true';

/**
 * Fetch HTML via ScrapingDog (JS rendering) and extract emails.
 * Used only for known link-in-bio platforms (linktr.ee, beacons.ai, etc.).
 * @param {string} url
 * @returns {Promise<string[]>}
 */
async function fetchEmailsWithScrapingDog(url) {
  const apiKey = config.scrapingDog?.apiKey?.trim();
  if (!apiKey) {
    if (LINK_IN_BIO_DEBUG) console.error('[link-in-bio] ScrapingDog API key not set; skipping');
    return [];
  }
  const baseUrl = (config.scrapingDog?.baseUrl || 'https://api.scrapingdog.com/scrape').replace(/\/$/, '');
  try {
    const res = await axios.get(baseUrl, {
      params: { api_key: apiKey, url, dynamic: 'true', wait: '5000' },
      timeout: 30000,
      responseType: 'text',
      validateStatus: (s) => s === 200,
    });
    const html = typeof res.data === 'string' ? res.data : String(res.data || '');
    return collectEmailsFromText(html);
  } catch (err) {
    if (LINK_IN_BIO_DEBUG) console.error('[link-in-bio] ScrapingDog error:', err.message);
    return [];
  }
}

/**
 * Fetch a link-in-bio or artist website URL and extract email addresses.
 * - Skip list (youtube, spotify, etc.): return [].
 * - ScrapingDog hosts (linktr.ee, beacons.ai, bio.link, lnk.bio, carrd.co, linkin.bio): fetch via ScrapingDog (JS rendering).
 * - Other unique domains (artist sites): fetch via plain axios.
 * @param {string} websiteUrl - URL from socialScraper result (website / link in bio)
 * @returns {Promise<string[]>} Unique, non-placeholder emails found (may be empty)
 */
async function fetchEmailsFromLinkInBio(websiteUrl) {
  const url = normalizeLinkInBioUrl(websiteUrl);
  if (!url) {
    if (LINK_IN_BIO_DEBUG) console.error('[link-in-bio] No valid URL after normalize:', String(websiteUrl));
    return [];
  }

  const fn = async () => {
    try {
      if (isSkipHost(url)) {
        if (LINK_IN_BIO_DEBUG) console.error('[link-in-bio] Skip host:', getHost(url));
        return [];
      }

      if (isLinkInBioHost(url)) {
        if (LINK_IN_BIO_DEBUG) console.error('[link-in-bio] Using ScrapingDog for:', url);
        return await fetchEmailsWithScrapingDog(url);
      }

      if (LINK_IN_BIO_DEBUG) console.error('[link-in-bio] Plain axios for:', url);
      const res = await axios.get(url, {
        timeout: 10000,
        maxRedirects: 3,
        responseType: 'text',
        validateStatus: () => true,
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36' },
      });
      const text = typeof res.data === 'string' ? res.data : String(res.data || '');
      return collectEmailsFromText(text);
    } catch (err) {
      if (LINK_IN_BIO_DEBUG) console.error('[link-in-bio] Error:', err.message);
      return [];
    }
  };

  return linkInBioQueue.add(() => fn());
}

/**
 * Build a deduplicated list of candidate URLs from Chartmetric (web_url + social_urls) that are not skip-hosts.
 * @param {{ webUrl?: string|null, socialUrls?: object }} opts
 * @returns {string[]}
 */
function getCandidateUrlsFromChartmetric(opts = {}) {
  const seen = new Set();
  const out = [];
  const add = (url) => {
    const normalized = normalizeLinkInBioUrl(url);
    if (!normalized || isSkipHost(normalized) || seen.has(normalized)) return;
    seen.add(normalized);
    out.push(normalized);
  };
  if (opts.webUrl) add(opts.webUrl);
  const socialUrls = opts.socialUrls && typeof opts.socialUrls === 'object' ? opts.socialUrls : {};
  for (const v of Object.values(socialUrls)) {
    if (v && typeof v === 'string') add(v);
  }
  return out;
}

/**
 * Try multiple candidate URLs (e.g. from Chartmetric web_url + social_urls) and return the first email found.
 * Used when Instagram/SocialScraper fails or returns no email.
 * @param {{ webUrl?: string|null, socialUrls?: object }} chartmetricUrls - webUrl and socialUrls from Chartmetric
 * @returns {Promise<string|null>}
 */
async function fetchEmailFromCandidateUrls(chartmetricUrls) {
  const urls = getCandidateUrlsFromChartmetric(chartmetricUrls);
  if (urls.length === 0) return null;
  for (const url of urls) {
    try {
      const emails = await fetchEmailsFromLinkInBio(url);
      if (emails.length > 0) return emails[0];
    } catch (_) {
      // continue to next URL
    }
  }
  return null;
}

/**
 * Extract Instagram username from URL or return as-is if already username.
 * @param {string} urlOrUsername
 * @returns {string|null}
 */
function extractInstagramUsername(urlOrUsername) {
  if (!urlOrUsername || typeof urlOrUsername !== 'string') return null;
  const s = urlOrUsername.trim();
  const m = s.match(/(?:instagram\.com\/|instagr\.am\/)([a-zA-Z0-9_.]+)/);
  if (m) return m[1];
  if (/^[a-zA-Z0-9_.]+$/.test(s)) return s;
  return null;
}

/**
 * Scrape Instagram profile for contact data (email, bio, website).
 * Returns parsed fields plus full API response in .raw so all data can be stored.
 * @param {string} instagramUsername - Username or profile URL
 * @returns {Promise<{ email?, bio?, website?, instagram_username?, instagram_url?, raw } | null>}
 */
async function scrapeProfile(instagramUsername) {
  const username = extractInstagramUsername(instagramUsername);
  if (!username) return null;
  const fn = async () => {
    const baseUrl = config.socialScraper.baseUrl;
    const url = `${baseUrl}/scrape-profile`;
    const res = await axios.get(url, {
      params: {
        api_key: config.socialScraper.apiKey,
        instagram_username: username,
      },
      timeout: 15000,
    });
    const payload = res.data;
    const data = Array.isArray(payload) ? payload[0] : (payload?.data?.[0] ?? payload?.data ?? payload?.obj ?? payload ?? {});
    if (!data || typeof data !== 'object') return null;
    const parsed = {
      email: data.email ?? data.contact_email ?? null,
      bio: data.bio ?? data.biography ?? null,
      website: data.website ?? data.external_url ?? null,
      instagram_username: username,
      instagram_url: data.profile_link ?? data.profile_url ?? `https://instagram.com/${username}`,
    };
    return {
      ...parsed,
      raw: data,
    };
  };
  return queue.add(() => withRetry(fn));
}

module.exports = { scrapeProfile, extractInstagramUsername, fetchEmailsFromLinkInBio, fetchEmailFromCandidateUrls };

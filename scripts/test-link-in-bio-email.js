#!/usr/bin/env node
'use strict';

/**
 * Diagnose link-in-bio email fetching for an artist or a direct URL.
 * Usage:
 *   node scripts/test-link-in-bio-email.js <SPOTIFY_ID>
 *   node scripts/test-link-in-bio-email.js <BEACONS_OR_LINK_URL>
 * Set LINK_IN_BIO_DEBUG=1 for verbose fetcher logs.
 */

require('dotenv').config({ path: require('path').resolve(__dirname, '../.env') });

const spotifyIdFromUrl = (input) => {
  if (!input || typeof input !== 'string') return null;
  const m = input.match(/open\.spotify\.com\/artist\/([a-zA-Z0-9]+)/);
  if (m) return m[1];
  if (/^[a-zA-Z0-9]{22}$/.test(input.trim())) return input.trim();
  return null;
};

const isDirectUrl = (arg) => {
  if (!arg || typeof arg !== 'string') return false;
  const s = arg.trim();
  return s.startsWith('http://') || s.startsWith('https://');
};

async function testDirectUrl(url) {
  console.log('Testing direct URL:', url);
  const socialScraper = require('../src/services/socialScraper');
  process.env.LINK_IN_BIO_DEBUG = '1';
  const emails = await socialScraper.fetchEmailsFromLinkInBio(url);
  console.log('Result emails:', emails);
  return emails;
}

async function testBySpotifyId(spotifyId) {
  console.log('Testing artist Spotify ID:', spotifyId);
  const chartmetric = require('../src/services/chartmetric');
  const socialScraper = require('../src/services/socialScraper');

  let cmResult = null;
  try {
    cmResult = await chartmetric.enrich({ spotify_id: spotifyId });
    console.log('Chartmetric:', cmResult ? 'ok' : 'null');
    if (cmResult?.social_urls) {
      console.log('  social_urls keys:', Object.keys(cmResult.social_urls));
      console.log('  instagram:', cmResult.social_urls.instagram || cmResult.social_urls.Instagram || '(none)');
    } else {
      console.log('  social_urls: (none)');
    }
  } catch (e) {
    console.error('Chartmetric error:', e.message);
    return;
  }

  const instagramUrl = cmResult?.social_urls?.instagram || cmResult?.social_urls?.Instagram;
  if (!instagramUrl) {
    console.log('No Instagram URL from Chartmetric – cannot get SocialScraper website (link in bio).');
    return;
  }

  let socialScraperResult = null;
  try {
    socialScraperResult = await socialScraper.scrapeProfile(instagramUrl);
    console.log('SocialScraper:', socialScraperResult ? 'ok' : 'null');
    if (socialScraperResult) {
      console.log('  website (link in bio):', socialScraperResult.website || '(none)');
      console.log('  email from Instagram:', socialScraperResult.email || '(none)');
    }
  } catch (e) {
    console.error('SocialScraper error:', e.message);
    return;
  }

  const website = socialScraperResult?.website;
  if (!website) {
    console.log('No website/link-in-bio from SocialScraper – cannot fetch beacons page.');
    return;
  }

  console.log('Fetching emails from link-in-bio URL:', website);
  process.env.LINK_IN_BIO_DEBUG = '1';
  const linkEmails = await socialScraper.fetchEmailsFromLinkInBio(website).catch((e) => {
    console.error('fetchEmailsFromLinkInBio error:', e.message);
    return [];
  });
  console.log('Link-in-bio emails found:', linkEmails.length, linkEmails);
}

async function main() {
  const arg = process.argv[2];
  if (!arg) {
    console.error('Usage: node scripts/test-link-in-bio-email.js <SPOTIFY_ID|SPOTIFY_URL|BEACONS_URL>');
    process.exit(1);
  }

  if (isDirectUrl(arg)) {
    await testDirectUrl(arg.trim());
    process.exit(0);
  }

  const spotifyId = spotifyIdFromUrl(arg) || arg.trim();
  if (!spotifyId) {
    console.error('Could not parse Spotify ID or URL from:', arg);
    process.exit(1);
  }

  await testBySpotifyId(spotifyId);
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

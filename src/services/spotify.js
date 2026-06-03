'use strict';

const axios = require('axios');
const { config } = require('../config');
const { createRateLimitedQueue, withRetry } = require('../rateLimit');

const queue = createRateLimitedQueue('spotify', { concurrency: 1, intervalCap: 2, interval: 1000 });

let cachedToken = null;
let tokenExpiresAt = 0;

async function getToken() {
  if (cachedToken && Date.now() < tokenExpiresAt - 60000) return cachedToken;
  const fn = async () => {
    const res = await axios.post(
      'https://accounts.spotify.com/api/token',
      new URLSearchParams({ grant_type: 'client_credentials' }),
      {
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Authorization: `Basic ${Buffer.from(`${config.spotify.clientId}:${config.spotify.clientSecret}`).toString('base64')}`,
        },
        timeout: 10000,
      }
    );
    const token = res.data?.access_token;
    const expiresIn = (res.data?.expires_in ?? 3600) * 1000;
    if (!token) throw new Error('Spotify: no access_token in response');
    cachedToken = token;
    tokenExpiresAt = Date.now() + expiresIn;
    return token;
  };
  return withRetry(fn);
}

/**
 * Get artist by Spotify ID.
 * @param {string} spotifyId
 * @returns {Promise<{ name?, genres?, images?, followers?, popularity?, external_urls?, raw } | null>}
 */
async function getArtist(spotifyId) {
  if (!spotifyId) return null;
  const token = await getToken();
  const fn = async () => {
    const res = await axios.get(`https://api.spotify.com/v1/artists/${spotifyId}`, {
      headers: { Authorization: `Bearer ${token}` },
      timeout: 10000,
    });
    const d = res.data;
    const imageUrl = d.images?.[0]?.url ?? (Array.isArray(d.images) && d.images[0]?.url) ?? null;
    return {
      name: d.name ?? null,
      genres: Array.isArray(d.genres) ? d.genres : [],
      image_url: imageUrl,
      followers: d.followers?.total ?? d.followers ?? null,
      popularity: d.popularity ?? null,
      external_urls: d.external_urls ?? {},
      raw: d,
    };
  };
  return queue.add(() => withRetry(fn));
}

/**
 * Get artist's latest album and latest single by release_date (one API call).
 * @param {string} spotifyId
 * @returns {Promise<{ latestAlbum: { name, release_date, id, url } | null, latestSingle: { name, release_date, id, url } | null }>}
 */
async function getArtistLatestAlbumAndSingle(spotifyId) {
  if (!spotifyId) return { latestAlbum: null, latestSingle: null };
  const token = await getToken();
  const fn = async () => {
    const res = await axios.get(
      `https://api.spotify.com/v1/artists/${spotifyId}/albums`,
      {
        params: { include_groups: 'album,single', limit: 50 },
        headers: { Authorization: `Bearer ${token}` },
        timeout: 10000,
      }
    );
    const items = res.data?.items ?? [];
    const albums = items.filter((a) => a.album_type === 'album').sort(sortByReleaseDate);
    const singles = items.filter((a) => a.album_type === 'single').sort(sortByReleaseDate);
    return {
      latestAlbum: pickRelease(albums[0]),
      latestSingle: pickRelease(singles[0]),
    };
  };
  return queue.add(() => withRetry(fn));
}

function sortByReleaseDate(a, b) {
  const da = a.release_date || '';
  const db = b.release_date || '';
  return db.localeCompare(da);
}

function pickRelease(item) {
  if (!item) return null;
  const url = item.external_urls?.spotify ?? null;
  return {
    name: item.name ?? null,
    release_date: item.release_date ?? null,
    id: item.id ?? null,
    url,
  };
}

module.exports = { getToken, getArtist, getArtistLatestAlbumAndSingle };

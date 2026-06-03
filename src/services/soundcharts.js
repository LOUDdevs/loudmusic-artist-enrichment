'use strict';

const axios = require('axios');
const { config } = require('../config');
const { createRateLimitedQueue, withRetry } = require('../rateLimit');

const queue = createRateLimitedQueue('soundcharts', { concurrency: 1, intervalCap: 2, interval: 1000 });

const baseUrl = 'https://customer.api.soundcharts.com';

function authHeaders() {
  return {
    'x-app-id': config.soundcharts.appId,
    'x-api-key': config.soundcharts.apiKey,
    'Content-Type': 'application/json',
  };
}

/**
 * Get artist by Spotify ID; then metadata, related artists, and shorts/reels.
 * @param {string} spotifyId
 * @returns {Promise<{ mood?, danceability?, energy?, tempo?, similar_artists?, shorts_reels?, raw } | null>}
 */
async function getArtistBySpotifyId(spotifyId) {
  if (!spotifyId) return null;
  const fn = async () => {
    const res = await axios.get(
      `${baseUrl}/api/v2/artist/by-platform/spotify/${spotifyId}`,
      { headers: authHeaders(), timeout: 15000 }
    );
    const data = res.data?.data ?? res.data?.object ?? res.data?.obj ?? res.data;
    if (!data) return null;
    const uuid = data.uuid ?? data.id;
    const raw = {
      byPlatform: data,
      by_platform_api_response: res.data,
    };
    let metadata = null;
    let related = [];
    let shortsReels = { instagram: null, youtube: null };

    if (uuid) {
      try {
        const [metaRes, relatedRes, shortsIgRes, shortsYtRes] = await Promise.all([
          axios.get(`${baseUrl}/api/v2.9/artist/${uuid}`, { headers: authHeaders(), timeout: 10000 }).catch(() => ({ data: null })),
          axios.get(`${baseUrl}/api/v2/artist/${uuid}/related`, { headers: authHeaders(), params: { limit: 50 }, timeout: 10000 }).catch(() => ({ data: null })),
          axios.get(`${baseUrl}/api/v2/artist/${uuid}/shorts/instagram/videos`, { headers: authHeaders(), params: { limit: 30 }, timeout: 10000 }).catch(() => ({ data: null })),
          axios.get(`${baseUrl}/api/v2/artist/${uuid}/shorts/youtube/videos`, { headers: authHeaders(), params: { limit: 30 }, timeout: 10000 }).catch(() => ({ data: null })),
        ]);
        metadata = metaRes.data?.data ?? metaRes.data?.object ?? metaRes.data?.obj ?? metaRes.data;
        const relatedData = relatedRes.data?.data ?? relatedRes.data?.items ?? relatedRes.data?.related ?? relatedRes.data;
        related = Array.isArray(relatedData) ? relatedData : (relatedData?.items ? relatedData.items : []);
        raw.metadata = metadata;
        raw.related = relatedData;
        raw.metadata_api_response = metaRes.data ?? null;
        raw.related_api_response = relatedRes.data ?? null;
        raw.shorts_instagram_api_response = shortsIgRes.data ?? null;
        raw.shorts_youtube_api_response = shortsYtRes.data ?? null;
        shortsReels = {
          instagram: shortsIgRes.data?.data ?? shortsIgRes.data?.items ?? shortsIgRes.data ?? null,
          youtube: shortsYtRes.data?.data ?? shortsYtRes.data?.items ?? shortsYtRes.data ?? null,
        };
        raw.shorts = shortsReels;
      } catch (_) {}
    }

    const mood = metadata?.mood ?? metadata?.mood_tags?.[0] ?? null;
    const danceability = metadata?.danceability ?? metadata?.audio_features?.danceability ?? null;
    const energy = metadata?.energy ?? metadata?.audio_features?.energy ?? null;
    const tempo = metadata?.tempo ?? metadata?.audio_features?.tempo ?? null;
    const similarArtists = Array.isArray(related) ? related : (metadata?.similar_artists ?? metadata?.related ?? []);

    return {
      mood,
      danceability,
      energy,
      tempo,
      similar_artists: Array.isArray(similarArtists) ? similarArtists : [],
      shorts_reels: shortsReels,
      raw,
    };
  };
  return queue.add(() => withRetry(fn));
}

module.exports = { getArtistBySpotifyId };

'use strict';

/**
 * Merge raw results from Chartmetric, Soundcharts, Spotify, SocialScraper into canonical artist + contact_data + full_data.
 * Priority: Spotify for name/image, Chartmetric for social_urls, SocialScraper for contact_data.
 * @param {object} params
 * @param {object} [params.chartmetric] - from chartmetric.enrich()
 * @param {object} [params.soundcharts] - from soundcharts.getArtistBySpotifyId()
 * @param {object} [params.spotify] - from spotify.getArtist()
 * @param {object} [params.socialScraper] - from socialScraper.scrapeProfile()
 * @param {object} [params.latestAlbum] - from spotify.getArtistLatestAlbumAndSingle (latestAlbum)
 * @param {object} [params.latestSingle] - from spotify.getArtistLatestAlbumAndSingle (latestSingle)
 * @param {string} [params.spotify_id]
 * @param {string} [params.chartmetric_id]
 */
function normalize(params) {
  const { chartmetric: cm, soundcharts: sc, spotify: sp, socialScraper: ss, latestAlbum: la, latestSingle: ls } = params;
  const spotifyId = params.spotify_id ?? sp?.raw?.id ?? cm?.spotify_id ?? null;
  const chartmetricId = params.chartmetric_id ?? cm?.chartmetric_id ?? null;

  const name = sp?.name ?? cm?.name ?? null;
  const imageUrl = sp?.image_url ?? cm?.image_url ?? null;
  const genres = Array.isArray(sp?.genres) && sp.genres.length
    ? sp.genres
    : (Array.isArray(cm?.genres) && cm.genres.length ? cm.genres : []);
  const popularity = sp?.popularity ?? null;
  const followers = sp?.followers ?? null;
  const socialUrls = Object.assign(
    {},
    cm?.social_urls,
    sp?.external_urls ? { spotify: sp.external_urls.spotify } : {}
  );
  const careerStage = cm?.career_stage ?? null;
  const country = cm?.country ?? null;
  const homeCity =
    cm?.raw?.metadata?.hometown_city
    ?? cm?.raw?.metadata?.current_city
    ?? (sc?.raw?.metadata?.cityName && String(sc.raw.metadata.cityName).trim()
      ? String(sc.raw.metadata.cityName).trim()
      : null);
  const bio = ss?.bio ?? cm?.bio ?? null;
  const webUrl = ss?.website ?? cm?.web_url ?? null;

  const contactData = {};
  if (ss) {
    if (ss.email) contactData.email = ss.email;
    if (ss.instagram_username) contactData.instagram_username = ss.instagram_username;
    if (ss.instagram_url) contactData.instagram_url = ss.instagram_url;
    if (ss.bio) contactData.bio = ss.bio;
    if (ss.website) contactData.website = ss.website;
  }

  const fullData = {
    chartmetric: cm?.raw ?? null,
    soundcharts: sc?.raw ?? null,
    spotify: sp?.raw ?? null,
    socialScraper: ss?.raw ?? ss ?? null,
  };
  if (sc && (sc.mood != null || sc.danceability != null || sc.similar_artists?.length)) {
    fullData.soundcharts_parsed = {
      mood: sc.mood,
      danceability: sc.danceability,
      energy: sc.energy,
      tempo: sc.tempo,
      similar_artists: sc.similar_artists,
      shorts_reels: sc.shorts_reels,
    };
  }

  return {
    spotify_id: spotifyId || undefined,
    chartmetric_id: chartmetricId || undefined,
    name: name || undefined,
    image_url: imageUrl || undefined,
    genres: genres.length ? genres : [],
    popularity: popularity ?? undefined,
    followers: followers ?? undefined,
    social_urls: Object.keys(socialUrls).length ? socialUrls : {},
    career_stage: careerStage || undefined,
    country: country || undefined,
    home_city: homeCity || undefined,
    bio: bio || undefined,
    web_url: webUrl || undefined,
    full_data: fullData,
    contact_data: Object.keys(contactData).length ? contactData : {},
    last_album_name: la?.name ?? undefined,
    last_album_release_date: la?.release_date ?? undefined,
    last_album_spotify_id: la?.id ?? undefined,
    last_album_url: la?.url ?? undefined,
    last_single_name: ls?.name ?? undefined,
    last_single_release_date: ls?.release_date ?? undefined,
    last_single_spotify_id: ls?.id ?? undefined,
    last_single_url: ls?.url ?? undefined,
  };
}

module.exports = { normalize };

const TMDB_BASE_URL = "https://api.themoviedb.org/3";

const ALLOWED_ORIGINS = new Set([
  "https://patipatniourpanga.blogspot.com",
  "https://www.patipatniourpanga.blogspot.com",
  "https://ciny.online",
  "https://www.ciny.online",
]);

const memoryCache = new Map();

function sendJson(res, status, body) {
  res.status(status).setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("X-Robots-Tag", "noindex, nofollow");
  res.end(JSON.stringify(body));
}

function getCached(key, ttlMs) {
  const item = memoryCache.get(key);
  if (!item) return null;
  if (Date.now() - item.savedAt > ttlMs) {
    memoryCache.delete(key);
    return null;
  }
  return item.value;
}

function saveCached(key, value) {
  memoryCache.set(key, { value, savedAt: Date.now() });
  // Keep the per-instance cache bounded.
  if (memoryCache.size > 250) {
    const oldestKey = memoryCache.keys().next().value;
    memoryCache.delete(oldestKey);
  }
}

async function tmdb(endpoint, params = {}) {
  const apiKey = process.env.TMDB_API_KEY;
  if (!apiKey) {
    const error = new Error("TMDB_API_KEY is not configured in Vercel Environment Variables.");
    error.statusCode = 500;
    throw error;
  }
  const url = new URL(`${TMDB_BASE_URL}${endpoint}`);
  url.searchParams.set("api_key", apiKey);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== "") {
      url.searchParams.set(key, String(value));
    }
  }

  const response = await fetch(url, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(10000),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const error = new Error(data?.status_message || `TMDB returned HTTP ${response.status}`);
    error.statusCode = response.status;
    throw error;
  }
  return data;
}

export default async function handler(req, res) {
  const origin = req.headers.origin || "";
  if (ALLOWED_ORIGINS.has(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  }
  if (req.method === "OPTIONS") {
    res.status(204).end();
    return;
  }
  if (req.method !== "GET") {
    sendJson(res, 405, { status: "error", message: "Method not allowed. Use GET." });
    return;
  }

  const { action = "", id = "", page = "1", query = "", type = "movie",
    sort = "popularity.desc", genre = "", year = "", s = "1" } = req.query;

  try {
    let data;
    let cacheKey;
    let ttl = 0;
    switch (action) {
      case "discover": {
        const mediaType = type === "tv" ? "tv" : "movie";
        cacheKey = `discover:${mediaType}:${page}:${sort}:${genre}:${year}`;
        ttl = 60 * 60 * 1000;
        data = getCached(cacheKey, ttl);
        if (!data) {
          const params = { page, language: "en-US", sort_by: sort, include_adult: false, with_genres: genre };
          if (year) params[mediaType === "tv" ? "first_air_date_year" : "primary_release_year"] = year;
          data = await tmdb(`/discover/${mediaType}`, params);
          saveCached(cacheKey, data);
        }
        break;
      }
      case "search": {
        if (!String(query).trim()) {
          sendJson(res, 400, { status: "error", message: "query is required." });
          return;
        }
        data = await tmdb("/search/multi", { query, include_adult: false });
        if (Array.isArray(data.results)) {
          data.results = data.results.filter(item =>
            item.media_type === "movie" || item.media_type === "tv"
          );
        }
        break;
      }
      case "details": {
        if (!/^\d+$/.test(String(id))) {
          sendJson(res, 400, { status: "error", message: "A valid TMDB id is required." });
          return;
        }
        const mediaType = type === "tv" ? "tv" : "movie";
        cacheKey = `details:${mediaType}:${id}`;
        ttl = 24 * 60 * 60 * 1000;
        data = getCached(cacheKey, ttl);
        if (!data) {
          data = await tmdb(`/${mediaType}/${id}`, {
            append_to_response: "videos,credits,similar,recommendations",
          });
          saveCached(cacheKey, data);
        }
        break;
      }
      case "season_details": {
        if (!/^\d+$/.test(String(id)) || !/^\d+$/.test(String(s))) {
          sendJson(res, 400, { status: "error", message: "Valid TV id and season number are required." });
          return;
        }
        cacheKey = `season:${id}:${s}`;
        ttl = 24 * 60 * 60 * 1000;
        data = getCached(cacheKey, ttl);
        if (!data) {
          data = await tmdb(`/tv/${id}/season/${s}`);
          saveCached(cacheKey, data);
        }
        break;
      }
      case "stream_sources": {
        // Returns authorized third-party embed URLs. This API does not host video.
        const requestedType = String(type || "movie").toLowerCase();
        const contentId = String(id ?? "").trim();
        const seasonNumber = String(req.query.season || s || "1").trim();
        const episodeNumber = String(req.query.episode || "1").trim();
        const servers = [];

        // AniList uses its own numeric ID and an absolute episode number.
        if (requestedType === "anilist") {
          if (!/^\d+$/.test(contentId) || !/^\d+$/.test(episodeNumber) || Number(episodeNumber) < 1) {
            sendJson(res, 400, {
              status: "error",
              message: "A valid numeric AniList ID and episode number are required."
            });
            return;
          }
          const aniListUrl = `https://embed.vidrift.net/embed/anilist/${encodeURIComponent(contentId)}/${episodeNumber}`;
          servers.push({
            label: "Vidrift Anime",
            icon: "play-circle",
            data: Buffer.from(aniListUrl, "utf8").toString("base64")
          });
          sendJson(res, 200, {
            status: "success",
            type: "anilist",
            id: contentId,
            episode: Number(episodeNumber),
            servers
          });
          return;
        }

        const mediaType = requestedType === "tv" ? "tv" : "movie";
        // Accept numeric TMDB IDs and IMDb IDs (tt-prefixed) for VidAPI.
        if (!/^\d+$/.test(contentId) && !/^tt\d+$/.test(contentId)) {
          sendJson(res, 400, {
            status: "error",
            message: "A valid numeric TMDB ID or tt-prefixed IMDb ID is required."
          });
          return;
        }

        if (mediaType === "tv") {
          if (!/^\d+$/.test(seasonNumber) || !/^\d+$/.test(episodeNumber) ||
              Number(seasonNumber) < 1 || Number(episodeNumber) < 1) {
            sendJson(res, 400, {
              status: "error",
              message: "Valid season and episode numbers are required for TV."
            });
            return;
          }
          const vidApiUrl = `https://vaplayer.ru/embed/tv/${encodeURIComponent(contentId)}/${seasonNumber}/${episodeNumber}`;
          const vidriftUrl = `https://embed.vidrift.net/embed/tv/${encodeURIComponent(contentId)}/${seasonNumber}/${episodeNumber}`;
          servers.push(
            { label: "VidAPI", icon: "play-circle", data: Buffer.from(vidApiUrl, "utf8").toString("base64") },
            { label: "Vidrift", icon: "play-circle", data: Buffer.from(vidriftUrl, "utf8").toString("base64") }
          );
        } else {
          const vidApiUrl = `https://vaplayer.ru/embed/movie/${encodeURIComponent(contentId)}`;
          const vidriftUrl = `https://embed.vidrift.net/embed/movie/${encodeURIComponent(contentId)}`;
          servers.push(
            { label: "VidAPI", icon: "play-circle", data: Buffer.from(vidApiUrl, "utf8").toString("base64") },
            { label: "Vidrift", icon: "play-circle", data: Buffer.from(vidriftUrl, "utf8").toString("base64") }
          );
        }

        sendJson(res, 200, {
          status: "success",
          type: mediaType,
          id: contentId,
          season: mediaType === "tv" ? Number(seasonNumber) : null,
          episode: mediaType === "tv" ? Number(episodeNumber) : null,
          servers
        });
        return;
      }
      default:
        sendJson(res, 400, {
          status: "error",
          message: "Unknown action. Supported: discover, search, details, season_details, stream_sources."
        });
        return;
    }

    sendJson(res, 200, data);
  } catch (error) {
    sendJson(res, error.statusCode || 502, {
      status: "error",
      message: error.message || "API request failed."
    });
  }
}

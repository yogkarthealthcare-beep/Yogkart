const express = require('express');
const rateLimit = require('express-rate-limit');
const { success, badRequest, error } = require('../utils/response');

const router = express.Router();

const geocodeLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Too many location requests. Please slow down.' }
});

// Simple bounded LRU-style in-memory cache
const reverseCache = new Map();
const searchCache = new Map();
const MAX_CACHE = 300;
const CACHE_TTL_MS = 10 * 60 * 1000;

function getCached(cache, key) {
  const entry = cache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.ts > CACHE_TTL_MS) {
    cache.delete(key);
    return null;
  }
  return entry.value;
}

function setCached(cache, key, value) {
  if (cache.size >= MAX_CACHE) {
    const oldestKey = cache.keys().next().value;
    cache.delete(oldestKey);
  }
  cache.set(key, { value, ts: Date.now() });
}

const NOMINATIM_HEADERS = {
  'Accept': 'application/json',
  'User-Agent': 'YogKartCheckoutMapPicker/1.0 (https://yogkart.com)'
};

function parseNominatimAddress(data, lat, lon) {
  const addr = data?.address || {};
  const roadParts = [
    addr.house_number || addr.building,
    addr.road || addr.pedestrian || addr.residential || addr.street || addr.hamlet
  ].filter(Boolean);

  const localityParts = [
    addr.neighbourhood || addr.suburb || addr.quarter || addr.subdistrict,
    addr.city_district || addr.commercial
  ].filter(Boolean);

  const uniqueLocality = [...new Set(localityParts)];

  return {
    latitude: Number(lat),
    longitude: Number(lon),
    line1: roadParts.join(', '),
    line2: uniqueLocality.join(', '),
    city: addr.city || addr.town || addr.village || addr.municipality || addr.state_district || addr.county || '',
    state: addr.state || '',
    pincode: (addr.postcode || '').replace(/\D/g, '').slice(0, 6),
    displayName: data?.display_name || ''
  };
}

// GET /api/geocode/reverse?lat=...&lon=...
router.get('/reverse', geocodeLimiter, async (req, res) => {
  try {
    const lat = Number(req.query.lat);
    const lon = Number(req.query.lon);

    if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
      return badRequest(res, 'Valid lat and lon query parameters are required');
    }

    const cacheKey = `${lat.toFixed(5)},${lon.toFixed(5)}`;
    const cached = getCached(reverseCache, cacheKey);
    if (cached) {
      return success(res, cached, 'Reverse geocoded (cached)');
    }

    const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lon}&zoom=18&addressdetails=1&accept-language=en`;
    const response = await fetch(url, { headers: NOMINATIM_HEADERS });
    if (!response.ok) {
      return error(res, `Geocoding service returned HTTP ${response.status}`, 502);
    }

    const data = await response.json();
    const parsed = parseNominatimAddress(data, lat, lon);

    // Optional Indian Postal PIN enrichment
    if (parsed.pincode && parsed.pincode.length === 6) {
      try {
        const pRes = await fetch(`https://api.postalpincode.in/pincode/${parsed.pincode}`);
        if (pRes.ok) {
          const pData = await pRes.json();
          if (Array.isArray(pData) && pData[0]?.Status === 'Success' && pData[0].PostOffice?.length > 0) {
            const po = pData[0].PostOffice[0];
            if (!parsed.city && po.District) parsed.city = po.District;
            if (po.State) parsed.state = po.State;
          }
        }
      } catch {
        // Ignore postal API enrichment failure
      }
    }

    setCached(reverseCache, cacheKey, parsed);
    return success(res, parsed, 'Location resolved');
  } catch (err) {
    console.error('geocode reverse error:', err.message);
    return error(res, 'Failed to resolve coordinates to address', 500);
  }
});

// GET /api/geocode/search?q=...
router.get('/search', geocodeLimiter, async (req, res) => {
  try {
    const q = String(req.query.q || '').trim();
    if (q.length < 2) {
      return success(res, [], 'Query too short');
    }

    const cacheKey = q.toLowerCase();
    const cached = getCached(searchCache, cacheKey);
    if (cached) {
      return success(res, cached, 'Search results (cached)');
    }

    const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&q=${encodeURIComponent(q)}&addressdetails=1&limit=6&countrycodes=in&accept-language=en`;
    const response = await fetch(url, { headers: NOMINATIM_HEADERS });
    let mapped = [];

    if (response.ok) {
      const items = await response.json();
      mapped = (Array.isArray(items) ? items : []).map(item => ({
        ...parseNominatimAddress(item, item.lat, item.lon),
        displayName: item.display_name || ''
      }));
    }

    // Fallback to Photon (Komoot OSM) when Nominatim returns no matches for Indian colonies
    if (mapped.length === 0) {
      try {
        const photonUrl = `https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&limit=6&lang=en`;
        const pRes = await fetch(photonUrl, { headers: { Accept: 'application/json' } });
        if (pRes.ok) {
          const pData = await pRes.json();
          const features = Array.isArray(pData?.features) ? pData.features : [];
          mapped = features
            .filter(f => Array.isArray(f?.geometry?.coordinates))
            .map(f => {
              const [lon, lat] = f.geometry.coordinates;
              const p = f.properties || {};
              const line1 = [p.name, p.street].filter(Boolean).join(', ');
              const line2 = [p.district, p.locality].filter(Boolean).join(', ');
              const displayName = [p.name, p.street, p.district || p.locality, p.city, p.state, p.postcode]
                .filter(Boolean)
                .join(', ');
              return {
                latitude: Number(lat),
                longitude: Number(lon),
                line1,
                line2,
                city: p.city || p.county || '',
                state: p.state || '',
                pincode: String(p.postcode || '').replace(/\D/g, '').slice(0, 6),
                displayName
              };
            });
        }
      } catch {
        // Ignore Photon fallback errors
      }
    }

    if (mapped.length > 0) {
      setCached(searchCache, cacheKey, mapped);
    }
    return success(res, mapped, 'Search results fetched');
  } catch (err) {
    console.error('geocode search error:', err.message);
    return error(res, 'Failed to search location', 500);
  }
});

module.exports = router;

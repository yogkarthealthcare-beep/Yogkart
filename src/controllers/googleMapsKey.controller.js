const { query, getClient } = require('../config/database');
const { ensureDatabaseSchema } = require('../services/schema.service');
const { success, created, badRequest, notFound, error } = require('../utils/response');

const CACHE_TTL_MS = 30 * 1000;
let activeConfigCache = { value: null, ts: 0 };

function maskApiKey(apiKey) {
  const key = String(apiKey || '').trim();
  if (!key) return '';
  if (key.length <= 10) return `${key.slice(0, 2)}••••${key.slice(-2)}`;
  return `${key.slice(0, 6)}••••••${key.slice(-4)}`;
}

function invalidateGoogleMapsConfigCache() {
  activeConfigCache = { value: null, ts: 0 };
}

function formatAdminKeyRow(row) {
  return {
    id: row.id,
    label: row.label,
    maskedKey: maskApiKey(row.api_key),
    mapId: row.map_id || '',
    isActive: Boolean(row.is_active),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/**
 * Resolve the currently active Google Maps config from DB first, then env vars.
 * Never exposes inactive keys.
 */
async function getActiveGoogleMapsConfig() {
  const now = Date.now();
  if (activeConfigCache.value && now - activeConfigCache.ts < CACHE_TTL_MS) {
    return activeConfigCache.value;
  }

  let dbConfig = null;
  try {
    await ensureDatabaseSchema();
    const res = await query(
      `SELECT id, label, api_key, map_id
       FROM google_maps_api_keys
       WHERE is_active = TRUE
       LIMIT 1`
    );
    if (res.rows.length > 0 && String(res.rows[0].api_key || '').trim()) {
      const row = res.rows[0];
      dbConfig = {
        apiKey: String(row.api_key).trim(),
        serverKey: String(row.api_key).trim(),
        mapId: String(row.map_id || '').trim(),
        provider: 'google',
        source: 'database',
      };
    }
  } catch (err) {
    console.warn('Failed reading active Google Maps key from DB:', err.message);
  }

  if (dbConfig) {
    activeConfigCache = { value: dbConfig, ts: now };
    return dbConfig;
  }

  const envBrowserKey = String(
    process.env.GOOGLE_MAPS_BROWSER_KEY || process.env.GOOGLE_MAPS_API_KEY || ''
  ).trim();
  const envServerKey = String(
    process.env.GOOGLE_MAPS_API_KEY || process.env.GOOGLE_MAPS_BROWSER_KEY || ''
  ).trim();
  const envMapId = String(process.env.GOOGLE_MAPS_MAP_ID || '').trim();

  const fallbackConfig = {
    apiKey: envBrowserKey,
    serverKey: envServerKey,
    mapId: envMapId,
    provider: envBrowserKey ? 'google' : 'osm',
    source: envBrowserKey ? 'env' : 'none',
  };

  activeConfigCache = { value: fallbackConfig, ts: now };
  return fallbackConfig;
}

// Public runtime config endpoint: GET /api/config/google-maps
exports.getPublicConfig = async (req, res) => {
  try {
    res.set('Cache-Control', 'no-store');
    const cfg = await getActiveGoogleMapsConfig();
    return success(
      res,
      {
        apiKey: cfg.apiKey,
        mapId: cfg.mapId,
        provider: cfg.provider,
      },
      'Google Maps runtime config loaded'
    );
  } catch (err) {
    console.error('getPublicConfig error:', err);
    return error(res, 'Failed to load Google Maps configuration', 500);
  }
};

// Admin: GET /api/admin/google-maps-keys
exports.listKeys = async (req, res) => {
  try {
    await ensureDatabaseSchema();
    const resDb = await query(
      `SELECT id, label, api_key, map_id, is_active, created_at, updated_at
       FROM google_maps_api_keys
       ORDER BY is_active DESC, updated_at DESC, id DESC`
    );

    const envFallbackConfigured = Boolean(
      String(process.env.GOOGLE_MAPS_BROWSER_KEY || process.env.GOOGLE_MAPS_API_KEY || '').trim()
    );

    return success(
      res,
      {
        keys: resDb.rows.map(formatAdminKeyRow),
        envFallbackConfigured,
      },
      'Google Maps API keys fetched'
    );
  } catch (err) {
    console.error('listKeys error:', err);
    return error(res, 'Failed to fetch Google Maps API keys', 500);
  }
};

// Admin: POST /api/admin/google-maps-keys
exports.addKey = async (req, res) => {
  const client = await getClient();
  try {
    await ensureDatabaseSchema();

    const label = String(req.body?.label || '').trim();
    const apiKey = String(req.body?.api_key ?? req.body?.apiKey ?? '').trim();
    const mapId = String(req.body?.map_id ?? req.body?.mapId ?? '').trim() || null;
    const requestedActive = req.body?.is_active ?? req.body?.isActive;

    if (!label || label.length > 120) {
      return badRequest(res, 'Please enter a valid label (1-120 characters).');
    }
    if (!apiKey || apiKey.length < 15) {
      return badRequest(res, 'Please enter a valid Google Maps API key.');
    }
    if (mapId && mapId.length > 120) {
      return badRequest(res, 'Map ID must be 120 characters or fewer.');
    }

    await client.query('BEGIN');

    const countRes = await client.query(`SELECT COUNT(*)::int AS cnt FROM google_maps_api_keys`);
    const existingCount = countRes.rows[0]?.cnt || 0;
    const shouldActivate =
      typeof requestedActive === 'boolean' ? requestedActive : existingCount === 0;

    if (shouldActivate) {
      await client.query(
        `UPDATE google_maps_api_keys
         SET is_active = FALSE, updated_at = NOW()
         WHERE is_active = TRUE`
      );
    }

    const insertRes = await client.query(
      `INSERT INTO google_maps_api_keys (label, api_key, map_id, is_active)
       VALUES ($1, $2, $3, $4)
       RETURNING id, label, api_key, map_id, is_active, created_at, updated_at`,
      [label, apiKey, mapId, shouldActivate]
    );

    await client.query('COMMIT');
    invalidateGoogleMapsConfigCache();

    return created(
      res,
      formatAdminKeyRow(insertRes.rows[0]),
      shouldActivate
        ? 'Google Maps API key added and activated'
        : 'Google Maps API key added'
    );
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('addKey error:', err);
    return error(res, 'Failed to add Google Maps API key', 500);
  } finally {
    client.release();
  }
};

// Admin: PUT /api/admin/google-maps-keys/:id
exports.updateKey = async (req, res) => {
  const client = await getClient();
  try {
    await ensureDatabaseSchema();
    const keyId = Number(req.params.id);
    if (!Number.isInteger(keyId) || keyId <= 0) {
      return badRequest(res, 'Invalid key ID');
    }

    const label = req.body?.label !== undefined ? String(req.body.label).trim() : undefined;
    const apiKeyRaw = req.body?.api_key ?? req.body?.apiKey;
    const apiKey = apiKeyRaw !== undefined ? String(apiKeyRaw).trim() : undefined;
    const mapIdRaw = req.body?.map_id ?? req.body?.mapId;
    const mapId = mapIdRaw !== undefined ? (String(mapIdRaw).trim() || null) : undefined;
    const requestedActive = req.body?.is_active ?? req.body?.isActive;

    if (label !== undefined && (!label || label.length > 120)) {
      return badRequest(res, 'Label must be 1-120 characters.');
    }
    if (apiKey !== undefined && apiKey.length > 0 && apiKey.length < 15) {
      return badRequest(res, 'Provided Google Maps API key looks too short.');
    }

    await client.query('BEGIN');

    const existingRes = await client.query(
      `SELECT id, label, api_key, map_id, is_active
       FROM google_maps_api_keys
       WHERE id = $1`,
      [keyId]
    );
    if (existingRes.rows.length === 0) {
      await client.query('ROLLBACK');
      return notFound(res, 'Google Maps API key not found');
    }

    const existing = existingRes.rows[0];
    const nextActive =
      typeof requestedActive === 'boolean' ? requestedActive : existing.is_active;

    if (nextActive && !existing.is_active) {
      await client.query(
        `UPDATE google_maps_api_keys
         SET is_active = FALSE, updated_at = NOW()
         WHERE is_active = TRUE AND id <> $1`,
        [keyId]
      );
    }

    const updatedRes = await client.query(
      `UPDATE google_maps_api_keys
       SET label = $1,
           api_key = $2,
           map_id = $3,
           is_active = $4,
           updated_at = NOW()
       WHERE id = $5
       RETURNING id, label, api_key, map_id, is_active, created_at, updated_at`,
      [
        label !== undefined ? label : existing.label,
        apiKey ? apiKey : existing.api_key,
        mapId !== undefined ? mapId : existing.map_id,
        nextActive,
        keyId,
      ]
    );

    await client.query('COMMIT');
    invalidateGoogleMapsConfigCache();

    return success(res, formatAdminKeyRow(updatedRes.rows[0]), 'Google Maps API key updated');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('updateKey error:', err);
    return error(res, 'Failed to update Google Maps API key', 500);
  } finally {
    client.release();
  }
};

// Admin: PATCH /api/admin/google-maps-keys/:id/activate
exports.activateKey = async (req, res) => {
  const client = await getClient();
  try {
    await ensureDatabaseSchema();
    const keyId = Number(req.params.id);
    if (!Number.isInteger(keyId) || keyId <= 0) {
      return badRequest(res, 'Invalid key ID');
    }

    await client.query('BEGIN');

    const exists = await client.query(`SELECT id FROM google_maps_api_keys WHERE id = $1`, [keyId]);
    if (exists.rows.length === 0) {
      await client.query('ROLLBACK');
      return notFound(res, 'Google Maps API key not found');
    }

    await client.query(
      `UPDATE google_maps_api_keys
       SET is_active = FALSE, updated_at = NOW()
       WHERE is_active = TRUE`
    );

    const activatedRes = await client.query(
      `UPDATE google_maps_api_keys
       SET is_active = TRUE, updated_at = NOW()
       WHERE id = $1
       RETURNING id, label, api_key, map_id, is_active, created_at, updated_at`,
      [keyId]
    );

    await client.query('COMMIT');
    invalidateGoogleMapsConfigCache();

    return success(
      res,
      formatAdminKeyRow(activatedRes.rows[0]),
      'Active Google Maps API key switched successfully'
    );
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('activateKey error:', err);
    return error(res, 'Failed to activate Google Maps API key', 500);
  } finally {
    client.release();
  }
};

// Admin: DELETE /api/admin/google-maps-keys/:id
exports.deleteKey = async (req, res) => {
  try {
    await ensureDatabaseSchema();
    const keyId = Number(req.params.id);
    if (!Number.isInteger(keyId) || keyId <= 0) {
      return badRequest(res, 'Invalid key ID');
    }

    const delRes = await query(
      `DELETE FROM google_maps_api_keys WHERE id = $1 RETURNING id, label, is_active`,
      [keyId]
    );

    if (delRes.rows.length === 0) {
      return notFound(res, 'Google Maps API key not found');
    }

    invalidateGoogleMapsConfigCache();
    return success(res, { id: keyId }, 'Google Maps API key deleted');
  } catch (err) {
    console.error('deleteKey error:', err);
    return error(res, 'Failed to delete Google Maps API key', 500);
  }
};

exports.getActiveGoogleMapsConfig = getActiveGoogleMapsConfig;
exports.invalidateGoogleMapsConfigCache = invalidateGoogleMapsConfigCache;

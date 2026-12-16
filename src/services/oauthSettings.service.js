const { query } = require('../config/database');
const { ensureDatabaseSchema } = require('./schema.service');
const {
  encryptCredential,
  decryptCredential,
  maskCredentialValue,
} = require('../utils/encryption');

const SUPPORTED_PROVIDERS = new Set(['google', 'facebook']);
const CACHE_TTL_MS = 60 * 1000;
let configCache = { value: null, ts: 0 };

function normalizeProvider(provider) {
  const clean = String(provider || '').trim().toLowerCase();
  if (!SUPPORTED_PROVIDERS.has(clean)) {
    const err = new Error(`Unsupported OAuth provider: ${provider}. Expected 'google' or 'facebook'.`);
    err.status = 400;
    throw err;
  }
  return clean;
}

function getAllowedOrigins() {
  const origins = new Set([
    'https://yogkart.com',
    'https://www.yogkart.com',
    'https://api.yogkart.com',
    'https://yogkart-eedb8.web.app',
    'https://yogkart-eedb8.firebaseapp.com',
  ]);

  if (process.env.NODE_ENV !== 'production') {
    origins.add('http://localhost:4200');
    origins.add('http://127.0.0.1:4200');
    origins.add('http://localhost:5000');
    origins.add('http://127.0.0.1:5000');
  }

  const envCandidates = [
    process.env.FRONTEND_URL,
    process.env.APP_URL,
    process.env.PUBLIC_URL,
    process.env.BASE_URL,
    ...(String(process.env.ALLOWED_OAUTH_ORIGINS || '').split(',')),
  ];

  for (const raw of envCandidates) {
    const val = String(raw || '').trim();
    if (!val) continue;
    try {
      const parsed = new URL(val);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        origins.add(parsed.origin);
      }
    } catch {
      // Ignore malformed env origin
    }
  }

  return origins;
}

function validateOAuthUrl(rawUrl, fieldLabel) {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return '';

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    const err = new Error(`${fieldLabel} must be a valid full http(s) URL.`);
    err.status = 400;
    throw err;
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    const err = new Error(`${fieldLabel} must use http or https protocol.`);
    err.status = 400;
    throw err;
  }

  if (parsed.username || parsed.password) {
    const err = new Error(`${fieldLabel} must not contain embedded credentials.`);
    err.status = 400;
    throw err;
  }

  const allowedOrigins = getAllowedOrigins();
  if (!allowedOrigins.has(parsed.origin)) {
    const err = new Error(
      `${fieldLabel} origin (${parsed.origin}) is not permitted. Use an authorized YogKart domain.`
    );
    err.status = 400;
    throw err;
  }

  return parsed.toString();
}

function safeDecrypt(encryptedValue, label) {
  if (!encryptedValue) return '';
  try {
    return decryptCredential(encryptedValue) || '';
  } catch (err) {
    console.warn(`⚠️ Failed to decrypt ${label}:`, err.message);
    return '';
  }
}

function getEnvDefaults(provider) {
  if (provider === 'google') {
    return {
      clientId: String(process.env.GOOGLE_CLIENT_ID || process.env.GOOGLE_CLIENT_ID1 || '').trim(),
      clientSecret: String(process.env.GOOGLE_CLIENT_SECRET || '').trim(),
    };
  }
  return {
    clientId: String(process.env.FACEBOOK_APP_ID || '').trim(),
    clientSecret: String(process.env.FACEBOOK_APP_SECRET || '').trim(),
  };
}

function invalidateOAuthCache() {
  configCache = { value: null, ts: 0 };
}

async function loadAllInternalConfigs(forceRefresh = false) {
  const now = Date.now();
  if (!forceRefresh && configCache.value && now - configCache.ts < CACHE_TTL_MS) {
    return configCache.value;
  }

  await ensureDatabaseSchema();
  const res = await query(
    `SELECT provider, is_enabled, client_id_encrypted, client_secret_encrypted,
            callback_url, fallback_url, updated_at
     FROM oauth_provider_settings`
  );

  const byProvider = new Map(res.rows.map((r) => [r.provider, r]));

  const buildConfig = (provider) => {
    const row = byProvider.get(provider);
    const envDef = getEnvDefaults(provider);

    const dbClientId = row ? safeDecrypt(row.client_id_encrypted, `${provider}.client_id`) : '';
    const dbSecret = row ? safeDecrypt(row.client_secret_encrypted, `${provider}.client_secret`) : '';

    return {
      provider,
      isEnabled: row ? Boolean(row.is_enabled) : false,
      clientId: dbClientId || envDef.clientId,
      clientSecret: dbSecret || envDef.clientSecret,
      hasSavedClientId: Boolean(dbClientId),
      hasSavedClientSecret: Boolean(dbSecret),
      callbackUrl: String(row?.callback_url || '').trim(),
      fallbackUrl: String(row?.fallback_url || '').trim(),
      updatedAt: row?.updated_at || null,
      envFallbackAvailable: Boolean(envDef.clientId),
    };
  };

  const result = {
    google: buildConfig('google'),
    facebook: buildConfig('facebook'),
  };

  configCache = { value: result, ts: now };
  return result;
}

async function getInternalProviderConfig(provider) {
  const clean = normalizeProvider(provider);
  const all = await loadAllInternalConfigs();
  return all[clean];
}

function formatAdminView(cfg) {
  return {
    provider: cfg.provider,
    isEnabled: cfg.isEnabled,
    clientId: cfg.hasSavedClientId ? cfg.clientId : '',
    hasClientSecret: Boolean(cfg.hasSavedClientSecret),
    clientSecretMasked: cfg.hasSavedClientSecret
      ? maskCredentialValue(cfg.clientSecret, 4)
      : '',
    callbackUrl: cfg.callbackUrl,
    fallbackUrl: cfg.fallbackUrl,
    updatedAt: cfg.updatedAt,
    envFallbackAvailable: cfg.envFallbackAvailable,
  };
}

async function getAdminProviderConfigs() {
  const all = await loadAllInternalConfigs(true);
  return {
    google: formatAdminView(all.google),
    facebook: formatAdminView(all.facebook),
  };
}

async function upsertProviderSettings(provider, payload, adminId) {
  const clean = normalizeProvider(provider);
  await ensureDatabaseSchema();

  const existingRes = await query(
    `SELECT client_id_encrypted, client_secret_encrypted, callback_url, fallback_url, is_enabled
     FROM oauth_provider_settings
     WHERE provider = $1
     LIMIT 1`,
    [clean]
  );
  const existing = existingRes.rows[0] || null;

  const isEnabled =
    typeof payload?.isEnabled === 'boolean'
      ? payload.isEnabled
      : Boolean(payload?.is_enabled);

  const rawClientId = String(
    payload?.clientId ?? payload?.client_id ?? payload?.appId ?? payload?.app_id ?? ''
  ).trim();

  const rawClientSecret = String(
    payload?.clientSecret ?? payload?.client_secret ?? payload?.appSecret ?? payload?.app_secret ?? ''
  ).trim();

  const callbackUrl = validateOAuthUrl(
    payload?.callbackUrl ?? payload?.callback_url ?? '',
    'Callback URL'
  );
  const fallbackUrl = validateOAuthUrl(
    payload?.fallbackUrl ?? payload?.fallback_url ?? '',
    'Fallback URL'
  );

  const envDef = getEnvDefaults(clean);
  const effectiveClientId = rawClientId || (existing ? safeDecrypt(existing.client_id_encrypted, `${clean}.client_id`) : '') || envDef.clientId;
  if (isEnabled && !effectiveClientId) {
    const err = new Error(
      clean === 'google'
        ? 'Google Client ID is required before enabling Google Login Auth.'
        : 'Facebook App ID is required before enabling Facebook Login Auth.'
    );
    err.status = 400;
    throw err;
  }

  const clientIdEncrypted = rawClientId
    ? encryptCredential(rawClientId)
    : (existing?.client_id_encrypted || null);

  // Blank/omitted secret preserves existing encrypted secret
  const clientSecretEncrypted = rawClientSecret
    ? encryptCredential(rawClientSecret)
    : (existing?.client_secret_encrypted || null);

  await query(
    `INSERT INTO oauth_provider_settings (
       provider, is_enabled, client_id_encrypted, client_secret_encrypted,
       callback_url, fallback_url, updated_by
     ) VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (provider)
     DO UPDATE SET
       is_enabled = EXCLUDED.is_enabled,
       client_id_encrypted = EXCLUDED.client_id_encrypted,
       client_secret_encrypted = EXCLUDED.client_secret_encrypted,
       callback_url = EXCLUDED.callback_url,
       fallback_url = EXCLUDED.fallback_url,
       updated_by = EXCLUDED.updated_by,
       updated_at = NOW()`,
    [
      clean,
      isEnabled,
      clientIdEncrypted,
      clientSecretEncrypted,
      callbackUrl || null,
      fallbackUrl || null,
      adminId || null,
    ]
  );

  invalidateOAuthCache();
  const updatedAll = await loadAllInternalConfigs(true);
  return formatAdminView(updatedAll[clean]);
}

async function getPublicSocialConfig() {
  const all = await loadAllInternalConfigs();
  const g = all.google;
  const fb = all.facebook;

  return {
    google: {
      enabled: Boolean(g.isEnabled && g.clientId),
      clientId: g.isEnabled ? g.clientId : '',
      callbackUrl: g.isEnabled ? g.callbackUrl : '',
    },
    facebook: {
      enabled: Boolean(fb.isEnabled && fb.clientId),
      appId: fb.isEnabled ? fb.clientId : '',
      callbackUrl: fb.isEnabled ? fb.callbackUrl : '',
    },
  };
}

module.exports = {
  getInternalProviderConfig,
  getAdminProviderConfigs,
  upsertProviderSettings,
  getPublicSocialConfig,
  validateOAuthUrl,
  invalidateOAuthCache,
};

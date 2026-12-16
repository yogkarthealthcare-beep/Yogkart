/**
 * auth.controller.js — Yogkart Healthcare
 *
 * SIGNUP FLOW:
 *   POST /api/auth/signup-init    → pending_users mein rakho + OTP bhejo
 *   POST /api/auth/signup-verify  → OTP verify → users mein move karo
 *   POST /api/auth/resend-otp     → OTP dobara bhejo
 *
 * FORGOT PASSWORD:
 *   POST /api/auth/send-otp       → OTP bhejo
 *   POST /api/auth/verify-otp     → OTP verify karo
 *   POST /api/auth/reset-password → naya password set karo
 *
 * LOGIN:
 *   POST /api/auth/login
 */

const bcrypt    = require('bcryptjs');
const https     = require('https');
const { query } = require('../config/database');
const {
  generateAccessToken, generateRefreshToken,
  saveRefreshToken, verifyRefreshToken,
  revokeRefreshToken, revokeAllUserTokens,
} = require('../utils/jwt');
const { generateOtp, saveOtp, verifyOtp } = require('../utils/otp.store');
const { sendEmail }  = require('../utils/email.service');
const oauthSettings  = require('../services/oauthSettings.service');
const { verifyGoogleToken } = require('../utils/googleTokenVerifier');
const { ensureDatabaseSchema } = require('../services/schema.service');
const { success, created, error, unauthorized, badRequest, notFound } = require('../utils/response');

const BCRYPT_ROUNDS = parseInt(process.env.BCRYPT_ROUNDS) || 12;

const userShape = (u, extra = {}) => ({
  id:                 u.id,
  name:               u.name,
  email:              u.email,
  phone:              u.phone              || null,
  role:               u.role              || 'customer',
  avatar:             u.avatar            || null,
  provider:           u.provider          || 'local',
  isTemporaryData:    u.is_temporary_data  ?? false,
  isProfileCompleted: u.is_profile_completed ?? true,
  ...extra,
});

// ── SIGNUP Step 1 ─────────────────────────────────────────
const signupInit = async (req, res) => {
  try {
    const { name, email, password, phone } = req.body;

    if (!name || !email || !password)
      return badRequest(res, 'Name, email aur password required hain');
    if (password.length < 6)
      return badRequest(res, 'Password kam se kam 6 characters ka hona chahiye');

    const emailClean = email.toLowerCase().trim();

    const existing = await query('SELECT id FROM users WHERE email = $1', [emailClean]);
    if (existing.rows.length > 0)
      return badRequest(res, 'Yeh email already registered hai');

    const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
    const otp          = generateOtp();

    await query(
      `INSERT INTO pending_users (name, email, phone, password_hash, otp, otp_expires_at, attempts)
       VALUES ($1, $2, $3, $4, $5, NOW() + INTERVAL '10 minutes', 0)
       ON CONFLICT (email) DO UPDATE
         SET name = EXCLUDED.name, phone = EXCLUDED.phone,
             password_hash = EXCLUDED.password_hash,
             otp = EXCLUDED.otp,
             otp_expires_at = NOW() + INTERVAL '10 minutes',
             attempts = 0, created_at = NOW()`,
      [name.trim(), emailClean, phone || null, passwordHash, otp]
    );

    await sendEmail({ type: 'otp', to: emailClean, data: { name: name.trim(), otp } });

    return success(res, { email: emailClean },
      'OTP bhej diya gaya — 10 minutes valid hai');

  } catch (err) {
    console.error('signupInit error:', err.message);
    return error(res, 'Signup shuru karne mein error aaya');
  }
};

// ── SIGNUP Step 2 ─────────────────────────────────────────
const signupVerify = async (req, res) => {
  try {
    const { email, otp } = req.body;
    if (!email || !otp) return badRequest(res, 'Email aur OTP required hain');

    const emailClean = email.toLowerCase().trim();

    const pendingResult = await query(
      'SELECT * FROM pending_users WHERE email = $1', [emailClean]
    );
    if (pendingResult.rows.length === 0)
      return badRequest(res, 'Signup request nahi mili — dobara signup karein');

    const pending = pendingResult.rows[0];

    if (new Date() > new Date(pending.otp_expires_at)) {
      await query('DELETE FROM pending_users WHERE email = $1', [emailClean]);
      return badRequest(res, 'OTP expire ho gaya — dobara signup karein');
    }

    if (pending.attempts >= 5) {
      await query('DELETE FROM pending_users WHERE email = $1', [emailClean]);
      return badRequest(res, 'Zyada galat attempts — dobara signup karein');
    }

    if (pending.otp !== otp.toString().trim()) {
      await query(
        'UPDATE pending_users SET attempts = attempts + 1 WHERE email = $1', [emailClean]
      );
      const remaining = 5 - (pending.attempts + 1);
      return badRequest(res, `Galat OTP — ${remaining} attempts baaki hain`);
    }

    // OTP sahi — users mein move karo
    const alreadyExists = await query('SELECT id FROM users WHERE email = $1', [emailClean]);
    if (alreadyExists.rows.length > 0) {
      await query('DELETE FROM pending_users WHERE email = $1', [emailClean]);
      return badRequest(res, 'Yeh email already registered hai — login karein');
    }

    const userResult = await query(
      `INSERT INTO users (name, email, phone, password_hash, is_verified, provider)
       VALUES ($1, $2, $3, $4, TRUE, 'local')
       RETURNING id, name, email, phone, role, avatar, is_verified, created_at`,
      [pending.name, emailClean, pending.phone, pending.password_hash]
    );
    const user = userResult.rows[0];

    await query('DELETE FROM pending_users WHERE email = $1', [emailClean]);

    const accessToken  = generateAccessToken(user);
    const refreshToken = generateRefreshToken(user);
    await saveRefreshToken(user.id, refreshToken);

    sendEmail({ type: 'welcome', to: emailClean, data: { name: user.name } })
      .catch(e => console.warn('Welcome email failed:', e.message));

    return created(res, {
      user: userShape(user), accessToken, refreshToken,
    }, 'Account ban gaya — Yogkart mein aapka swagat hai!');

  } catch (err) {
    console.error('signupVerify error:', err.message);
    return error(res, 'OTP verification mein error aaya');
  }
};

// ── RESEND OTP ────────────────────────────────────────────
const resendOtp = async (req, res) => {
  try {
    const { email, type = 'signup' } = req.body;
    if (!email) return badRequest(res, 'Email required hai');

    const emailClean = email.toLowerCase().trim();
    const newOtp     = generateOtp();

    if (type === 'signup') {
      const result = await query(
        `UPDATE pending_users
         SET otp = $1, otp_expires_at = NOW() + INTERVAL '10 minutes', attempts = 0
         WHERE email = $2 RETURNING name`,
        [newOtp, emailClean]
      );
      if (result.rows.length === 0)
        return badRequest(res, 'Signup request nahi mili — dobara signup karein');

      await sendEmail({ type: 'otp', to: emailClean, data: { name: result.rows[0].name, otp: newOtp } });

    } else {
      const userResult = await query(
        'SELECT name FROM users WHERE email = $1 AND is_active = TRUE', [emailClean]
      );
      if (userResult.rows.length === 0)
        return success(res, null, 'Agar email registered hai toh OTP bheja jaayega');

      await saveOtp(emailClean, newOtp);
      await sendEmail({ type: 'password_reset', to: emailClean, data: { name: userResult.rows[0].name, otp: newOtp } });
    }

    return success(res, null, 'Naya OTP bhej diya gaya');
  } catch (err) {
    console.error('resendOtp error:', err.message);
    return error(res, 'OTP bhejne mein error aaya');
  }
};

// ── LOGIN ─────────────────────────────────────────────────
const login = async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) return badRequest(res, 'Email aur password required hain');

    const emailClean = email.toLowerCase().trim();
    const result = await query(
      'SELECT * FROM users WHERE email = $1 AND is_active = TRUE', [emailClean]
    );
    if (result.rows.length === 0) return unauthorized(res, 'Email ya password galat hai');

    const user  = result.rows[0];
    const match = await bcrypt.compare(password, user.password_hash);
    if (!match) return unauthorized(res, 'Email ya password galat hai');

    const accessToken  = generateAccessToken(user);
    const refreshToken = generateRefreshToken(user);
    await saveRefreshToken(user.id, refreshToken);

    return success(res, { user: userShape(user), accessToken, refreshToken }, 'Login successful');
  } catch (err) {
    console.error('Login error:', err.message);
    return error(res, 'Login mein error aaya');
  }
};

// ── FORGOT PASSWORD Step 1: OTP bhejo ────────────────────
const sendOtp = async (req, res) => {
  try {
    const { email, type = 'email_verify' } = req.body;
    if (!email) return badRequest(res, 'Email required hai');

    const emailClean = email.toLowerCase().trim();

    if (type === 'password_reset') {
      const userResult = await query(
        'SELECT id, name FROM users WHERE email = $1 AND is_active = TRUE', [emailClean]
      );
      if (userResult.rows.length === 0)
        return success(res, null, 'Agar email registered hai toh OTP bheja jaayega');

      const otp = generateOtp();
      await saveOtp(emailClean, otp);
      await sendEmail({ type: 'password_reset', to: emailClean, data: { name: userResult.rows[0].name, otp } });
      return success(res, null, 'Password reset OTP bhej diya gaya');
    }

    const otp = generateOtp();
    await saveOtp(emailClean, otp);
    await sendEmail({ type: 'otp', to: emailClean, data: { name: 'User', otp } });
    return success(res, null, 'OTP bhej diya gaya — 10 minutes valid hai');

  } catch (err) {
    console.error('sendOtp error:', err.message);
    return error(res, 'OTP bhejne mein error aaya');
  }
};

// ── FORGOT PASSWORD Step 2: OTP verify ───────────────────
const verifyOtpHandler = async (req, res) => {
  try {
    const { email, otp, purpose = 'email_verify' } = req.body;
    if (!email || !otp) return badRequest(res, 'Email aur OTP required hain');

    const emailClean = email.toLowerCase().trim();
    const result     = await verifyOtp(emailClean, otp);
    if (!result.valid) return badRequest(res, result.reason);

    if (purpose === 'password_reset') {
      await saveOtp(`reset_${emailClean}`, 'GRANTED');
      return success(res, { resetGranted: true }, 'OTP verify ho gaya — ab naya password set karein');
    }

    await query(
      'UPDATE users SET is_verified = TRUE, updated_at = NOW() WHERE email = $1', [emailClean]
    );
    return success(res, { verified: true }, 'Email verify ho gaya');

  } catch (err) {
    console.error('verifyOtpHandler error:', err.message);
    return error(res, 'OTP verify karne mein error aaya');
  }
};

// ── FORGOT PASSWORD Step 3: Password reset ───────────────
const resetPassword = async (req, res) => {
  try {
    const { email, newPassword } = req.body;
    if (!email || !newPassword) return badRequest(res, 'Email aur newPassword required hain');
    if (newPassword.length < 6)  return badRequest(res, 'Password kam se kam 6 characters ka hona chahiye');

    const emailClean = email.toLowerCase().trim();

    const grant = await verifyOtp(`reset_${emailClean}`, 'GRANTED');
    if (!grant.valid)
      return badRequest(res, 'Reset session expire ho gaya — dobara OTP request karein');

    const hash   = await bcrypt.hash(newPassword, BCRYPT_ROUNDS);
    const result = await query(
      `UPDATE users SET password_hash = $1, updated_at = NOW()
       WHERE email = $2 RETURNING id, name, email`,
      [hash, emailClean]
    );
    if (result.rows.length === 0) return notFound(res, 'User nahi mila');

    await query('DELETE FROM otp_store WHERE email = $1', [`reset_${emailClean}`]);
    await revokeAllUserTokens(result.rows[0].id);

    sendEmail({ type: 'password_changed', to: emailClean, data: { name: result.rows[0].name } })
      .catch(e => console.warn('Password changed email failed:', e.message));

    return success(res, null, 'Password reset ho gaya — ab naye password se login karein');

  } catch (err) {
    console.error('resetPassword error:', err.message);
    return error(res, 'Password reset mein error aaya');
  }
};

// ── REFRESH / LOGOUT / PROFILE ────────────────────────────
const refresh = async (req, res) => {
  try {
    const { refreshToken } = req.body;
    if (!refreshToken) return badRequest(res, 'Refresh token required hai');
    const decoded = await verifyRefreshToken(refreshToken);
    const result  = await query(
      'SELECT id, name, email, phone, role FROM users WHERE id = $1 AND is_active = TRUE',
      [decoded.id]
    );
    if (result.rows.length === 0) return unauthorized(res, 'User nahi mila');
    const user = result.rows[0];
    await revokeRefreshToken(refreshToken);
    const newAccessToken  = generateAccessToken(user);
    const newRefreshToken = generateRefreshToken(user);
    await saveRefreshToken(user.id, newRefreshToken);
    return success(res, { accessToken: newAccessToken, refreshToken: newRefreshToken });
  } catch (err) { return unauthorized(res, 'Invalid ya expired refresh token'); }
};

const logout = async (req, res) => {
  try {
    const { refreshToken } = req.body;
    if (refreshToken) await revokeRefreshToken(refreshToken);
    return success(res, null, 'Logout successful');
  } catch (err) { return error(res, 'Logout mein error aaya'); }
};

const logoutAll = async (req, res) => {
  try {
    await revokeAllUserTokens(req.user.id);
    return success(res, null, 'Sab devices se logout ho gaye');
  } catch (err) { return error(res, 'Logout mein error aaya'); }
};

const me = async (req, res) => {
  try {
    const result = await query(
      `SELECT id, name, email, phone, role, avatar, provider, google_id,
              is_temporary_data, is_profile_completed, is_verified, created_at
       FROM users WHERE id = $1`,
      [req.user.id]
    );
    if (result.rows.length === 0) return notFound(res, 'User nahi mila');
    return success(res, { user: userShape(result.rows[0]) });
  } catch (err) { return error(res, 'Profile fetch karne mein error aaya'); }
};

const updateMe = async (req, res) => {
  try {
    const { name, phone } = req.body;
    const result = await query(
      `UPDATE users SET name=$1, phone=$2,
       is_temporary_data=FALSE, is_profile_completed=TRUE, updated_at=NOW()
       WHERE id=$3
       RETURNING id, name, email, phone, role, avatar, is_temporary_data, is_profile_completed`,
      [name.trim(), phone || null, req.user.id]
    );
    return success(res, { user: userShape(result.rows[0]) }, 'Profile update ho gaya');
  } catch (err) { return error(res, 'Profile update mein error aaya'); }
};

const changePassword = async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body;
    const result = await query('SELECT password_hash FROM users WHERE id = $1', [req.user.id]);
    const valid  = await bcrypt.compare(currentPassword, result.rows[0].password_hash);
    if (!valid) return badRequest(res, 'Current password galat hai');
    const hash = await bcrypt.hash(newPassword, BCRYPT_ROUNDS);
    await query('UPDATE users SET password_hash=$1, updated_at=NOW() WHERE id=$2', [hash, req.user.id]);
    await revokeAllUserTokens(req.user.id);
    return success(res, null, 'Password change ho gaya — dobara login karein');
  } catch (err) { return error(res, 'Password change mein error aaya'); }
};

// ── SOCIAL LOGIN ──────────────────────────────────────────
const linkedinApiRequest = (url, method = 'GET', body = null, accessToken = null) => {
  return new Promise((resolve, reject) => {
    const requestUrl = new URL(url);
    const headers    = {};
    if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
    if (body) { headers['Content-Type'] = 'application/x-www-form-urlencoded'; headers['Content-Length'] = Buffer.byteLength(body); }
    const req = https.request(requestUrl, { method, headers }, res => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try {
          const json = JSON.parse(data || '{}');
          if (res.statusCode >= 200 && res.statusCode < 300) resolve(json);
          else reject(new Error(`LinkedIn API ${res.statusCode}: ${json.error_description || data}`));
        } catch (e) { reject(e); }
      });
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
};

const exchangeLinkedInCode = async (code) => {
  const { LINKEDIN_CLIENT_ID, LINKEDIN_CLIENT_SECRET, LINKEDIN_REDIRECT_URI } = process.env;
  const body = new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: LINKEDIN_REDIRECT_URI, client_id: LINKEDIN_CLIENT_ID, client_secret: LINKEDIN_CLIENT_SECRET }).toString();
  const tokenRes = await linkedinApiRequest('https://www.linkedin.com/oauth/v2/accessToken', 'POST', body);
  if (!tokenRes.access_token) throw new Error('LinkedIn access token nahi mila');
  return tokenRes.access_token;
};

const fetchLinkedInProfile = async (accessToken) => {
  const u = await linkedinApiRequest('https://api.linkedin.com/v2/userinfo', 'GET', null, accessToken);
  return { id: u.sub, email: u.email, name: u.name || `${u.given_name || ''} ${u.family_name || ''}`.trim(), avatar: u.picture || null };
};

const exchangeGoogleCode = async (code, redirectUri, cfg) => {
  if (!cfg.clientId || !cfg.clientSecret) {
    const err = new Error('Google OAuth Client ID and Client Secret are not configured in Admin.');
    err.status = 400;
    err.code = 'GOOGLE_MISCONFIGURED';
    throw err;
  }
  const effectiveRedirect = oauthSettings.validateOAuthUrl(
    redirectUri || cfg.callbackUrl,
    'Callback URL'
  );
  if (!effectiveRedirect) {
    const err = new Error('Google Callback URL is not configured.');
    err.status = 400;
    err.code = 'MISSING_CALLBACK_URL';
    throw err;
  }
  if (cfg.callbackUrl && effectiveRedirect !== cfg.callbackUrl) {
    const err = new Error('Redirect URI mismatch with configured Google Callback URL.');
    err.status = 400;
    err.code = 'REDIRECT_URI_MISMATCH';
    throw err;
  }

  const body = new URLSearchParams({
    code,
    client_id: cfg.clientId,
    client_secret: cfg.clientSecret,
    redirect_uri: effectiveRedirect,
    grant_type: 'authorization_code',
  }).toString();

  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  const tokenJson = await tokenRes.json().catch(() => ({}));
  if (!tokenRes.ok || (!tokenJson.id_token && !tokenJson.access_token)) {
    const err = new Error(tokenJson.error_description || tokenJson.error || 'Failed to exchange Google auth code.');
    err.status = 401;
    err.code = 'GOOGLE_CODE_EXCHANGE_FAILED';
    throw err;
  }

  if (tokenJson.id_token) {
    return verifyGoogleToken(tokenJson.id_token, cfg.clientId);
  }

  const infoRes = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
    headers: { Authorization: `Bearer ${tokenJson.access_token}` },
  });
  const info = await infoRes.json().catch(() => ({}));
  if (!infoRes.ok || !info.sub || !info.email) {
    const err = new Error('Failed to fetch verified Google user profile.');
    err.status = 401;
    err.code = 'GOOGLE_USERINFO_FAILED';
    throw err;
  }
  return {
    uid: info.sub,
    email: info.email,
    name: info.name,
    picture: info.picture,
    email_verified: Boolean(info.email_verified),
  };
};

const verifyGoogleAccessToken = async (accessToken, cfg) => {
  const tokenInfoRes = await fetch(
    `https://oauth2.googleapis.com/tokeninfo?access_token=${encodeURIComponent(accessToken)}`
  );
  const tokenInfo = await tokenInfoRes.json().catch(() => ({}));
  if (!tokenInfoRes.ok || tokenInfo.error) {
    const err = new Error('Invalid or expired Google access token.');
    err.status = 401;
    err.code = 'INVALID_GOOGLE_TOKEN';
    throw err;
  }
  const aud = tokenInfo.aud || tokenInfo.azp;
  if (cfg.clientId && aud && aud !== cfg.clientId) {
    const err = new Error('Google access token audience mismatch.');
    err.status = 401;
    err.code = 'GOOGLE_AUDIENCE_MISMATCH';
    throw err;
  }

  const infoRes = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  const info = await infoRes.json().catch(() => ({}));
  if (!infoRes.ok || !info.sub || !info.email) {
    const err = new Error('Failed to retrieve Google profile from access token.');
    err.status = 401;
    err.code = 'GOOGLE_USERINFO_FAILED';
    throw err;
  }
  return {
    uid: info.sub,
    email: info.email,
    name: info.name,
    picture: info.picture,
    email_verified: info.email_verified !== false,
  };
};

const verifyFacebookCredentials = async ({ code, accessToken, idToken, redirectUri }, cfg) => {
  let fbAccessToken = String(accessToken || '').trim();

  if (code) {
    if (!cfg.clientId || !cfg.clientSecret) {
      const err = new Error('Facebook App ID and App Secret are not configured in Admin.');
      err.status = 400;
      err.code = 'FACEBOOK_MISCONFIGURED';
      throw err;
    }
    const effectiveRedirect = oauthSettings.validateOAuthUrl(
      redirectUri || cfg.callbackUrl,
      'Callback URL'
    );
    if (!effectiveRedirect) {
      const err = new Error('Facebook Callback URL is not configured.');
      err.status = 400;
      err.code = 'MISSING_CALLBACK_URL';
      throw err;
    }
    if (cfg.callbackUrl && effectiveRedirect !== cfg.callbackUrl) {
      const err = new Error('Redirect URI mismatch with configured Facebook Callback URL.');
      err.status = 400;
      err.code = 'REDIRECT_URI_MISMATCH';
      throw err;
    }

    const tokenUrl =
      `https://graph.facebook.com/v19.0/oauth/access_token` +
      `?client_id=${encodeURIComponent(cfg.clientId)}` +
      `&redirect_uri=${encodeURIComponent(effectiveRedirect)}` +
      `&client_secret=${encodeURIComponent(cfg.clientSecret)}` +
      `&code=${encodeURIComponent(code)}`;

    const tokenRes = await fetch(tokenUrl);
    const tokenJson = await tokenRes.json().catch(() => ({}));
    if (!tokenRes.ok || !tokenJson.access_token) {
      const err = new Error(tokenJson?.error?.message || 'Failed to exchange Facebook authorization code.');
      err.status = 401;
      err.code = 'FACEBOOK_CODE_EXCHANGE_FAILED';
      throw err;
    }
    fbAccessToken = tokenJson.access_token;
  }

  if (fbAccessToken) {
    // Verify token via Graph /debug_token when App ID & App Secret are configured
    if (cfg.clientId && cfg.clientSecret) {
      const appToken = `${cfg.clientId}|${cfg.clientSecret}`;
      const debugUrl =
        `https://graph.facebook.com/debug_token` +
        `?input_token=${encodeURIComponent(fbAccessToken)}` +
        `&access_token=${encodeURIComponent(appToken)}`;
      const debugRes = await fetch(debugUrl);
      const debugJson = await debugRes.json().catch(() => ({}));
      const meta = debugJson?.data;
      if (!debugRes.ok || !meta?.is_valid) {
        const err = new Error(meta?.error?.message || 'Facebook access token is invalid or expired.');
        err.status = 401;
        err.code = 'INVALID_FACEBOOK_TOKEN';
        throw err;
      }
      if (String(meta.app_id) !== String(cfg.clientId)) {
        const err = new Error('Facebook token belongs to a different App ID.');
        err.status = 401;
        err.code = 'FACEBOOK_APP_MISMATCH';
        throw err;
      }
    }

    const meUrl =
      `https://graph.facebook.com/v19.0/me` +
      `?fields=id,name,email,picture.type(large)` +
      `&access_token=${encodeURIComponent(fbAccessToken)}`;
    const meRes = await fetch(meUrl);
    const meJson = await meRes.json().catch(() => ({}));
    if (!meRes.ok || !meJson.id) {
      const err = new Error(meJson?.error?.message || 'Failed to fetch verified Facebook profile.');
      err.status = 401;
      err.code = 'FACEBOOK_PROFILE_FAILED';
      throw err;
    }
    if (!meJson.email) {
      const err = new Error(
        'Facebook account did not share an email address. Please grant email permission or login using email/Google.'
      );
      err.status = 400;
      err.code = 'FACEBOOK_EMAIL_MISSING';
      throw err;
    }
    return {
      uid: String(meJson.id),
      email: meJson.email,
      name: meJson.name || meJson.email.split('@')[0],
      avatar: meJson.picture?.data?.url || null,
    };
  }

  // Fallback for Firebase Facebook popup ID token (verified cryptographically via Firebase certs)
  if (idToken) {
    const verified = await verifyGoogleToken(idToken, cfg.clientId);
    if (!verified?.email) {
      const err = new Error('Could not verify email from Facebook login token.');
      err.status = 400;
      err.code = 'FACEBOOK_EMAIL_MISSING';
      throw err;
    }
    return {
      uid: verified.uid,
      email: verified.email,
      name: verified.name || verified.email.split('@')[0],
      avatar: verified.picture || null,
    };
  }

  const err = new Error('Valid Facebook code or access token is required.');
  err.status = 400;
  err.code = 'FACEBOOK_TOKEN_MISSING';
  throw err;
};

const getSocialConfig = async (req, res) => {
  try {
    res.set('Cache-Control', 'no-store');
    const config = await oauthSettings.getPublicSocialConfig();
    return success(res, config, 'Social auth configuration loaded');
  } catch (err) {
    console.error('getSocialConfig error:', err.message);
    return error(res, 'Failed to load social auth configuration', 500);
  }
};

const oauthRedirectCallback = async (req, res) => {
  const provider = String(req.params.provider || '').toLowerCase();
  const frontendBase = String(process.env.FRONTEND_URL || 'https://yogkart.com').replace(/\/$/, '');

  let cfg = { fallbackUrl: '', callbackUrl: '' };
  try {
    cfg = await oauthSettings.getInternalProviderConfig(provider);
  } catch {}

  const errParam = req.query.error_description || req.query.error_message || req.query.error;
  const code = String(req.query.code || '').trim();
  const state = String(req.query.state || '').trim();

  if (errParam || !code) {
    const reason = String(errParam || `${provider} authentication failed or was cancelled.`);
    if (cfg.fallbackUrl) {
      const sep = cfg.fallbackUrl.includes('?') ? '&' : '?';
      return res.redirect(`${cfg.fallbackUrl}${sep}social_error=${encodeURIComponent(reason)}&provider=${encodeURIComponent(provider)}`);
    }
    return res.redirect(`${frontendBase}/auth/login?social_error=${encodeURIComponent(reason)}&provider=${encodeURIComponent(provider)}`);
  }

  const target = new URL(`${frontendBase}/auth/callback`);
  target.searchParams.set('provider', provider);
  target.searchParams.set('code', code);
  if (state) target.searchParams.set('state', state);
  if (cfg.callbackUrl) target.searchParams.set('redirect_uri', cfg.callbackUrl);
  return res.redirect(target.toString());
};

const socialLogin = async (req, res) => {
  let providerFallbackUrl = '';
  try {
    await ensureDatabaseSchema();
    const {
      uid,
      email: bodyEmail,
      name: bodyName,
      photoUrl,
      idToken,
      accessToken: rawAccessToken,
      code,
      redirectUri,
    } = req.body;
    const provider = String(req.params.provider || '').toLowerCase();

    let email = '';
    let name = '';
    let avatar = photoUrl || null;
    let socialUid = '';

    if (provider === 'google') {
      const cfg = await oauthSettings.getInternalProviderConfig('google');
      providerFallbackUrl = cfg.fallbackUrl || '';
      if (!cfg.isEnabled) {
        return res.status(403).json({
          success: false,
          code: 'PROVIDER_DISABLED',
          message: 'Google login is currently disabled by administrator.',
          data: { fallbackUrl: providerFallbackUrl },
        });
      }

      let verified;
      if (code) {
        verified = await exchangeGoogleCode(code, redirectUri, cfg);
      } else if (idToken) {
        verified = await verifyGoogleToken(idToken, cfg.clientId);
      } else if (rawAccessToken) {
        verified = await verifyGoogleAccessToken(rawAccessToken, cfg);
      } else {
        return badRequest(res, 'Google authentication token or authorization code is required.');
      }

      if (!verified?.email) return badRequest(res, 'Could not retrieve email from Google account.');
      if (verified.email_verified === false) return badRequest(res, 'Google account email is not verified.');
      email = verified.email;
      name = verified.name || verified.email.split('@')[0];
      avatar = verified.picture || avatar;
      socialUid = verified.uid;
    } else if (provider === 'facebook') {
      const cfg = await oauthSettings.getInternalProviderConfig('facebook');
      providerFallbackUrl = cfg.fallbackUrl || '';
      if (!cfg.isEnabled) {
        return res.status(403).json({
          success: false,
          code: 'PROVIDER_DISABLED',
          message: 'Facebook login is currently disabled by administrator.',
          data: { fallbackUrl: providerFallbackUrl },
        });
      }

      const verified = await verifyFacebookCredentials(
        { code, accessToken: rawAccessToken, idToken, redirectUri },
        cfg
      );
      email = verified.email;
      name = verified.name;
      avatar = verified.avatar || avatar;
      socialUid = verified.uid;
    } else if (provider === 'linkedin') {
      let liToken = rawAccessToken;
      if (code || liToken) {
        if (!liToken) liToken = await exchangeLinkedInCode(code);
        const li = await fetchLinkedInProfile(liToken);
        if (!li?.email || !li?.name) return badRequest(res, 'LinkedIn se email/name nahi mila');
        email = li.email;
        name = li.name;
        avatar = avatar || li.avatar;
        socialUid = uid || li.id || `li_${Date.now()}`;
      } else {
        email = bodyEmail;
        name = bodyName;
        socialUid = uid;
      }
    } else {
      return badRequest(res, 'Unsupported social login provider.');
    }

    if (!email || !name || !socialUid) {
      return badRequest(res, 'Verified name, email, and user identifier are required.');
    }

    const emailClean = email.toLowerCase().trim();
    const exists = await query('SELECT * FROM users WHERE email = $1 AND is_active = TRUE', [emailClean]);
    let user;

    if (exists.rows.length > 0) {
      user = exists.rows[0];
      try {
        if (provider === 'google') {
          await query(
            'UPDATE users SET avatar = COALESCE($1, avatar), google_id = COALESCE(google_id, $2), updated_at = NOW() WHERE id = $3',
            [avatar, socialUid, user.id]
          );
        } else if (provider === 'facebook') {
          await query(
            'UPDATE users SET avatar = COALESCE($1, avatar), facebook_id = COALESCE(facebook_id, $2), updated_at = NOW() WHERE id = $3',
            [avatar, socialUid, user.id]
          );
        } else if (avatar) {
          await query('UPDATE users SET avatar = $1, updated_at = NOW() WHERE id = $2', [avatar, user.id]);
        }
      } catch {
        // Non-fatal profile sync warning
      }
    } else {
      const autoPassword = `Yk@${(socialUid || '').slice(0, 8)}#9${Date.now().toString(36)}`;
      const passwordHash = await bcrypt.hash(autoPassword, BCRYPT_ROUNDS);
      const googleIdVal = provider === 'google' ? socialUid : null;
      const facebookIdVal = provider === 'facebook' ? socialUid : null;

      try {
        const result = await query(
          `INSERT INTO users (name, email, phone, password_hash, avatar, provider, google_id, facebook_id, is_verified, is_temporary_data, is_profile_completed)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,TRUE,FALSE,TRUE)
           RETURNING id, name, email, phone, role, avatar, provider, google_id, facebook_id, is_temporary_data, is_profile_completed`,
          [name.trim(), emailClean, null, passwordHash, avatar || null, provider.toUpperCase(), googleIdVal, facebookIdVal]
        );
        user = result.rows[0];
      } catch {
        const result = await query(
          `INSERT INTO users (name, email, phone, password_hash, is_verified) VALUES ($1,$2,$3,$4,TRUE) RETURNING id, name, email, phone, role`,
          [name.trim(), emailClean, null, passwordHash]
        );
        user = result.rows[0];
      }

      sendEmail({ type: 'welcome', to: emailClean, data: { name: user.name } })
        .catch((mailErr) => console.error('Welcome email error:', mailErr.message));
    }

    const newAccessToken = generateAccessToken(user);
    const newRefreshToken = generateRefreshToken(user);
    await saveRefreshToken(user.id, newRefreshToken);

    return success(
      res,
      {
        user: userShape(user, { avatar: user.avatar || avatar || null }),
        accessToken: newAccessToken,
        refreshToken: newRefreshToken,
      },
      exists.rows.length > 0 ? 'Login successful' : 'Account created successfully'
    );
  } catch (err) {
    const status = err.status || 500;
    console.error(`Social login error (${req.params.provider}):`, err.message);
    if (status < 500) {
      return res.status(status).json({
        success: false,
        code: err.code || 'SOCIAL_AUTH_FAILED',
        message: err.message,
        data: { fallbackUrl: providerFallbackUrl },
      });
    }
    return res.status(500).json({
      success: false,
      code: 'SOCIAL_AUTH_ERROR',
      message: 'Social authentication failed. Please try again.',
      data: { fallbackUrl: providerFallbackUrl },
    });
  }
};

// ── OLD register — backward compat ─────────────────────────
// Ab signupInit + signupVerify use karo
// Yeh purane flow ke liye rakha hai
const register = signupInit;

// ── CHECKOUT EMAIL OTP & GUEST LOGIN ────────────────────────
const checkoutSendOtp = async (req, res) => {
  try {
    const { email, name = 'Customer' } = req.body;
    if (!email) return badRequest(res, 'Email address is required');

    const emailClean = email.toLowerCase().trim();
    const otp = generateOtp();
    await saveOtp(emailClean, otp);

    sendEmail({
      type: 'otp',
      to: emailClean,
      data: { name: name.trim() || 'Valued Customer', otp }
    }).catch(err => console.error('checkoutSendOtp email error:', err.message));

    return success(res, null, 'OTP sent to your email. Please verify to continue.');
  } catch (err) {
    console.error('checkoutSendOtp error:', err.message);
    return error(res, 'Failed to send OTP to email');
  }
};

const checkoutVerifyOtp = async (req, res) => {
  try {
    const { email, otp, name = 'Customer', phone = '' } = req.body;
    if (!email || !otp) return badRequest(res, 'Email and OTP are required');

    const emailClean = email.toLowerCase().trim();
    const otpRes = await verifyOtp(emailClean, String(otp).trim());
    if (!otpRes.valid) return badRequest(res, otpRes.reason || 'Invalid or expired OTP');

    // 1. Check if user already exists
    const exists = await query('SELECT * FROM users WHERE email = $1', [emailClean]);
    let user;

    if (exists.rows.length > 0) {
      user = exists.rows[0];
      if (user.is_active === false) {
        await query('UPDATE users SET is_active = TRUE, updated_at = NOW() WHERE id = $1', [user.id]);
        user.is_active = true;
      }
      // Update phone or name if user didn't have it
      if ((!user.phone && phone) || (!user.name && name)) {
        await query(
          'UPDATE users SET phone = COALESCE(phone, $1), name = COALESCE(NULLIF(name, \'\'), $2), updated_at = NOW() WHERE id = $3',
          [phone.trim() || null, name.trim() || null, user.id]
        );
      }
    } else {
      // 2. Create new user account with unique verified email
      const crypto = require('crypto');
      const autoPassword = `Yk@${crypto.randomBytes(4).toString('hex')}#${Date.now().toString(36)}`;
      const passwordHash = await bcrypt.hash(autoPassword, BCRYPT_ROUNDS);

      const newUser = await query(
        `INSERT INTO users (name, email, phone, password, role, is_active, is_verified, email_verified)
         VALUES ($1, $2, $3, $4, 'customer', TRUE, TRUE, TRUE)
         RETURNING *`,
        [name.trim() || 'Customer', emailClean, phone.trim() || null, passwordHash]
      );
      user = newUser.rows[0];
    }

    // 3. Link any previous guest orders matching this email or phone
    const cleanPhone = phone ? phone.replace(/\D/g, '').slice(-10) : '';
    if (cleanPhone) {
      await query(
        `UPDATE orders SET user_id = $1 WHERE user_id IS NULL AND (customer_email = $2 OR address_phone ILIKE $3)`,
        [user.id, emailClean, `%${cleanPhone}%`]
      ).catch(() => {});
    } else {
      await query(
        `UPDATE orders SET user_id = $1 WHERE user_id IS NULL AND customer_email = $2`,
        [user.id, emailClean]
      ).catch(() => {});
    }

    // 4. Issue JWT Access & Refresh Tokens
    const accessToken = generateAccessToken(user);
    const refreshToken = generateRefreshToken(user);
    await saveRefreshToken(user.id, refreshToken);

    return success(res, {
      user: userShape(user),
      accessToken,
      refreshToken
    }, 'Email verified successfully. You are logged in.');
  } catch (err) {
    console.error('checkoutVerifyOtp error:', err.message);
    return error(res, 'OTP verification failed');
  }
};

module.exports = {
  register, signupInit, signupVerify, resendOtp,
  login, refresh, logout, logoutAll,
  me, updateMe, changePassword,
  sendOtp, verifyOtpHandler, resetPassword,
  getSocialConfig, oauthRedirectCallback, socialLogin,
  checkoutSendOtp, checkoutVerifyOtp,
};
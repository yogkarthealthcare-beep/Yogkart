const oauthSettings = require('../services/oauthSettings.service');
const { success, badRequest, error } = require('../utils/response');

// GET /api/admin/oauth-providers
exports.getOAuthProviders = async (req, res) => {
  try {
    const configs = await oauthSettings.getAdminProviderConfigs();
    return success(res, configs, 'OAuth provider configurations loaded');
  } catch (err) {
    console.error('getOAuthProviders error:', err);
    return error(res, 'Failed to load OAuth provider configurations', err.status || 500);
  }
};

// PUT /api/admin/oauth-providers/:provider
exports.updateOAuthProvider = async (req, res) => {
  try {
    const { provider } = req.params;
    const adminId = req.admin?.id || null;
    const updated = await oauthSettings.upsertProviderSettings(provider, req.body || {}, adminId);
    return success(
      res,
      updated,
      `${provider === 'google' ? 'Google' : 'Facebook'} login configuration saved successfully`
    );
  } catch (err) {
    if (err.status && err.status < 500) {
      return badRequest(res, err.message);
    }
    console.error('updateOAuthProvider error:', err);
    return error(res, 'Failed to save OAuth provider configuration', 500);
  }
};

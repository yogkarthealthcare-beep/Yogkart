require('dotenv').config({ path: '/var/www/yogkart/.env' });
const { query } = require('../src/config/database');
const { decryptCredential } = require('../src/utils/encryption');

(async () => {
  try {
    const res = await query('SELECT gateway_name, environment, is_enabled, client_id_encrypted, secret_key_encrypted, sandbox_client_id_encrypted, production_client_id_encrypted FROM payment_gateway_settings WHERE gateway_name = $1', ['payu']);
    const r = res.rows[0];
    console.log('--- PAYU DB RECORD ---');
    console.log('Environment:', r.environment);
    console.log('Enabled:', r.is_enabled);
    console.log('Active Client ID:', r.client_id_encrypted ? decryptCredential(r.client_id_encrypted) : 'null');
    console.log('Sandbox Client ID:', r.sandbox_client_id_encrypted ? decryptCredential(r.sandbox_client_id_encrypted) : 'null');
    console.log('Production Client ID:', r.production_client_id_encrypted ? decryptCredential(r.production_client_id_encrypted) : 'null');
    process.exit(0);
  } catch (err) {
    console.error('Error:', err);
    process.exit(1);
  }
})();

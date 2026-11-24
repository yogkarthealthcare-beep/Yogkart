/**
 * ============================================================
 * EmailService — Yogkart Healthcare
 * Provider : Brevo API (No domain verification needed)
 * Free Plan: 300 emails/day
 * ============================================================
 *
 * Types supported:
 *  otp                — OTP verification email
 *  welcome            — New user welcome
 *  order_confirmation — Order placed
 *  order_shipped      — Order dispatched
 *  order_delivered    — Order delivered
 *  password_reset     — Forgot password OTP
 *  password_changed   — Password change alert
 *
 * Usage:
 *   const { sendEmail } = require('./email.service');
 *   await sendEmail({ type: 'otp', to: 'user@example.com', data: { otp: '482910', name: 'Ravi' } });
 */

// ── Startup check ─────────────────────────────────────────────────────────────
if (!process.env.BREVO_API_KEY) {
  console.error('📧 Mailer config error: BREVO_API_KEY not set in environment');
} else {
  console.log('📧 Mailer ready — Brevo API (yogkarthealthcare@gmail.com)');
}

// ── Brand colours ─────────────────────────────────────────────────────────────
const TEAL   = '#0d9488';
const DARK   = '#1e293b';
const LIGHT  = '#f0fdfa';
const BORDER = '#ccfbf1';

// ── Shared layout wrapper ─────────────────────────────────────────────────────
const layout = (bodyHtml) => `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Yogkart Healthcare</title>
</head>
<body style="margin:0;padding:0;background:#f1f5f9;font-family:Arial,Helvetica,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#f1f5f9;padding:32px 0;">
    <tr><td align="center">
      <table width="600" cellpadding="0" cellspacing="0"
             style="background:#ffffff;border-radius:12px;overflow:hidden;box-shadow:0 4px 24px rgba(0,0,0,.08);max-width:100%;">
        <!-- HEADER -->
        <tr>
          <td style="background:${TEAL};padding:28px 40px;text-align:center;">
            <h1 style="margin:0;color:#ffffff;font-size:22px;letter-spacing:1px;">🌿 Yogkart Healthcare</h1>
            <p  style="margin:4px 0 0;color:#ccfbf1;font-size:13px;">Wellness · Ayurveda · Nutrition</p>
          </td>
        </tr>
        <!-- BODY -->
        <tr>
          <td style="padding:36px 40px;color:${DARK};font-size:15px;line-height:1.7;">
            ${bodyHtml}
          </td>
        </tr>
        <!-- FOOTER -->
        <tr>
          <td style="background:${LIGHT};border-top:1px solid ${BORDER};padding:20px 40px;text-align:center;color:#64748b;font-size:12px;">
            <p style="margin:0;">© ${new Date().getFullYear()} Yogkart Healthcare Private Limited</p>
            <p style="margin:4px 0 0;">Kanpur, Uttar Pradesh, India · <a href="mailto:yogkarthealthcare@gmail.com" style="color:${TEAL};text-decoration:none;">yogkarthealthcare@gmail.com</a></p>
          </td>
        </tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;

// ── OTP box component ─────────────────────────────────────────────────────────
const otpBox = (otp) => `
  <div style="text-align:center;margin:28px 0;">
    <div style="display:inline-block;background:${LIGHT};border:2px solid ${TEAL};
                border-radius:12px;padding:18px 40px;">
      <span style="font-size:36px;font-weight:700;color:${TEAL};letter-spacing:10px;">${otp}</span>
    </div>
    <p style="color:#94a3b8;font-size:12px;margin-top:10px;">Valid for 10 minutes · Do not share with anyone</p>
  </div>`;

// ── Order items table ─────────────────────────────────────────────────────────
const orderItemsTable = (items = []) => {
  const rows = items.map(i => `
    <tr>
      <td style="padding:10px 0;border-bottom:1px solid #f1f5f9;">${i.name}</td>
      <td style="padding:10px 0;border-bottom:1px solid #f1f5f9;text-align:center;">${i.qty}</td>
      <td style="padding:10px 0;border-bottom:1px solid #f1f5f9;text-align:right;">&#8377;${Number(i.price).toLocaleString('en-IN')}</td>
    </tr>`).join('');

  return `
    <table width="100%" cellpadding="0" cellspacing="0"
           style="border-collapse:collapse;margin:16px 0;font-size:14px;">
      <thead>
        <tr style="background:${LIGHT};">
          <th style="padding:10px;text-align:left;color:${TEAL};">Product</th>
          <th style="padding:10px;text-align:center;color:${TEAL};">Qty</th>
          <th style="padding:10px;text-align:right;color:${TEAL};">Price</th>
        </tr>
      </thead>
      <tbody>${rows}</tbody>
    </table>`;
};

// ── Template map ──────────────────────────────────────────────────────────────
const TEMPLATES = {

  // ── 1. OTP — Email Verification ──────────────────────────────────────────
  otp: ({ name = 'User', otp }) => ({
    subject: `${otp} — Your Yogkart Verification Code`,
    html: layout(`
      <p>Hello <strong>${name}</strong>,</p>
      <p>Use the OTP below to verify your account:</p>
      ${otpBox(otp)}
      <p>If you did not request this, please ignore this email.</p>
    `),
  }),

  // ── 2. Password Reset OTP ────────────────────────────────────────────────
  password_reset: ({ name = 'User', otp }) => ({
    subject: `${otp} — Yogkart Password Reset OTP`,
    html: layout(`
      <p>Hello <strong>${name}</strong>,</p>
      <p>We received a request to reset your password. Use the OTP below:</p>
      ${otpBox(otp)}
      <p style="color:#ef4444;font-size:13px;">&#9888;&#65039; If this was not you, secure your account immediately.</p>
    `),
  }),

  // ── 3. Welcome ───────────────────────────────────────────────────────────
  welcome: ({ name = 'User' }) => ({
    subject: `Welcome to Yogkart Healthcare, ${name}! 🌿`,
    html: layout(`
      <p>Namaste <strong>${name}</strong>! 🙏</p>
      <p>Welcome to <strong>Yogkart Healthcare</strong> — your destination for authentic Ayurvedic wellness products.</p>
      <ul style="padding-left:20px;color:#475569;">
        <li>Browse 500+ Ayurvedic &amp; wellness products</li>
        <li>100% natural &amp; certified ingredients</li>
        <li>Fast delivery across India</li>
      </ul>
      <div style="text-align:center;margin:28px 0;">
        <a href="${process.env.FRONTEND_URL || 'http://localhost:4200'}"
           style="background:${TEAL};color:#fff;padding:14px 32px;border-radius:8px;text-decoration:none;font-size:15px;font-weight:600;">
          Start Shopping &#8594;
        </a>
      </div>
    `),
  }),

  // ── 4. Order Confirmation ────────────────────────────────────────────────
  order_confirmation: ({ name = 'User', orderId, items = [], total, address = '' }) => ({
    subject: `Order Confirmed #${orderId} — Yogkart Healthcare`,
    html: layout(`
      <p>Hello <strong>${name}</strong>,</p>
      <p>&#127881; Your order has been placed successfully!</p>
      <table width="100%" cellpadding="0" cellspacing="0" style="margin:16px 0;background:${LIGHT};border-radius:8px;padding:16px;">
        <tr>
          <td><strong>Order ID:</strong></td>
          <td style="color:${TEAL};font-weight:700;">#${orderId}</td>
        </tr>
        <tr>
          <td><strong>Date:</strong></td>
          <td>${new Date().toLocaleDateString('en-IN', { day:'numeric', month:'long', year:'numeric' })}</td>
        </tr>
        ${address ? `<tr><td style="vertical-align:top;padding-top:4px;"><strong>Deliver to:</strong></td><td>${address}</td></tr>` : ''}
      </table>
      ${items.length ? orderItemsTable(items) : ''}
      <p style="text-align:right;font-size:17px;">
        <strong>Total: <span style="color:${TEAL};">&#8377;${Number(total).toLocaleString('en-IN')}</span></strong>
      </p>
      <div style="margin:24px 0 16px 0;padding:18px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;text-align:center;">
        <p style="margin:0 0 6px 0;font-size:14px;color:#0f172a;"><strong>Order Tracking & Email Verification</strong></p>
        <p style="margin:0 0 14px 0;font-size:12px;color:#64748b;">Verify your email and track package delivery progress in real time:</p>
        <a href="${process.env.FRONTEND_URL || 'https://yogkart.com'}/orders?track=${orderId}"
           style="background:${TEAL};color:#fff;padding:10px 22px;border-radius:6px;text-decoration:none;font-size:13px;font-weight:600;display:inline-block;">
          Track Order & Verify Email &#8594;
        </a>
      </div>
      <p style="color:#64748b;font-size:13px;">We will notify you once your order is dispatched.</p>
    `),
  }),

  // ── 5. Order Shipped ─────────────────────────────────────────────────────
  order_shipped: ({ name = 'User', orderId, trackingId = '', courier = '', estimatedDate = '' }) => ({
    subject: `Your Order #${orderId} Has Been Shipped 🚚`,
    html: layout(`
      <p>Hello <strong>${name}</strong>,</p>
      <p>Great news! Your order <strong>#${orderId}</strong> is on its way.</p>
      <table width="100%" cellpadding="0" cellspacing="0"
             style="margin:16px 0;background:${LIGHT};border-radius:8px;padding:16px;font-size:14px;">
        ${trackingId   ? `<tr><td><strong>Tracking ID:</strong></td><td style="color:${TEAL};">${trackingId}</td></tr>` : ''}
        ${courier      ? `<tr><td><strong>Courier:</strong></td><td>${courier}</td></tr>` : ''}
        ${estimatedDate ? `<tr><td><strong>Estimated Delivery:</strong></td><td>${estimatedDate}</td></tr>` : ''}
      </table>
    `),
  }),

  // ── 6. Order Delivered ───────────────────────────────────────────────────
  order_delivered: ({ name = 'User', orderId }) => ({
    subject: `Order #${orderId} Delivered! Please Rate Your Experience ⭐`,
    html: layout(`
      <p>Hello <strong>${name}</strong>,</p>
      <p>&#9989; Your order <strong>#${orderId}</strong> has been delivered successfully.</p>
      <p>We hope you are loving your Yogkart products! Please take a moment to share your feedback.</p>
      <div style="text-align:center;margin:28px 0;">
        <a href="${process.env.FRONTEND_URL || 'http://localhost:4200'}/orders"
           style="background:${TEAL};color:#fff;padding:14px 32px;border-radius:8px;text-decoration:none;font-size:15px;font-weight:600;">
          Rate Your Order &#11088;
        </a>
      </div>
    `),
  }),

  // ── 7. Password Changed Alert ────────────────────────────────────────────
  password_changed: ({ name = 'User' }) => ({
    subject: `Your Yogkart Password Was Changed`,
    html: layout(`
      <p>Hello <strong>${name}</strong>,</p>
      <p>Your account password was changed successfully on
         <strong>${new Date().toLocaleString('en-IN')}</strong>.</p>
      <p style="color:#ef4444;">If this was not you, contact us immediately at
         <a href="mailto:yogkarthealthcare@gmail.com" style="color:${TEAL};">yogkarthealthcare@gmail.com</a>
      </p>
    `),
  }),
};

// ── Main send function ────────────────────────────────────────────────────────
/**
 * @param {Object} params
 * @param {'otp'|'password_reset'|'welcome'|'order_confirmation'|'order_shipped'|'order_delivered'|'password_changed'} params.type
 * @param {string}  params.to    — recipient email
 * @param {Object}  params.data  — template-specific data
 * @returns {Promise<{ messageId: string }>}
 */
const sendEmail = async ({ type, to, data = {} }) => {
  const templateFn = TEMPLATES[type];
  if (!templateFn) throw new Error(`Unknown email type: "${type}". Valid: ${Object.keys(TEMPLATES).join(', ')}`);

  const { subject, html } = templateFn(data);

  const response = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'api-key': process.env.BREVO_API_KEY,
    },
    body: JSON.stringify({
      sender: {
        name: 'Yogkart Healthcare',
        email: 'yogkarthealthcare@gmail.com',
      },
      to: [{ email: to }],
      subject,
      htmlContent: html,
    }),
  });

  if (!response.ok) {
    const errData = await response.json().catch(() => ({}));
    throw new Error(errData.message || `Brevo API error: ${response.status}`);
  }

  const result = await response.json();
  console.log(`📧 [${type}] sent to ${to} — msgId: ${result.messageId}`);
  return { messageId: result.messageId };
};

module.exports = { sendEmail, TEMPLATES };
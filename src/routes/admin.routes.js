/**
 * routes/admin.routes.js  (FIXED)
 * ─────────────────────────────────────────────────────────────────────
 * CRITICAL FIX: Specific routes (bulk-stock, stats, low-stock, out-of-stock)
 * ko HAMESHA :id se PEHLE register karo — warna Express ek ko dusra samajh leta hai.
 *
 * Rule:
 *   router.get('/products/bulk-stock', ...)   ← PEHLE
 *   router.get('/products/:id', ...)          ← BAAD MEIN
 */

const express = require('express');
const rateLimit = require('express-rate-limit');
const router = express.Router();
const { adminProtect, superAdminOnly, adminOrSuperAdmin } = require('../middleware/admin.auth.middleware');

// Controllers
const dashCtrl      = require('../controllers/admin.dashboard.controller');
const ordersCtrl    = require('../controllers/admin.orders.controller');
const productsCtrl  = require('../controllers/admin.products.controller');
const usersCtrl     = require('../controllers/admin.users.controller');
const inventoryCtrl = require('../controllers/admin.inventory.controller');
const analyticsCtrl = require('../controllers/admin.analytics.controller');
const categoriesCtrl = require('../controllers/admin.categories.controller');
const communicationCtrl = require('../controllers/admin.communication.controller');
const paymentsCtrl  = require('../controllers/admin.payments.controller');
const couponsCtrl   = require('../controllers/admin.coupons.controller');
const databaseCtrl  = require('../controllers/admin.database.controller');
const credentialsRoutes = require('./admin.credentials.routes');
const paymentGatewaysCtrl = require('../controllers/admin.payment-gateways.controller');
const teachersCtrl  = require('../controllers/admin.teachers.controller');
const instagramCtrl = require('../controllers/instagram.controller');
const googleMapsKeyCtrl = require('../controllers/googleMapsKey.controller');
const adminOAuthCtrl = require('../controllers/admin.oauth.controller');

const communicationLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 20,
  handler: (req, res) => res.status(429).json({
    success: false,
    message: 'Bulk communication rate limit reached. Please try again later.',
  }),
});

// ── All admin routes → admin JWT required ──────────────
router.use(adminProtect);

// ── Dashboard ──────────────────────────────────────────
router.get('/dashboard', dashCtrl.getDashboardStats);

// ── Orders ────────────────────────────────────────────
// IMPORTANT: /orders/stats PEHLE, /orders/:id BAAD MEIN
router.get('/orders/stats',        ordersCtrl.getOrderStats);
router.get('/orders',              ordersCtrl.getOrders);
router.get('/orders/:id',          ordersCtrl.getOrder);
router.patch('/orders/:id/status', ordersCtrl.updateOrderStatus);
router.delete('/orders/:id',       ordersCtrl.cancelOrder);

const aiPhotoCtrl   = require('../controllers/admin.aiPhoto.controller');

// ── Products ──────────────────────────────────────────
// IMPORTANT: /products/bulk-stock PEHLE, /products/:id BAAD MEIN
router.post('/products/bulk-stock',      productsCtrl.bulkUpdateStock);  // ← PEHLE
router.post('/products/bulk-deactivate', productsCtrl.bulkDeactivateProducts);
router.post('/products/bulk-delete',     productsCtrl.bulkDeleteProducts);
router.post('/products/seo/generate',     productsCtrl.generateSeoPreview);
router.get('/products/search-lookup',     productsCtrl.searchProductsLookup);
router.get('/ai-photo/templates',         aiPhotoCtrl.getTemplates);
router.post('/ai-photo/generate',         aiPhotoCtrl.generatePhoto);
router.post('/ai-photo/amazon-7-set',     aiPhotoCtrl.generateAmazon7Set);
router.post('/ai-photo/apply',            aiPhotoCtrl.applyPhotoToProduct);
router.post('/ai-photo/apply-7-set',      aiPhotoCtrl.applyAmazon7SetToProduct);
router.post('/ai-photo/generate-text',    aiPhotoCtrl.generateText);
router.post('/ai/generate-text',          aiPhotoCtrl.generateText);
router.get('/products',                   productsCtrl.getProducts);
router.get('/products/:productId/variations-detail', productsCtrl.getProductVariations);
router.put('/products/:productId/variations',        productsCtrl.saveProductVariations);
router.get('/products/:id',              productsCtrl.getProduct);
router.post('/products',                 productsCtrl.createProduct);
router.put('/products/:id',              productsCtrl.updateProduct);
router.delete('/products/:id',           productsCtrl.deleteProduct);
router.patch('/products/:id/toggle',     productsCtrl.toggleProduct);

// Product Variants
router.get('/products/:productId/variants', productsCtrl.getVariants);
router.post('/products/:productId/variants', productsCtrl.addVariant);
router.put('/variants/:variantId',           productsCtrl.updateVariant);
router.delete('/variants/:variantId',        productsCtrl.deleteVariant);

// ── Categories ────────────────────────────────────────
router.get('/categories',        categoriesCtrl.getCategories);
router.post('/categories',       categoriesCtrl.createCategory);
router.put('/categories/:id',    categoriesCtrl.updateCategory);
router.delete('/categories/:id', categoriesCtrl.deleteCategory);
router.patch('/categories/:id/toggle', categoriesCtrl.toggleCategory);

// ── Teachers Approval ────────────────────────────────
router.get('/teachers',           teachersCtrl.getTeachers);
router.put('/teachers/:id/status', teachersCtrl.updateTeacherStatus);

// Bulk Communication
router.get('/communication/campaigns', communicationCtrl.getCampaigns);
router.get('/communication/campaigns/:id', communicationCtrl.getCampaignReport);
router.post('/communication/send', communicationLimiter, communicationCtrl.sendCampaign);

// ── Users ─────────────────────────────────────────────
// IMPORTANT: /users/stats PEHLE, /users/:id BAAD MEIN
router.get('/users/stats',        usersCtrl.getUserStats);  // ← PEHLE
router.get('/users',              usersCtrl.getUsers);
router.get('/users/:id',          usersCtrl.getUser);
router.patch('/users/:id/toggle', usersCtrl.toggleUser);

// ── Inventory ─────────────────────────────────────────
// IMPORTANT: specific sub-routes PEHLE, /:id BAAD MEIN
router.get('/inventory/low-stock',        inventoryCtrl.getLowStock);    // ← PEHLE
router.get('/inventory/out-of-stock',     inventoryCtrl.getOutOfStock);  // ← PEHLE
router.post('/inventory/bulk-update',     inventoryCtrl.bulkUpdateStock); // ← PEHLE
router.get('/inventory',                  inventoryCtrl.getInventory);
router.patch('/inventory/:id/stock',      inventoryCtrl.updateStock);

// ── Analytics ─────────────────────────────────────────
router.get('/analytics/overview', analyticsCtrl.getOverviewAnalytics);
router.get('/analytics/traffic',  analyticsCtrl.getTrafficAnalytics);
router.get('/analytics/funnel',   analyticsCtrl.getFunnelAnalytics);
router.get('/analytics/search',   analyticsCtrl.getSearchAnalytics);
router.get('/analytics/sales',    analyticsCtrl.getSalesAnalytics);
router.get('/analytics/products', analyticsCtrl.getProductAnalytics);
router.get('/analytics/users',    analyticsCtrl.getUserAnalytics);
router.get('/analytics/orders',   analyticsCtrl.getOrderAnalytics);
router.get('/analytics/settings', analyticsCtrl.getSettings);
router.put('/analytics/settings', analyticsCtrl.updateSettings);

// ── Payments ──────────────────────────────────────────
// IMPORTANT: /payments/stats PEHLE
router.get('/payments/stats',                 paymentsCtrl.getPaymentStats);  // ← PEHLE
router.get('/payments',                       paymentsCtrl.getPayments);
router.patch('/payments/:orderId/status',     paymentsCtrl.updatePaymentStatus);
router.post('/refunds',                       paymentsCtrl.initiateRefund);

// Payment gateway credentials are restricted to super admins.
router.get('/settings/payment-gateways', superAdminOnly, paymentGatewaysCtrl.list);
router.post('/settings/payment-gateways/bulk-environment', superAdminOnly, paymentGatewaysCtrl.bulkEnvironment);
router.put('/settings/payment-gateways/:gateway', superAdminOnly, paymentGatewaysCtrl.update);

// Database management
router.get('/database/stats', superAdminOnly, databaseCtrl.getStats);
router.post('/database/backup', superAdminOnly, databaseCtrl.createBackup);

// ── Coupons (existing — not changed) ──────────────────
router.get('/coupons',           couponsCtrl.getCoupons);
router.get('/coupons/report',    couponsCtrl.getCouponReport);
router.post('/coupons',          couponsCtrl.createCoupon);
router.put('/coupons/:id',       couponsCtrl.updateCoupon);
router.delete('/coupons/:id',    couponsCtrl.deleteCoupon);
router.post('/coupons/validate', couponsCtrl.validateCoupon);

// ── Credentials ────────────────────────────────────────
router.use('/credentials', credentialsRoutes);

// ── Instagram Reels ────────────────────────────────────
router.get('/instagram-reels',           instagramCtrl.getAdminReels);
router.post('/instagram-reels',          instagramCtrl.createReel);
router.put('/instagram-reels/:id',       instagramCtrl.updateReel);
router.delete('/instagram-reels/:id',    instagramCtrl.deleteReel);
router.patch('/instagram-reels/:id/toggle', instagramCtrl.toggleReelActive);

// ── Google Maps API Keys ───────────────────────────────
router.get('/google-maps-keys',              googleMapsKeyCtrl.listKeys);
router.post('/google-maps-keys',             googleMapsKeyCtrl.addKey);
router.put('/google-maps-keys/:id',          googleMapsKeyCtrl.updateKey);
router.patch('/google-maps-keys/:id/activate', googleMapsKeyCtrl.activateKey);
router.delete('/google-maps-keys/:id',       googleMapsKeyCtrl.deleteKey);

// ── Social OAuth Provider Settings (Google & Facebook) ────
router.get('/oauth-providers',               adminOrSuperAdmin, adminOAuthCtrl.getOAuthProviders);
router.put('/oauth-providers/:provider',     adminOrSuperAdmin, adminOAuthCtrl.updateOAuthProvider);

module.exports = router;

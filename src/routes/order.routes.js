const express = require('express');
const { body } = require('express-validator');
const rateLimit = require('express-rate-limit');
const router = express.Router();
const ctrl = require('../controllers/order.controller');
const { protect, optionalAuth } = require('../middleware/auth.middleware');
const { validate } = require('../middleware/validate.middleware');

// Rate limiting on order placement to prevent spam and fake order floods
const orderLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 25, // max 25 orders per IP per 15 min
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Too many order requests from this IP. Please try again later.' }
});

// Public tracking by Order ID + Phone (Task 2.1)
router.get('/track', ctrl.trackOrder);

// POST order allows both guest and authenticated checkout (Step 2 - Frictionless guest checkout)
router.post('/', orderLimiter, optionalAuth, [
  body('items').isArray({ min: 1 }).withMessage('At least 1 item required'),
  body('items.*.product_id').isInt().withMessage('Invalid product id'),
  body('items.*.quantity').isInt({ min: 1 }).withMessage('Quantity must be at least 1'),
  body('total').isFloat({ min: 0 }).withMessage('Invalid total'),
  body('payment_method').notEmpty().withMessage('Payment method required'),
  body('address.name').trim().notEmpty().isLength({ min: 2, max: 100 }).withMessage('Recipient name required'),
  body('address.phone').trim().notEmpty().isLength({ min: 7, max: 20 }).withMessage('Valid contact phone required'),
  body('address.line1').notEmpty().withMessage('Address line1 required'),
  body('address.city').notEmpty().withMessage('City required'),
  body('address.state').notEmpty().withMessage('State required'),
  // Supports Indian PIN (6 digits), US ZIP (5 or 9 digits), Canada (6 alphanumeric), Australia (4 digits)
  body('address.pincode').trim().notEmpty().isLength({ min: 3, max: 12 }).withMessage('Valid postal/PIN code required'),
  body('customer_email').optional({ nullable: true }).isEmail().withMessage('Valid customer email required')
], validate, ctrl.placeOrder);

// Logged-in order history
router.get('/', protect, ctrl.getOrders);

// Order detail & invoice (allows authenticated user or guest matching session/phone)
router.get('/:id/invoice', optionalAuth, ctrl.downloadInvoice);
router.get('/:id', optionalAuth, ctrl.getOrder);

// Order cancellation requires authentication
router.put('/:id/cancel', protect, ctrl.cancelOrder);

module.exports = router;

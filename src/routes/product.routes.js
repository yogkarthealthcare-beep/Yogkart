const express = require('express');
const router = express.Router();
const ctrl = require('../controllers/product.controller');
const { protect } = require('../middleware/auth.middleware');
const upload = require('../middleware/upload.middleware');

const handleReviewMedia = (req, res, next) => {
  const contentType = req.headers['content-type'] || '';
  if (contentType.includes('multipart/form-data')) {
    upload.fields([
      { name: 'images', maxCount: 5 },
      { name: 'video', maxCount: 1 }
    ])(req, res, (err) => {
      if (err) {
        console.error('Review media upload error:', err);
        return res.status(400).json({ success: false, message: err.message || 'Media upload failed' });
      }
      next();
    });
  } else {
    next();
  }
};

// Public routes
router.get('/',                 ctrl.getProducts);
router.get('/banners',          ctrl.getBanners);
router.get('/homepage',         ctrl.getHomepageProducts);
router.get('/featured',         ctrl.getFeatured);
router.get('/bestsellers',      ctrl.getBestSellers);
router.get('/reviews/summary',  ctrl.getReviewsSummary);
router.get('/reviews/testimonials', ctrl.getFeaturedTestimonials);
router.get('/:slug/variations', ctrl.getProductVariations);
router.get('/:slug/related',    ctrl.getRelated);
router.get('/:slug/reviews',    ctrl.getProductReviews);

// Protected Verified Buyer review routes
router.get('/:slug/reviews/can-review', protect, ctrl.checkReviewEligibility);
router.post('/:slug/reviews',            protect, handleReviewMedia, ctrl.addProductReview);

router.get('/:slug',            ctrl.getProduct);

module.exports = router;

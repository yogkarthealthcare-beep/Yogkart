/**
 * Planned Slug Redirect Map (Non-destructive — awaits DB slug migration confirmation)
 * Enables HTTP 301 on /p/:slug & /share/products/:slug and redirectToSlug hints on /api/products/:slug
 */
const SLUG_REDIRECT_MAP = {
  'pure-tulsi-jap-mala-yogkart-108-1-beads-natural-wood-meditation-prayer-necklace-with-red-tassel-set-of-2-jap-mala-1779619803325':
    'pure-tulsi-jap-mala-108-beads-set-of-2',
  'digital-finger-counter-counter-for-chanting-mantra-tally-counter-jaap-counter-jaap-mala-counter-mala-jaap-counter-for-naam-jaap-mantra-jap-jaap-counter-machine-1779621590751':
    'digital-mantra-jaap-tally-counter',
  'tulsi-jap-mala-for-meditation-and-japa-108-beads-sacred-hindu-prayer-rosary-with-red-tassel-spiritual-necklace-for-puja-chanting-yoga-mindfulness-set-of-2-jap-mala-1779633621996':
    'tulsi-wood-jap-mala-108-beads-pair',
  'karungali-rudraksha-mala-54-1-beads-8mm-with-karungali-bracelet-combo-lab-tested-ebony-wood-rudraksha-silver-capped-mala-for-meditation-pooja-men-women-1779633970105':
    'karungali-rudraksha-mala-bracelet-combo',
  'yogkart-neem-wood-sampoo-comb-2':
    'yogkart-neem-wood-shampoo-comb',
  'yogkart-bamboo-thoth-brush-9':
    'yogkart-bamboo-toothbrush-single',
  'natural-kesar-haldi-shop-26':
    'natural-kesar-haldi-handmade-soap',
  'natural-lavender-bar-shop-27':
    'natural-lavender-handmade-soap',
  'natural-multani-mitti-shop-29':
    'natural-multani-mitti-handmade-soap',
  'natural-goat-milk-shop-30':
    'natural-goat-milk-handmade-soap'
};

function resolveRedirectSlug(slug) {
  if (!slug) return null;
  const clean = String(slug).trim();
  return Object.prototype.hasOwnProperty.call(SLUG_REDIRECT_MAP, clean)
    ? SLUG_REDIRECT_MAP[clean]
    : null;
}

module.exports = {
  SLUG_REDIRECT_MAP,
  resolveRedirectSlug
};

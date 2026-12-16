const path = require('path');
const fs = require('fs');
const { execFile } = require('child_process');
const { query } = require('../config/database');
const { success, notFound, error, paginated } = require('../utils/response');
const { ensureDatabaseSchema } = require('../services/schema.service');
const { BESTSELLER_JOIN, BADGE_SELECT_EXPRESSION } = require('../services/badge.service');
const { buildFileUrl, ensureDualStorageCopy } = require('./upload.controller');
const { resolveRedirectSlug } = require('../config/slugRedirects');

let sharp;
try {
  sharp = require('sharp');
} catch (sharpLoadErr) {
  console.warn('⚠️ Sharp module not loaded:', sharpLoadErr.message);
}

/**
 * Compresses an image to WebP format and removes original to save disk space
 */
const compressReviewImageToWebp = async (file) => {
  try {
    if (!sharp) return file;
    const originalPath = file.path;
    const dir = path.dirname(originalPath);
    const parsed = path.parse(file.filename);
    const webpFilename = `${parsed.name}.webp`;
    const webpPath = path.join(dir, webpFilename);

    // If it's already a webp file, optimize it in place via buffer
    if (parsed.ext.toLowerCase() === '.webp') {
      const buffer = await sharp(originalPath)
        .resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 80, effort: 4 })
        .toBuffer();
      fs.writeFileSync(originalPath, buffer);
      return file;
    }

    // Convert non-webp to webp
    await sharp(originalPath)
      .resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 80, effort: 4 })
      .toFile(webpPath);

    // Remove the old uncompressed file (png/jpg) to save disk space
    if (originalPath !== webpPath && fs.existsSync(originalPath)) {
      try {
        fs.unlinkSync(originalPath);
      } catch (e) {}
    }

    file.path = webpPath;
    file.filename = webpFilename;
    file.mimetype = 'image/webp';
    return file;
  } catch (err) {
    console.warn('⚠️ compressReviewImageToWebp error:', err.message);
    return file;
  }
};

/**
 * Compresses review video using ffmpeg (H.264 CRF 28, faststart)
 */
const compressReviewVideo = async (file) => {
  return new Promise((resolve) => {
    try {
      const originalPath = file.path;
      const dir = path.dirname(originalPath);
      const parsed = path.parse(file.filename);
      const compressedFilename = `yogkart-compressed-${parsed.name}.mp4`;
      const compressedPath = path.join(dir, compressedFilename);

      const ffmpegArgs = [
        '-y',
        '-i', originalPath,
        '-vf', "scale='min(1280,iw)':-2",
        '-vcodec', 'libx264',
        '-crf', '28',
        '-preset', 'fast',
        '-acodec', 'aac',
        '-b:a', '128k',
        '-movflags', '+faststart',
        compressedPath
      ];

      execFile('ffmpeg', ffmpegArgs, { timeout: 120000 }, (err) => {
        if (err) {
          console.warn('⚠️ ffmpeg video compression warning, fallback to original:', err.message);
          return resolve(file);
        }

        if (fs.existsSync(compressedPath) && fs.statSync(compressedPath).size > 0) {
          // Remove original uncompressed heavy video file
          if (originalPath !== compressedPath && fs.existsSync(originalPath)) {
            try {
              fs.unlinkSync(originalPath);
            } catch (e) {}
          }
          file.path = compressedPath;
          file.filename = compressedFilename;
          file.mimetype = 'video/mp4';
          return resolve(file);
        }

        resolve(file);
      });
    } catch (err) {
      console.warn('⚠️ compressReviewVideo exception:', err.message);
      resolve(file);
    }
  });
};

// Product fields to always select
const PRODUCT_FIELDS = `
  p.id, p.name, p.slug, p.is_active, p.category_id AS category, c.name AS category_name, p.subcategory, p.brand,
  p.price, p.original_price, p.discount, p.rating, p.review_count, p.stock,
  p.images, p.thumbnail, p.description, p.key_benefits,
  p.ingredients, p.dosage, p.side_effects,
  p.is_featured,
  (CASE WHEN (p.is_active = TRUE AND p.created_at >= (NOW() - INTERVAL '30 days')) THEN TRUE ELSE FALSE END) AS is_new,
  p.show_on_home, p.home_order,
  (CASE WHEN cb.product_id IS NOT NULL THEN TRUE ELSE FALSE END) AS is_best_seller,
  p.tags,
  p.prescription, p.manufacturer, p.country_of_origin, p.pack_size,
  p.how_to_use, p.ingredients_list, p.specifications, p.precautions,
  p.seo_title, p.meta_description, p.meta_keywords, p.canonical_url,
  p.short_description, p.seo_description, p.product_highlights,
  p.image_alt_text, p.faq_json, p.schema_json, p.seo_score,
  COALESCE(p.variation_ids, '{}') AS variation_ids,
  p.created_at, p.updated_at,
  ${BADGE_SELECT_EXPRESSION}
`;

const FALLBACK_PRODUCT_FIELDS = `
  p.id, p.name, p.slug, p.is_active, p.category_id AS category, c.name AS category_name, p.brand,
  p.price, p.original_price, p.discount, p.rating, p.review_count, p.stock,
  p.images, p.thumbnail, p.description,
  p.is_featured,
  (CASE WHEN (p.is_active = TRUE AND p.created_at >= (NOW() - INTERVAL '30 days')) THEN TRUE ELSE FALSE END) AS is_new,
  p.show_on_home, p.home_order,
  (CASE WHEN cb.product_id IS NOT NULL THEN TRUE ELSE FALSE END) AS is_best_seller,
  p.tags,
  p.created_at, p.updated_at,
  ${BADGE_SELECT_EXPRESSION}
`;

const ACTIVE_CATEGORY_JOIN = 'LEFT JOIN categories c ON c.id = p.category_id';
const ACTIVE_CATEGORY_CONDITION = '(p.category_id IS NULL OR c.is_active = TRUE)';
const REGULATED_CATEGORY_TERMS = [
  'medicine',
  'medicines',
  'prescription',
  'ayurvedic',
  'tablet',
  'tablets',
  'capsule',
  'capsules',
  'syrup',
  'syrups',
  'powder',
  'powders',
  'food',
  'foods',
  'grocery',
  'groceries',
  'supplement',
  'supplements',
  'vitamin',
  'vitamins',
  'nutrition',
  'protein',
  'drink',
  'drinks',
  'juice',
  'juices',
  'superfood',
  'superfoods',
  'pharmacy',
  'pharma',
  'diabetes',
  'diabetic',
  'first-aid',
  'medical'
];
const REGULATED_CATEGORY_PATTERN = `(^|[-_\\s&/])(${REGULATED_CATEGORY_TERMS.join('|')})([-_\\s&/]|$)`;
const PUBLIC_CATEGORY_CONDITION = `(
  p.category_id IS NULL OR (
    COALESCE(c.id, '') !~* '${REGULATED_CATEGORY_PATTERN}'
    AND COALESCE(c.name, '') !~* '${REGULATED_CATEGORY_PATTERN}'
  )
)`;
const PUBLIC_CATEGORY_FIELDS_CONDITION = `(
  COALESCE(c.id, '') !~* '${REGULATED_CATEGORY_PATTERN}'
  AND COALESCE(c.name, '') !~* '${REGULATED_CATEGORY_PATTERN}'
)`;

// ── GET /api/products ──────────────────────────────────
const getProducts = async (req, res) => {
  try {
    const {
      category, search, sort = 'relevance',
      page = 1, limit = 12,
      min_price, max_price, min_rating,
      featured, new: isNew, bestseller,
      ids,
    } = req.query;

    const conditions = ['p.is_active = TRUE', ACTIVE_CATEGORY_CONDITION, PUBLIC_CATEGORY_CONDITION];
    const params = [];
    let paramIdx = 1;

    // Filter by specific product IDs (e.g. for recently viewed products validation)
    if (ids !== undefined && String(ids).trim()) {
      const idList = String(ids).split(',').map(s => parseInt(s.trim(), 10)).filter(n => Number.isInteger(n) && n > 0);
      if (idList.length > 0) {
        conditions.push(`p.id = ANY($${paramIdx++}::int[])`);
        params.push(idList);
      } else {
        conditions.push('1 = 0');
      }
    }

    if (category) {
      conditions.push(`p.category_id = $${paramIdx++}`);
      params.push(category);
    }

    if (min_price) {
      conditions.push(`p.price >= $${paramIdx++}`);
      params.push(parseFloat(min_price));
    }

    if (max_price) {
      conditions.push(`p.price <= $${paramIdx++}`);
      params.push(parseFloat(max_price));
    }

    if (min_rating) {
      conditions.push(`p.rating >= $${paramIdx++}`);
      params.push(parseFloat(min_rating));
    }

    if (featured === 'true') {
      conditions.push('p.is_featured = TRUE');
    }

    if (isNew === 'true') {
      conditions.push("p.created_at >= (NOW() - INTERVAL '6 months')");
    }

    if (bestseller === 'true') {
      conditions.push("cb.product_id IS NOT NULL AND p.created_at < (NOW() - INTERVAL '6 months')");
    }

    // ── Smart & Fast Multi-Field Search (Name, Brand, Category, Tags, Price) ──
    let searchRank = '';
    if (search && String(search).trim()) {
      const rawSearch = String(search).trim();

      // 1. Detect price intents (e.g. "under 500", "below 300", "above 200", pure number "499")
      const underMatch = rawSearch.match(/(?:under|below|less than|upto|<=?)\s*₹?\s*(\d+(?:\.\d+)?)/i);
      const aboveMatch = rawSearch.match(/(?:above|more than|greater than|>=?)\s*₹?\s*(\d+(?:\.\d+)?)/i);
      const pureNumberMatch = rawSearch.match(/^\s*(?:₹|rs\.?|inr)?\s*(\d+(?:\.\d+)?)\s*(?:rs\.?|inr)?\s*$/i);
      const numberInQuery = rawSearch.match(/(?:₹|rs\.?|price)?\s*(\d+(?:\.\d+)?)/i);

      let priceClause = null;
      let textToSearch = rawSearch;

      if (underMatch) {
        const val = parseFloat(underMatch[1]);
        priceClause = `p.price <= ${val}`;
        textToSearch = textToSearch.replace(underMatch[0], '').trim();
      } else if (aboveMatch) {
        const val = parseFloat(aboveMatch[1]);
        priceClause = `p.price >= ${val}`;
        textToSearch = textToSearch.replace(aboveMatch[0], '').trim();
      } else if (pureNumberMatch) {
        const val = parseFloat(pureNumberMatch[1]);
        if (val >= 30) {
          priceClause = `(
            p.price = ${val}
            OR ROUND(p.price) = ${Math.round(val)}
            OR p.original_price = ${val}
            OR ROUND(p.original_price) = ${Math.round(val)}
            OR p.price BETWEEN ${val * 0.85} AND ${val * 1.15}
          )`;
          textToSearch = '';
        } else {
          priceClause = `(
            p.name ILIKE '%${val}%'
            OR CAST(ROUND(p.price) AS TEXT) ILIKE '${val}%'
            OR CAST(ROUND(p.price) AS TEXT) ILIKE '%${val}%'
          )`;
          textToSearch = '';
        }
      } else if (numberInQuery && numberInQuery[1] && parseFloat(numberInQuery[1]) >= 30) {
        const val = parseFloat(numberInQuery[1]);
        priceClause = `(
          p.price = ${val}
          OR ROUND(p.price) = ${Math.round(val)}
          OR p.price BETWEEN ${val * 0.85} AND ${val * 1.15}
        )`;
        textToSearch = textToSearch.replace(numberInQuery[0], '').trim();
      }

      // 2. Tokenize text query words
      const words = textToSearch
        .replace(/[^\w\s-]/g, ' ')
        .split(/\s+/)
        .map(w => w.trim())
        .filter(w => w.length > 0 && !['and', 'the', 'for', 'with', 'in', 'of', 'to'].includes(w.toLowerCase()));

      const searchClauses = [];
      if (priceClause) {
        searchClauses.push(priceClause);
      }

      if (words.length > 0) {
        for (const word of words) {
          const wIdx = paramIdx++;
          params.push(`%${word}%`);
          searchClauses.push(`(
            p.name ILIKE $${wIdx}
            OR p.brand ILIKE $${wIdx}
            OR c.name ILIKE $${wIdx}
            OR p.subcategory ILIKE $${wIdx}
            OR ARRAY_TO_STRING(p.tags, ' ') ILIKE $${wIdx}
            OR p.short_description ILIKE $${wIdx}
            OR CAST(ROUND(p.price) AS TEXT) ILIKE $${wIdx}
          )`);
        }
      }

      if (searchClauses.length > 0) {
        conditions.push(`(${searchClauses.join(' AND ')})`);
      }

      // 3. Relevance ranking calculation (inlined safe string to keep WHERE/COUNT params aligned)
      const safeSearch = rawSearch.replace(/'/g, "''");
      searchRank = `, (
        CASE
          WHEN LOWER(p.name) = LOWER('${safeSearch}') THEN 600
          WHEN p.name ILIKE '${safeSearch}%' THEN 400
          WHEN p.name ILIKE '%${safeSearch}%' THEN 250
          WHEN CAST(ROUND(p.price) AS TEXT) ILIKE '${safeSearch}%' THEN 200
          WHEN c.name ILIKE '%${safeSearch}%' THEN 150
          WHEN ARRAY_TO_STRING(p.tags, ' ') ILIKE '%${safeSearch}%' THEN 120
          WHEN p.brand ILIKE '%${safeSearch}%' THEN 100
          ELSE 40
        END + (CASE WHEN p.is_featured THEN 20 ELSE 0 END) + COALESCE(p.review_count, 0)
      ) AS rank`;
    }

    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';

    const sortMap = {
      'price-asc':  'p.price ASC',
      'price-desc': 'p.price DESC',
      'rating':     'p.rating DESC',
      'newest':     'p.created_at DESC',
      'popular':    'p.review_count DESC',
      'relevance':  search ? 'rank DESC' : 'p.is_featured DESC, p.review_count DESC',
    };
    const orderBy = sortMap[sort] || sortMap['relevance'];

    // Paginated results
    const offset = (parseInt(page) - 1) * parseInt(limit);
    const queryParams = [...params, parseInt(limit), offset];

    let total = 0;
    let result = { rows: [] };

    try {
      // Count
      const countResult = await query(
        `SELECT COUNT(*) FROM products p ${ACTIVE_CATEGORY_JOIN} ${BESTSELLER_JOIN} ${where}`, params
      );
      total = parseInt(countResult.rows[0]?.count || 0);

      result = await query(
        `SELECT ${PRODUCT_FIELDS} ${searchRank}
         FROM products p
         ${ACTIVE_CATEGORY_JOIN}
         ${BESTSELLER_JOIN}
         ${where}
         ORDER BY ${orderBy}
         LIMIT $${paramIdx} OFFSET $${paramIdx + 1}`,
        queryParams
      );
    } catch (queryErr) {
      console.warn('getProducts primary query error, applying schema fix and safe fallback:', queryErr.message);
      ensureDatabaseSchema().catch(() => {});
      try {
        const fallbackCount = await query(`SELECT COUNT(*) FROM products WHERE is_active = TRUE`, []);
        total = parseInt(fallbackCount.rows[0]?.count || 0);
        result = await query(
          `SELECT ${FALLBACK_PRODUCT_FIELDS}
           FROM products p
           ${ACTIVE_CATEGORY_JOIN}
           ${BESTSELLER_JOIN}
           WHERE p.is_active = TRUE
           ORDER BY p.id DESC
           LIMIT $1 OFFSET $2`,
          [parseInt(limit), offset]
        );
      } catch (fatalErr) {
        console.error('getProducts fallback error:', fatalErr);
        return error(res, `Failed to fetch products: ${fatalErr.message}`);
      }
    }

    return paginated(res, result.rows, total, page, limit);
  } catch (err) {
    console.error('getProducts fatal error:', err);
    return error(res, `Failed to fetch products: ${err.message}`);
  }
};

const getProduct = async (req, res) => {
  try {
    let result;
    try {
      result = await query(
        `SELECT ${PRODUCT_FIELDS} FROM products p
         ${ACTIVE_CATEGORY_JOIN}
         ${BESTSELLER_JOIN}
         WHERE p.slug = $1 AND p.is_active = TRUE AND ${ACTIVE_CATEGORY_CONDITION} AND ${PUBLIC_CATEGORY_CONDITION}`,
        [req.params.slug]
      );
    } catch (queryErr) {
      console.warn('getProduct primary query error, fallback:', queryErr.message);
      await ensureDatabaseSchema();
      result = await query(
        `SELECT ${FALLBACK_PRODUCT_FIELDS} FROM products p
         ${ACTIVE_CATEGORY_JOIN}
         ${BESTSELLER_JOIN}
         WHERE p.slug = $1 AND p.is_active = TRUE AND ${ACTIVE_CATEGORY_CONDITION} AND ${PUBLIC_CATEGORY_CONDITION}`,
        [req.params.slug]
      );
    }
    if (result.rows.length === 0) {
      const redirectedSlug = resolveRedirectSlug(req.params.slug);
      if (redirectedSlug) {
        return success(res, { redirectToSlug: redirectedSlug });
      }
      return notFound(res, 'Product not found');
    }

    const product = result.rows[0];

    // Fetch product variants if available
    try {
      const variantsRes = await query(
        `SELECT id, sku, attribute_name, attribute_value, price, stock_qty, is_active
         FROM product_variants
         WHERE product_id = $1 AND is_active = TRUE
         ORDER BY price ASC`,
        [product.id]
      );
      product.variants = variantsRes.rows;
    } catch {
      product.variants = [];
    }

    // Fetch linked product variations (from variation_ids or parent reverse lookup)
    try {
      let varIds = Array.isArray(product.variation_ids) ? product.variation_ids : [];
      if (typeof varIds === 'string') {
        try { varIds = JSON.parse(varIds); } catch { varIds = []; }
      }
      const cleanVarIds = varIds.map(Number).filter(id => Number.isInteger(id) && id > 0 && id !== Number(product.id));

      if (cleanVarIds.length > 0) {
        const varsResult = await query(
          `SELECT p.id, p.name, p.slug, p.thumbnail, p.images, p.brand, p.price, p.original_price, p.discount, p.stock, p.is_active, p.category_id, c.name AS category_name
           FROM products p
           LEFT JOIN categories c ON c.id = p.category_id
           WHERE p.id = ANY($1::int[]) AND p.is_active = TRUE`,
          [cleanVarIds]
        );
        const map = new Map(varsResult.rows.map(r => [Number(r.id), r]));
        product.linked_variations = cleanVarIds.map(id => map.get(id)).filter(Boolean);
      } else {
        // Reverse lookup: check if current product is inside any parent product's variation_ids
        const parentResult = await query(
          `SELECT p.id, p.name, p.slug, p.thumbnail, p.images, p.brand, p.price, p.original_price, p.discount, p.stock, p.is_active, p.category_id, p.variation_ids, c.name AS category_name
           FROM products p
           LEFT JOIN categories c ON c.id = p.category_id
           WHERE $1 = ANY(p.variation_ids) AND p.is_active = TRUE
           LIMIT 1`,
          [Number(product.id)]
        );
        if (parentResult.rows.length > 0) {
          const parent = parentResult.rows[0];
          const siblingIds = (parent.variation_ids || [])
            .map(Number)
            .filter(id => Number.isInteger(id) && id > 0 && id !== Number(product.id));
          const allRelatedIds = [Number(parent.id), ...siblingIds];
          const siblingsResult = await query(
            `SELECT p.id, p.name, p.slug, p.thumbnail, p.images, p.brand, p.price, p.original_price, p.discount, p.stock, p.is_active, p.category_id, c.name AS category_name
             FROM products p
             LEFT JOIN categories c ON c.id = p.category_id
             WHERE p.id = ANY($1::int[]) AND p.is_active = TRUE`,
            [allRelatedIds]
          );
          const map = new Map(siblingsResult.rows.map(r => [Number(r.id), r]));
          product.linked_variations = allRelatedIds.map(id => map.get(id)).filter(Boolean);
        } else {
          product.linked_variations = [];
        }
      }
    } catch (varErr) {
      console.warn('Error fetching linked_variations:', varErr.message);
      product.linked_variations = [];
    }

    return success(res, { product });
  } catch (err) {
    return error(res, 'Failed to fetch product');
  }
};

// ── GET /api/products/:slug/related ───────────────────
const getRelated = async (req, res) => {
  try {
    const product = await query(
      `SELECT p.id, p.category_id
       FROM products p
       ${ACTIVE_CATEGORY_JOIN}
       WHERE p.slug = $1 AND p.is_active = TRUE AND ${ACTIVE_CATEGORY_CONDITION} AND ${PUBLIC_CATEGORY_CONDITION}`,
      [req.params.slug]
    );
    if (product.rows.length === 0) return notFound(res, 'Product not found');

    const { id, category_id } = product.rows[0];
    let result;
    try {
      result = await query(
        `SELECT ${PRODUCT_FIELDS} FROM products p
         ${ACTIVE_CATEGORY_JOIN}
         ${BESTSELLER_JOIN}
         WHERE p.category_id = $1 AND p.id != $2 AND p.is_active = TRUE AND ${ACTIVE_CATEGORY_CONDITION} AND ${PUBLIC_CATEGORY_CONDITION}
         ORDER BY p.rating DESC LIMIT 6`,
        [category_id, id]
      );
    } catch {
      result = await query(
        `SELECT ${FALLBACK_PRODUCT_FIELDS} FROM products p
         ${ACTIVE_CATEGORY_JOIN}
         ${BESTSELLER_JOIN}
         WHERE p.category_id = $1 AND p.id != $2 AND p.is_active = TRUE AND ${ACTIVE_CATEGORY_CONDITION} AND ${PUBLIC_CATEGORY_CONDITION}
         ORDER BY p.rating DESC LIMIT 6`,
        [category_id, id]
      );
    }
    return success(res, { products: result.rows });
  } catch (err) {
    return error(res, 'Failed to fetch related products');
  }
};

// ── GET /api/categories ────────────────────────────────
const getCategories = async (req, res) => {
  try {
    const result = await query(
      `SELECT c.*, 
              COALESCE(c.image, c.image_path, (
                SELECT p2.thumbnail 
                FROM products p2 
                WHERE p2.category_id = c.id AND p2.is_active = TRUE AND p2.thumbnail IS NOT NULL AND p2.thumbnail <> '' 
                ORDER BY p2.created_at DESC LIMIT 1
              )) AS image,
              COUNT(p.id)::int AS count
       FROM categories c
       LEFT JOIN products p ON p.category_id = c.id AND p.is_active = TRUE
       WHERE c.is_active = TRUE AND ${PUBLIC_CATEGORY_FIELDS_CONDITION}
       GROUP BY c.id
       HAVING COUNT(p.id) > 0
       ORDER BY c.sort_order`,
      []
    );
    return success(res, { categories: result.rows });
  } catch (err) {
    return error(res, 'Failed to fetch categories');
  }
};

// ── GET /api/products/featured ─────────────────────────
const getFeatured = async (req, res) => {
  try {
    let result;
    try {
      result = await query(
        `SELECT ${PRODUCT_FIELDS} FROM products p
         ${ACTIVE_CATEGORY_JOIN}
         ${BESTSELLER_JOIN}
         WHERE p.is_featured = TRUE AND p.is_active = TRUE AND ${ACTIVE_CATEGORY_CONDITION} AND ${PUBLIC_CATEGORY_CONDITION}
         ORDER BY p.review_count DESC LIMIT 8`,
        []
      );

      if (result.rows.length === 0) {
        result = await query(
          `SELECT ${PRODUCT_FIELDS} FROM products p
           ${ACTIVE_CATEGORY_JOIN}
           ${BESTSELLER_JOIN}
           WHERE p.is_active = TRUE AND ${ACTIVE_CATEGORY_CONDITION} AND ${PUBLIC_CATEGORY_CONDITION}
           ORDER BY p.review_count DESC, p.created_at DESC
           LIMIT 8`,
          []
        );
      }
    } catch (queryErr) {
      console.warn('Featured query error, applying schema fix and fallback:', queryErr.message);
      await ensureDatabaseSchema();
      result = await query(
        `SELECT ${FALLBACK_PRODUCT_FIELDS} FROM products p
         ${ACTIVE_CATEGORY_JOIN}
         ${BESTSELLER_JOIN}
         WHERE p.is_active = TRUE AND ${ACTIVE_CATEGORY_CONDITION} AND ${PUBLIC_CATEGORY_CONDITION}
         ORDER BY p.created_at DESC
         LIMIT 8`,
        []
      );
    }

    return success(res, result.rows);
  } catch (err) {
    console.error('Featured error:', err);
    return error(res, 'Failed to fetch featured products');
  }
};

// ── GET /api/products/bestsellers ──────────────────────
const getBestSellers = async (req, res) => {
  try {
    let result;
    try {
      result = await query(
        `SELECT ${PRODUCT_FIELDS} FROM products p
         ${ACTIVE_CATEGORY_JOIN}
         ${BESTSELLER_JOIN}
         WHERE cb.product_id IS NOT NULL AND p.is_active = TRUE AND ${ACTIVE_CATEGORY_CONDITION} AND ${PUBLIC_CATEGORY_CONDITION}
         ORDER BY cb.total_orders DESC, p.review_count DESC LIMIT 8`,
        []
      );

      if (result.rows.length === 0) {
        result = await query(
          `SELECT ${PRODUCT_FIELDS} FROM products p
           ${ACTIVE_CATEGORY_JOIN}
           ${BESTSELLER_JOIN}
           WHERE p.is_active = TRUE AND ${ACTIVE_CATEGORY_CONDITION} AND ${PUBLIC_CATEGORY_CONDITION}
           ORDER BY p.review_count DESC, p.rating DESC
           LIMIT 8`,
          []
        );
      }
    } catch (queryErr) {
      console.warn('Bestsellers query error, applying schema fix and fallback:', queryErr.message);
      await ensureDatabaseSchema();
      result = await query(
        `SELECT ${FALLBACK_PRODUCT_FIELDS} FROM products p
         ${ACTIVE_CATEGORY_JOIN}
         ${BESTSELLER_JOIN}
         WHERE p.is_active = TRUE AND ${ACTIVE_CATEGORY_CONDITION} AND ${PUBLIC_CATEGORY_CONDITION}
         ORDER BY p.created_at DESC
         LIMIT 8`,
        []
      );
    }

    return success(res, result.rows);
  } catch (err) {
    console.error('Bestsellers error:', err);
    return error(res, 'Failed to fetch bestsellers');
  }
};

// ── GET /api/products/homepage ─────────────────────────
// Curation via show_on_home = true and home_order ASC (Task 2.9)
const getHomepageProducts = async (req, res) => {
  try {
    const limit = Math.max(1, parseInt(req.query.limit) || 8);

    const curatedRes = await query(
      `SELECT ${PRODUCT_FIELDS}
       FROM products p
       ${ACTIVE_CATEGORY_JOIN}
       ${BESTSELLER_JOIN}
       WHERE p.is_active = TRUE
         AND p.show_on_home = TRUE
         AND (p.stock > 0 OR p.stock IS NULL)
         AND ${ACTIVE_CATEGORY_CONDITION}
         AND ${PUBLIC_CATEGORY_CONDITION}
       ORDER BY p.home_order ASC, p.name ASC`
    );

    const allCurated = curatedRes.rows;
    const featured = allCurated.slice(0, limit);
        let trending = allCurated.slice(limit, limit * 2);

    const usedIds = new Set([...featured.map(x => x.id), ...trending.map(x => x.id)]);

    // If trending needs more items, pull from active public products
    if (trending.length < limit) {
      const fallbackTrendingRes = await query(
        `SELECT ${PRODUCT_FIELDS}
         FROM products p
         ${ACTIVE_CATEGORY_JOIN}
         ${BESTSELLER_JOIN}
         WHERE p.is_active = TRUE
           AND (p.stock > 0 OR p.stock IS NULL)
           AND ${ACTIVE_CATEGORY_CONDITION}
           AND ${PUBLIC_CATEGORY_CONDITION}
           ${usedIds.size > 0 ? `AND p.id NOT IN (${Array.from(usedIds).join(',')})` : ''}
         ORDER BY p.review_count DESC, p.created_at DESC
         LIMIT ${limit - trending.length}`
      );
      for (const row of fallbackTrendingRes.rows) {
        trending.push(row);
        usedIds.add(row.id);
      }
    }

    // Deals: pull highest discount products that aren't already displayed
    const dealsRes = await query(
      `SELECT ${PRODUCT_FIELDS}
       FROM products p
       ${ACTIVE_CATEGORY_JOIN}
       ${BESTSELLER_JOIN}
       WHERE p.is_active = TRUE
         AND (p.stock > 0 OR p.stock IS NULL)
         AND ${ACTIVE_CATEGORY_CONDITION}
         AND ${PUBLIC_CATEGORY_CONDITION}
         ${usedIds.size > 0 ? `AND p.id NOT IN (${Array.from(usedIds).join(',')})` : ''}
       ORDER BY COALESCE(p.discount, 0) DESC, p.created_at DESC
       LIMIT ${limit}`
    );
    const deals = dealsRes.rows;

    return success(res, {
      featured,
      trending,
      ourPicks: trending,
      deals
    });
  } catch (err) {
    console.error('getHomepageProducts fatal error:', err);
    return error(res, 'Failed to fetch homepage products');
  }
};

// ── GET /api/products/banners ──────────────────────────
const getBanners = async (req, res) => {
  // Static banners (can be moved to DB later)
  const banners = [
    {
      id: 1,
      title: 'Natural Daily Essentials',
      subtitle: 'Hair care, skin care, and lifestyle accessories',
      cta: 'Shop Now', ctaLink: '/products',
      image: 'https://images.unsplash.com/photo-1596462502278-27bfdc403348?w=1200&q=80',
      bgColor: '#064e3b', badge: 'New Collection',
    },
    {
      id: 2,
      title: 'Neem Wood Grooming',
      subtitle: 'Reusable wooden combs and everyday care accessories',
      cta: 'Explore', ctaLink: '/products?category=wooden-combs',
      image: 'https://images.unsplash.com/photo-1522337360788-8b13dee7a37e?w=1200&q=80',
      bgColor: '#1e3a5f', badge: 'Eco-Friendly',
    },
    {
      id: 3,
      title: 'Beauty Tools for Simple Routines',
      subtitle: 'Reusable, practical, and certification-light essentials',
      cta: 'Discover More', ctaLink: '/products?category=beauty-tools',
      image: 'https://images.unsplash.com/photo-1522335789203-aabd1fc54bc9?w=1200&q=80',
      bgColor: '#3b1f5e', badge: 'Lifestyle Picks',
    },
  ];
  return success(res, { banners });
};

// ── GET /api/products/:slug/variations ─────────────────
const getProductVariations = async (req, res) => {
  try {
    const { slug } = req.params;
    const isId = /^\d+$/.test(slug);
    const whereCond = isId ? 'p.id = $1' : 'p.slug = $1';
    const prodResult = await query(
      `SELECT p.id, p.name, p.slug, p.thumbnail, p.images, p.brand, p.price, p.original_price, p.discount, p.stock, p.is_active, p.category_id, p.variation_ids, c.name AS category_name
       FROM products p
       LEFT JOIN categories c ON c.id = p.category_id
       WHERE ${whereCond} AND p.is_active = TRUE`,
      [slug]
    );
    if (!prodResult.rows.length) return notFound(res, 'Product not found');
    const mainProduct = prodResult.rows[0];

    let varIds = Array.isArray(mainProduct.variation_ids) ? mainProduct.variation_ids : [];
    if (typeof varIds === 'string') {
      try { varIds = JSON.parse(varIds); } catch { varIds = []; }
    }
    const cleanVarIds = varIds.map(Number).filter(id => Number.isInteger(id) && id > 0 && id !== Number(mainProduct.id));

    let allVariationProducts = [mainProduct];
    if (cleanVarIds.length > 0) {
      const varsResult = await query(
        `SELECT p.id, p.name, p.slug, p.thumbnail, p.images, p.brand, p.price, p.original_price, p.discount, p.stock, p.is_active, p.category_id, c.name AS category_name
         FROM products p
         LEFT JOIN categories c ON c.id = p.category_id
         WHERE p.id = ANY($1::int[]) AND p.is_active = TRUE`,
        [cleanVarIds]
      );
      const map = new Map(varsResult.rows.map(r => [Number(r.id), r]));
      cleanVarIds.forEach(id => {
        const item = map.get(id);
        if (item) allVariationProducts.push(item);
      });
    } else {
      // Reverse lookup
      const parentResult = await query(
        `SELECT p.id, p.name, p.slug, p.thumbnail, p.images, p.brand, p.price, p.original_price, p.discount, p.stock, p.is_active, p.category_id, p.variation_ids, c.name AS category_name
         FROM products p
         LEFT JOIN categories c ON c.id = p.category_id
         WHERE $1 = ANY(p.variation_ids) AND p.is_active = TRUE
         LIMIT 1`,
        [Number(mainProduct.id)]
      );
      if (parentResult.rows.length > 0) {
        const parent = parentResult.rows[0];
        const siblingIds = (parent.variation_ids || [])
          .map(Number)
          .filter(id => Number.isInteger(id) && id > 0 && id !== Number(mainProduct.id));
        const allRelatedIds = [Number(parent.id), ...siblingIds];
        const siblingsResult = await query(
          `SELECT p.id, p.name, p.slug, p.thumbnail, p.images, p.brand, p.price, p.original_price, p.discount, p.stock, p.is_active, p.category_id, c.name AS category_name
           FROM products p
           LEFT JOIN categories c ON c.id = p.category_id
           WHERE p.id = ANY($1::int[]) AND p.is_active = TRUE`,
          [allRelatedIds]
        );
        const map = new Map(siblingsResult.rows.map(r => [Number(r.id), r]));
        allVariationProducts = [parent];
        siblingIds.forEach(id => {
          const item = map.get(id);
          if (item) allVariationProducts.push(item);
        });
        if (!allVariationProducts.some(p => p.id === mainProduct.id)) {
          allVariationProducts.push(mainProduct);
        }
      }
    }

    return success(res, {
      main_product: mainProduct,
      variations: allVariationProducts
    });
  } catch (err) {
    console.error('getProductVariations public error:', err);
    return error(res, 'Failed to fetch product variations');
  }
};

// ── GET /api/products/:slug/reviews ────────────────────────
const getProductReviews = async (req, res) => {
  try {
    const { slug } = req.params;
    await ensureDatabaseSchema();

    let productId = parseInt(slug, 10);
    if (isNaN(productId)) {
      const prodRes = await query('SELECT id, rating, review_count FROM products WHERE slug = $1 LIMIT 1', [slug]);
      if (!prodRes.rows.length) return notFound(res, 'Product not found');
      productId = prodRes.rows[0].id;
    }

    const reviewsRes = await query(
      `SELECT pr.id, pr.product_id, pr.user_id, pr.user_name, pr.rating, pr.title, pr.comment,
              pr.images, pr.video_url, pr.is_verified_buyer, pr.created_at,
              u.avatar AS user_avatar
       FROM product_reviews pr
       LEFT JOIN users u ON u.id::text = pr.user_id::text
       WHERE pr.product_id = $1 AND pr.is_approved = TRUE
       ORDER BY pr.created_at DESC`,
      [productId]
    );

    const reviews = reviewsRes.rows.map(r => ({
      ...r,
      images: Array.isArray(r.images)
        ? r.images
        : (typeof r.images === 'string' ? JSON.parse(r.images || '[]') : (r.images ? [r.images] : [])),
      video_url: r.video_url || null,
      videoUrl: r.video_url || null,
      user_avatar: r.user_avatar || null,
      userAvatar: r.user_avatar || null
    }));
    const totalReviews = reviews.length;
    const avgRating = totalReviews > 0
      ? (reviews.reduce((acc, r) => acc + Number(r.rating || 0), 0) / totalReviews)
      : 0;

    const distribution = [5, 4, 3, 2, 1].map(stars => {
      const count = reviews.filter(r => Number(r.rating) === stars).length;
      const percentage = totalReviews > 0 ? Math.round((count / totalReviews) * 100) : 0;
      return { stars, count, percentage };
    });

    return success(res, {
      productId,
      averageRating: parseFloat(avgRating.toFixed(1)),
      totalReviews,
      distribution,
      reviews
    });
  } catch (err) {
    console.error('getProductReviews error:', err);
    return error(res, 'Failed to fetch product reviews');
  }
};

// ── GET /api/products/:slug/reviews/can-review ──────────────
const checkReviewEligibility = async (req, res) => {
  try {
    const { slug } = req.params;
    const user = req.user;

    if (!user || !user.id) {
      return success(res, {
        canReview: false,
        isLoggedIn: false,
        hasPurchased: false,
        reason: 'not_logged_in',
        message: 'Please log in to write a review'
      });
    }

    await ensureDatabaseSchema();

    let productId = parseInt(slug, 10);
    if (isNaN(productId)) {
      const prodRes = await query('SELECT id FROM products WHERE slug = $1 LIMIT 1', [slug]);
      if (!prodRes.rows.length) return notFound(res, 'Product not found');
      productId = prodRes.rows[0].id;
    }

    // Check if user purchased this product in any valid order
    const purchaseCheck = await query(
      `SELECT o.id, o.status, o.created_at
       FROM orders o
       JOIN order_items oi ON oi.order_id = o.id
       WHERE oi.product_id = $1
         AND (
           o.user_id::text = $2::text
           OR (o.customer_email IS NOT NULL AND LOWER(o.customer_email) = LOWER($3))
           OR (o.address_phone IS NOT NULL AND o.address_phone = $4)
         )
         AND o.status NOT IN ('cancelled', 'refunded', 'failed')
       ORDER BY o.created_at DESC
       LIMIT 1`,
      [productId, String(user.id), user.email || '', user.phone || '']
    );

    const hasPurchased = purchaseCheck.rows.length > 0;

    // Check if already reviewed
    const reviewRes = await query(
      `SELECT id, rating, title, comment, images, video_url, created_at
       FROM product_reviews
       WHERE product_id = $1 AND user_id = $2
       LIMIT 1`,
      [productId, String(user.id)]
    );

    const alreadyReviewed = reviewRes.rows.length > 0;
    const existingReview = alreadyReviewed ? {
      ...reviewRes.rows[0],
      images: Array.isArray(reviewRes.rows[0].images)
        ? reviewRes.rows[0].images
        : (typeof reviewRes.rows[0].images === 'string' ? JSON.parse(reviewRes.rows[0].images || '[]') : []),
      video_url: reviewRes.rows[0].video_url || null,
      videoUrl: reviewRes.rows[0].video_url || null
    } : null;

    return success(res, {
      canReview: hasPurchased,
      isLoggedIn: true,
      hasPurchased,
      alreadyReviewed,
      existingReview,
      userName: user.name || '',
      message: hasPurchased
        ? (alreadyReviewed ? 'You have already reviewed this product. You can update your review.' : 'Verified Buyer: You can write a review.')
        : 'Only customers who have ordered this product can write a review.'
    });
  } catch (err) {
    console.error('checkReviewEligibility error:', err);
    return error(res, 'Failed to check review eligibility');
  }
};

// ── POST /api/products/:slug/reviews ───────────────────────
const addProductReview = async (req, res) => {
  try {
    const { slug } = req.params;
    const user = req.user;

    // 1. Authentication check
    if (!user || !user.id) {
      return error(res, 'Please log in to submit a review', 401);
    }

    const { rating, comment, title } = req.body;
    const userName = req.body.userName || user.name || 'Verified Customer';

    if (!rating || !comment) {
      return error(res, 'Rating (1-5) and review comment are required', 400);
    }

    const numRating = Math.max(1, Math.min(5, parseInt(rating, 10)));
    await ensureDatabaseSchema();

    let productId = parseInt(slug, 10);
    if (isNaN(productId)) {
      const prodRes = await query('SELECT id FROM products WHERE slug = $1 LIMIT 1', [slug]);
      if (!prodRes.rows.length) return notFound(res, 'Product not found');
      productId = prodRes.rows[0].id;
    }

    // 2. Verified Buyer Check (User must have ordered this product)
    const purchaseCheck = await query(
      `SELECT o.id, o.status, o.created_at
       FROM orders o
       JOIN order_items oi ON oi.order_id = o.id
       WHERE oi.product_id = $1
         AND (
           o.user_id::text = $2::text
           OR (o.customer_email IS NOT NULL AND LOWER(o.customer_email) = LOWER($3))
           OR (o.address_phone IS NOT NULL AND o.address_phone = $4)
         )
         AND o.status NOT IN ('cancelled', 'refunded', 'failed')
       ORDER BY o.created_at DESC
       LIMIT 1`,
      [productId, String(user.id), user.email || '', user.phone || '']
    );

    if (!purchaseCheck.rows.length) {
      return error(
        res,
        'Only customers who have ordered this product can submit a review. (सिर्फ वही ग्राहक रिव्यू दे सकते हैं जिन्होंने यह प्रोडक्ट खरीदा हो)',
        403
      );
    }

    const verifiedOrderId = purchaseCheck.rows[0].id;

    // 3. Process uploaded review media (Images -> WebP conversion, Video -> ffmpeg compression)
    let imageUrls = [];
    let videoUrl = req.body.existingVideo ? String(req.body.existingVideo).trim() : null;

    // Existing images (if user is editing their review)
    if (req.body.existingImages) {
      try {
        const parsed = typeof req.body.existingImages === 'string'
          ? JSON.parse(req.body.existingImages)
          : req.body.existingImages;
        if (Array.isArray(parsed)) {
          imageUrls.push(...parsed.filter(Boolean));
        }
      } catch {
        // ignore invalid JSON
      }
    }

    // Separate incoming files into images and videos
    let rawImageFiles = [];
    let rawVideoFiles = [];

    if (req.files) {
      if (Array.isArray(req.files)) {
        for (const f of req.files) {
          if (f.mimetype && f.mimetype.startsWith('video/')) {
            rawVideoFiles.push(f);
          } else {
            rawImageFiles.push(f);
          }
        }
      } else if (typeof req.files === 'object') {
        if (Array.isArray(req.files.images)) {
          rawImageFiles.push(...req.files.images);
        }
        if (Array.isArray(req.files.video)) {
          rawVideoFiles.push(...req.files.video);
        }
      }
    }

    // Compress & convert each image to WebP (saving maximum disk space)
    for (const imgFile of rawImageFiles) {
      const webpFile = await compressReviewImageToWebp(imgFile);
      ensureDualStorageCopy(webpFile, 'reviews');
      const filename = webpFile.filename;
      const fileUrl = buildFileUrl(req, 'reviews', filename);
      imageUrls.push(fileUrl);
    }

    // Limit to max 5 images
    imageUrls = imageUrls.slice(0, 5);

    // Compress video using ffmpeg if uploaded (H.264 CRF 28 + faststart)
    if (rawVideoFiles.length > 0) {
      const compressedVideoFile = await compressReviewVideo(rawVideoFiles[0]);
      ensureDualStorageCopy(compressedVideoFile, 'reviews');
      videoUrl = buildFileUrl(req, 'reviews', compressedVideoFile.filename);
    }

    // 4. Insert or Update review (1 review per product per customer)
    const existingReviewRes = await query(
      `SELECT id FROM product_reviews WHERE product_id = $1 AND user_id = $2 LIMIT 1`,
      [productId, String(user.id)]
    );

    let reviewRow;
    if (existingReviewRes.rows.length > 0) {
      const updateRes = await query(
        `UPDATE product_reviews
         SET user_name = $1, rating = $2, title = $3, comment = $4, images = $5::jsonb, video_url = $6, order_id = $7, is_verified_buyer = TRUE, is_approved = TRUE, updated_at = NOW()
         WHERE id = $8
         RETURNING *`,
        [String(userName).trim(), numRating, title ? String(title).trim() : null, String(comment).trim(), JSON.stringify(imageUrls), videoUrl, verifiedOrderId, existingReviewRes.rows[0].id]
      );
      reviewRow = updateRes.rows[0];
    } else {
      const insertRes = await query(
        `INSERT INTO product_reviews (product_id, user_id, user_name, rating, title, comment, images, video_url, order_id, is_verified_buyer, is_approved)
         VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, TRUE, TRUE)
         RETURNING *`,
        [productId, String(user.id), String(userName).trim(), numRating, title ? String(title).trim() : null, String(comment).trim(), JSON.stringify(imageUrls), videoUrl, verifiedOrderId]
      );
      reviewRow = insertRes.rows[0];
    }

    // 5. Update product rating and review count
    const statsRes = await query(
      `SELECT COUNT(*)::int AS total, AVG(rating)::numeric(3,1) AS avg_rating
       FROM product_reviews
       WHERE product_id = $1 AND is_approved = TRUE`,
      [productId]
    );
    if (statsRes.rows.length > 0) {
      await query(
        `UPDATE products SET rating = $1, review_count = $2 WHERE id = $3`,
        [statsRes.rows[0].avg_rating || numRating, statsRes.rows[0].total || 1, productId]
      );
    }

    return success(res, {
      review: {
        ...reviewRow,
        images: imageUrls,
        video_url: videoUrl,
        videoUrl: videoUrl
      }
    }, 'Review submitted successfully');
  } catch (err) {
    console.error('addProductReview error:', err);
    return error(res, 'Failed to submit product review');
  }
};

// ── GET /api/products/reviews/summary (Task 1.1) ───────────
const getReviewsSummary = async (req, res) => {
  try {
    const statsRes = await query(`
      SELECT 
        COUNT(*)::int AS total_reviews, 
        COALESCE(AVG(rating)::numeric(3,1), 0) AS average_rating
      FROM product_reviews
      WHERE is_approved = TRUE AND is_verified_buyer = TRUE;
    `);
    const totalReviews = statsRes.rows[0]?.total_reviews || 0;
    const averageRating = parseFloat(statsRes.rows[0]?.average_rating || 0);
    return success(res, {
      totalReviews,
      averageRating,
      eligibleForDisplay: totalReviews >= 10
    });
  } catch (err) {
    console.error('getReviewsSummary error:', err);
    return error(res, 'Failed to fetch review summary');
  }
};

// ── GET /api/products/reviews/testimonials (Task 1.2) ─────
const getFeaturedTestimonials = async (req, res) => {
  try {
    const testRes = await query(`
      SELECT pr.id, pr.rating, pr.title, pr.comment AS text, pr.user_name AS name,
             pr.created_at, p.name AS product, p.slug AS product_slug
      FROM product_reviews pr
      JOIN products p ON p.id = pr.product_id
      WHERE pr.is_approved = TRUE AND pr.is_verified_buyer = TRUE
      ORDER BY pr.rating DESC, pr.created_at DESC
      LIMIT 6;
    `);
    return success(res, {
      reviews: testRes.rows,
      eligibleForDisplay: testRes.rows.length >= 3
    });
  } catch (err) {
    console.error('getFeaturedTestimonials error:', err);
    return error(res, 'Failed to fetch testimonials');
  }
};

module.exports = {
  getProducts,
  getProduct,
  getRelated,
  getCategories,
  getFeatured,
  getBestSellers,
  getHomepageProducts,
  getBanners,
  getProductVariations,
  getProductReviews,
  addProductReview,
  checkReviewEligibility,
  getReviewsSummary,
  getFeaturedTestimonials
};

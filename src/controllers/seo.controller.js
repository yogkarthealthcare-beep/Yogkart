const db = require('../config/database');
const { SITE_URL, generateHreflangs, generateSchemaOrgData, generateLlmsTxt } = require('../services/seo.service');
const { successResponse, errorResponse } = require('../utils/response');

const escapeXml = (value) => String(value || '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&apos;');

const sendXml = (res, xml) => {
  res.setHeader('Content-Type', 'application/xml; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=300, s-maxage=1800');
  return res.status(200).send(xml);
};

/**
 * Top-level Sitemap Index XML (<sitemapindex>)
 */
const masterSitemapIndex = async (_req, res) => {
  const now = new Date().toISOString();
  const childSitemaps = [
    `${SITE_URL}/sitemap.xml`,
    `${SITE_URL}/sitemap-blogs.xml`,
    `${SITE_URL}/image-sitemap.xml`
  ];

  const entries = childSitemaps
    .map(
      (loc) => `
  <sitemap>
    <loc>${escapeXml(loc)}</loc>
    <lastmod>${now}</lastmod>
  </sitemap>`
    )
    .join('');

  return sendXml(
    res,
    `<?xml version="1.0" encoding="UTF-8"?>
<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${entries}
</sitemapindex>`
  );
};

/**
 * Storefront URL Sitemap XML (/sitemap.xml) for Yogkart E-Commerce
 */
const sitemapIndex = async (_req, res) => {
  try {
    const { rows: products } = await db.query(
      `SELECT name, slug, thumbnail, images, updated_at, created_at 
       FROM products 
       WHERE is_active = TRUE 
       ORDER BY id ASC`
    );

    let blogs = [];
    try {
      const blogsRes = await db.query(
        `SELECT title, slug, featured_image, updated_at, created_at 
         FROM blogs 
         WHERE is_published = TRUE 
         ORDER BY updated_at DESC`
      );
      blogs = blogsRes.rows;
    } catch (_) {}

    const corePages = [
      { path: '/', priority: '1.0', changefreq: 'daily' },
      { path: '/products', priority: '0.9', changefreq: 'daily' },
      { path: '/category/neem-wood-combs', priority: '0.9', changefreq: 'weekly' },
      { path: '/category/bamboo-toothbrushes', priority: '0.9', changefreq: 'weekly' },
      { path: '/category/handmade-herbal-soaps', priority: '0.9', changefreq: 'weekly' },
      { path: '/shop-by-concern', priority: '0.8', changefreq: 'weekly' },
      { path: '/about', priority: '0.6', changefreq: 'monthly' },
      { path: '/contact', priority: '0.6', changefreq: 'monthly' },
      { path: '/privacy-policy', priority: '0.5', changefreq: 'monthly' },
      { path: '/terms-and-conditions', priority: '0.5', changefreq: 'monthly' },
      { path: '/refund-cancellation-policy', priority: '0.5', changefreq: 'monthly' },
      { path: '/shipping-delivery-policy', priority: '0.5', changefreq: 'monthly' },
      { path: '/return-replacement-policy', priority: '0.5', changefreq: 'monthly' },
      { path: '/company-verification-documents', priority: '0.5', changefreq: 'monthly' },
      { path: '/disclaimer', priority: '0.4', changefreq: 'monthly' },
      { path: '/cookie-policy', priority: '0.4', changefreq: 'monthly' },
    ];

    let urlsXml = '';

    // 1. Core Pages
    for (const page of corePages) {
      urlsXml += `
  <url>
    <loc>${SITE_URL}${page.path}</loc>
    <lastmod>${new Date().toISOString()}</lastmod>
    <changefreq>${page.changefreq}</changefreq>
    <priority>${page.priority}</priority>
  </url>`;
    }

    // 2. Active Products with Images (canonical storefront route: /products/<slug>)
    for (const p of products) {
      const lastMod = p.updated_at || p.created_at || new Date();
      let imageXml = '';
      const img = p.thumbnail || (Array.isArray(p.images) && p.images[0]) || '';
      if (img) {
        const fullImgUrl = img.startsWith('http') ? img : `https://images.yogkart.com/${img.replace(/^\//, '')}`;
        imageXml = `
    <image:image>
      <image:loc>${escapeXml(fullImgUrl)}</image:loc>
      <image:title>${escapeXml(p.name)}</image:title>
    </image:image>`;
      }
      urlsXml += `
  <url>
    <loc>${SITE_URL}/products/${escapeXml(p.slug)}</loc>
    <lastmod>${new Date(lastMod).toISOString()}</lastmod>
    <changefreq>weekly</changefreq>
    <priority>0.8</priority>${imageXml}
  </url>`;
    }

    // 4. Published Blogs
    if (blogs.length > 0) {
      urlsXml += `
  <url>
    <loc>${SITE_URL}/blog</loc>
    <lastmod>${new Date().toISOString()}</lastmod>
    <changefreq>daily</changefreq>
    <priority>0.7</priority>
  </url>`;

      for (const b of blogs) {
        const lastMod = b.updated_at || b.created_at || new Date();
        let imgXml = '';
        if (b.featured_image) {
          imgXml = `
    <image:image>
      <image:loc>${escapeXml(b.featured_image)}</image:loc>
      <image:title>${escapeXml(b.title || 'Yogkart Wellness Guide')}</image:title>
    </image:image>`;
        }
        urlsXml += `
  <url>
    <loc>${SITE_URL}/blog/${escapeXml(b.slug)}</loc>
    <lastmod>${new Date(lastMod).toISOString()}</lastmod>
    <changefreq>weekly</changefreq>
    <priority>0.7</priority>${imgXml}
  </url>`;
      }
    }

    return sendXml(
      res,
      `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"
        xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">
${urlsXml}
</urlset>`
    );
  } catch (err) {
    console.error('sitemap error:', err);
    res.status(500).type('text/plain').send('Could not generate sitemap');
  }
};

/**
 * Dedicated Dynamic XML Sitemap for Blog Articles
 */
const blogsSitemap = async (_req, res) => {
  try {
    const { rows: blogs } = await db.query(
      `SELECT slug, updated_at, created_at FROM blogs WHERE is_published = TRUE ORDER BY updated_at DESC`
    );

    let urlsXml = `
  <url>
    <loc>${escapeXml(`${SITE_URL}/blog`)}</loc>
    <changefreq>daily</changefreq>
    <priority>0.9</priority>
  </url>`;

    blogs.forEach(b => {
      const lastMod = b.updated_at || b.created_at || new Date();
      urlsXml += `
  <url>
    <loc>${escapeXml(`${SITE_URL}/blog/${b.slug}`)}</loc>
    <lastmod>${new Date(lastMod).toISOString()}</lastmod>
    <changefreq>weekly</changefreq>
    <priority>0.8</priority>
  </url>`;
    });

    return sendXml(
      res,
      `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urlsXml}
</urlset>`
    );
  } catch (err) {
    console.error('blogsSitemap error:', err);
    res.status(500).type('text/plain').send('Could not generate blogs sitemap');
  }
};

/**
 * Per-Locale XML Sitemap (e.g. /sitemap-en-in.xml, /sitemap-en-us.xml)
 */
const localeSitemap = async (req, res) => {
  return sitemapIndex(req, res);
};

/**
 * Image XML Sitemap
 */
const imageSitemap = async (_req, res) => {
  try {
    const { rows: products } = await db.query(
      `SELECT name, slug, thumbnail, images FROM products WHERE is_active = TRUE AND thumbnail IS NOT NULL LIMIT 200`
    );

    let imagesXml = '';
    for (const p of products) {
      const loc = `${SITE_URL}/products/${escapeXml(p.slug)}`;
      const img = p.thumbnail || (p.images && p.images[0]) || '';
      if (img) {
        const fullImgUrl = img.startsWith('http') ? img : `https://images.yogkart.com/${img.replace(/^\//, '')}`;
        imagesXml += `
  <url>
    <loc>${escapeXml(loc)}</loc>
    <image:image>
      <image:loc>${escapeXml(fullImgUrl)}</image:loc>
      <image:title>${escapeXml(p.name)}</image:title>
    </image:image>
  </url>`;
      }
    }

    return sendXml(
      res,
      `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"
        xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">
${imagesXml}
</urlset>`
    );
  } catch (err) {
    console.error('image sitemap error:', err);
    res.status(500).type('text/plain').send('Could not generate image sitemap');
  }
};

/**
 * Video XML Sitemap
 */
const videoSitemap = async (_req, res) => {
  try {
    return sendXml(
      res,
      `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"
        xmlns:video="http://www.google.com/schemas/sitemap-video/1.1">
</urlset>`
    );
  } catch (err) {
    console.error('video sitemap error:', err);
    res.status(500).type('text/plain').send('Could not generate video sitemap');
  }
};

/**
 * Dynamic Robots.txt incorporating AI Crawlers Permissions
 */
const robots = async (_req, res) => {
  try {
    const { rows: crawlers } = await db.query(`SELECT * FROM seo_ai_crawlers`);

    let crawlerRules = '';
    crawlers.forEach(bot => {
      crawlerRules += `User-agent: ${bot.user_agent}\n`;
      if (bot.status === 'disallow') {
        crawlerRules += `Disallow: /\n\n`;
      } else {
        crawlerRules += `Allow: /\n\n`;
      }
    });

    res.type('text/plain; charset=utf-8').send(`User-agent: *
Allow: /
Disallow: /admin/
Disallow: /auth/
Disallow: /profile/
Disallow: /orders/
Disallow: /cart/
Disallow: /checkout/
Disallow: /wishlist/
Disallow: /wallet/
Disallow: /api/

${crawlerRules}Sitemap: ${SITE_URL}/sitemap-index.xml
`);
  } catch (err) {
    console.error('robots error:', err);
    res.type('text/plain; charset=utf-8').send(`User-agent: *\nAllow: /\nDisallow: /admin/\nDisallow: /auth/\nDisallow: /profile/\nDisallow: /orders/\nDisallow: /cart/\nDisallow: /checkout/\nDisallow: /wishlist/\nDisallow: /wallet/\nDisallow: /api/\nSitemap: ${SITE_URL}/sitemap-index.xml\n`);
  }
};

/**
 * AI Discoverability Text Endpoint (llms.txt)
 */
const llmsTxt = async (_req, res) => {
  const content = await generateLlmsTxt();
  res.type('text/plain; charset=utf-8').send(content);
};

/**
 * Public Page SEO Meta API
 */
const getPageSeo = async (req, res) => {
  try {
    const { path = '/', locale, country, lang } = req.query;

    let targetLocaleCode = (locale || (lang && country ? `${lang}-${country}` : 'en-in')).toLowerCase();

    let localeObj = {
      code: targetLocaleCode,
      country_code: country ? country.toUpperCase() : 'IN',
      language_code: lang ? lang.toLowerCase() : 'en',
      name: 'English (India)',
      currency_code: 'INR',
      currency_symbol: '₹',
      exchange_rate: 1.0,
      tax_rule: 'gst_inclusive'
    };

    try {
      const { rows: localeRows } = await db.query(
        `SELECT * FROM seo_locales WHERE code = $1 AND is_active = TRUE`,
        [targetLocaleCode]
      );
      if (localeRows.length > 0) {
        localeObj = localeRows[0];
      }
    } catch (dbErr) {
      console.warn('seo_locales table query warning:', dbErr.message);
    }

    let meta = null;
    try {
      const { rows: metaRows } = await db.query(
        `SELECT * FROM seo_meta_tags
         WHERE page_path = $1 AND (country_code = $2 OR country_code = 'GLOBAL') AND language_code = $3
         ORDER BY CASE WHEN country_code = $2 THEN 1 ELSE 2 END
         LIMIT 1`,
        [path, localeObj.country_code, localeObj.language_code]
      );
      if (metaRows.length > 0) meta = metaRows[0];
    } catch (dbErr) {
      console.warn('seo_meta_tags table query warning:', dbErr.message);
    }

    const normalizedPath = path === '/' ? '' : (String(path).startsWith('/') ? path : `/${path}`);
    const defaultCanonicalUrl = `${SITE_URL}${normalizedPath}`;

    if (!meta) {
      meta = {
        page_path: path,
        country_code: localeObj.country_code,
        language_code: localeObj.language_code,
        seo_title: 'YogKart | Natural & Herbal Personal Care Store',
        meta_description: 'Buy authentic neem wood combs, bamboo toothbrushes, and handmade herbal personal care essentials from Yogkart Healthcare.',
        meta_keywords: ['herbal personal care', 'neem wooden comb', 'natural soap', 'yogkart'],
        canonical_url: defaultCanonicalUrl,
        og_title: 'YogKart | Natural & Herbal Personal Care Store',
        og_description: 'Natural, zero-plastic herbal personal care products from Yogkart Healthcare.',
        og_image: `${SITE_URL}/assets/images/logo-full.png`,
        twitter_card: 'summary_large_image',
        robots: 'index, follow',
        schema_type: 'WebPage',
        schema_json: generateSchemaOrgData('WebPage')
      };
    }

    const hreflangs = generateHreflangs(path);

    return successResponse(
      res,
      {
        path,
        locale: {
          code: localeObj.code,
          countryCode: localeObj.country_code,
          languageCode: localeObj.language_code,
          name: localeObj.name,
          currencyCode: localeObj.currency_code,
          currencySymbol: localeObj.currency_symbol,
          exchangeRate: parseFloat(localeObj.exchange_rate),
          taxRule: localeObj.tax_rule
        },
        meta: {
          seoTitle: meta.seo_title,
          metaDescription: meta.meta_description,
          metaKeywords: meta.meta_keywords || [],
          canonicalUrl: meta.canonical_url || defaultCanonicalUrl,
          ogTitle: meta.og_title || meta.seo_title,
          ogDescription: meta.og_description || meta.meta_description,
          ogImage: meta.og_image || `${SITE_URL}/assets/images/og-default.jpg`,
          twitterCard: meta.twitter_card || 'summary_large_image',
          robots: meta.robots || 'index, follow',
          schemaType: meta.schema_type || 'WebPage',
          schemaJson: meta.schema_json && Object.keys(meta.schema_json).length > 0 ? meta.schema_json : generateSchemaOrgData(meta.schema_type || 'WebPage')
        },
        hreflangs
      },
      'SEO metadata fetched successfully'
    );
  } catch (err) {
    console.error('Error fetching page SEO:', err);
    return errorResponse(res, 'Failed to fetch page SEO metadata', 'SEO_FETCH_ERROR', 500);
  }
};

// ── Google Merchant Center Product Feed (Task 2.6) ────────────────────────
const googleMerchantFeed = async (_req, res) => {
  try {
    const { rows: products } = await db.query(`
      SELECT p.id, p.name, p.slug, p.description, p.short_description, p.price, p.stock,
             p.thumbnail, p.images, p.brand, c.name AS category_name
      FROM products p
      LEFT JOIN categories c ON c.id = p.category_id
      WHERE p.is_active = TRUE AND (p.stock > 0 OR p.stock IS NULL)
      ORDER BY p.id ASC
    `);

    const badgeBrandSet = new Set(['hot', 'top', 'trending', 'new', 'sale', 'bestseller', 'featured']);
    const itemsXml = products.map(p => {
      const rawImg = p.thumbnail || (Array.isArray(p.images) && p.images[0]) || '';
      const img = rawImg
        ? (String(rawImg).startsWith('http') ? rawImg : `https://api.yogkart.com/${String(rawImg).replace(/^\/+/, '')}`)
        : `${SITE_URL}/assets/images/logo-full.png`;
      const desc = escapeXml((p.short_description || p.description || p.name).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 500));
      const title = escapeXml(String(p.name || '').slice(0, 150));
      const link = escapeXml(`https://yogkart.com/products/${p.slug}`);
      const priceNum = Number(p.price || 0);
      const priceStr = `${priceNum.toFixed(2)} INR`;
      const shippingStr = priceNum >= 499 ? '0.00 INR' : '49.00 INR';
      const rawBrand = String(p.brand || '').trim();
      const safeBrand = !rawBrand || badgeBrandSet.has(rawBrand.toLowerCase()) ? 'YogKart' : rawBrand;
      return `    <item>
      <g:id>${p.id}</g:id>
      <g:title>${title}</g:title>
      <g:description>${desc}</g:description>
      <g:link>${link}</g:link>
      <g:image_link>${escapeXml(img)}</g:image_link>
      <g:availability>in_stock</g:availability>
      <g:price>${priceStr}</g:price>
      <g:brand>${escapeXml(safeBrand)}</g:brand>
      <g:condition>new</g:condition>
      <g:identifier_exists>no</g:identifier_exists>
      <g:shipping>
        <g:country>IN</g:country>
        <g:price>${shippingStr}</g:price>
      </g:shipping>
      ${p.category_name ? `<g:product_type>${escapeXml(p.category_name)}</g:product_type>` : ''}
    </item>`;
    }).join('\n');

    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0">
  <channel>
    <title>YogKart (Yogkart Healthcare Private Limited) — Natural &amp; Herbal Store</title>
    <link>https://yogkart.com</link>
    <description>Yogkart Healthcare Private Limited (302/2 A, Mangla Vihar 2, Kanpur Nagar, Kanpur, Uttar Pradesh, 208021, India) — Natural neem wood combs, bamboo toothbrushes &amp; handmade herbal soaps</description>
${itemsXml}
  </channel>
</rss>`;

    res.set('Content-Type', 'application/xml; charset=utf-8');
    res.set('Cache-Control', 'public, max-age=3600');
    return res.status(200).send(xml);
  } catch (err) {
    console.error('googleMerchantFeed error:', err);
    return res.status(500).send('<error>Failed to generate feed</error>');
  }
};

module.exports = {
  masterSitemapIndex,
  sitemapIndex,
  localeSitemap,
  blogsSitemap,
  imageSitemap,
  videoSitemap,
  robots,
  llmsTxt,
  getPageSeo,
  googleMerchantFeed
};

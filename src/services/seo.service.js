const db = require('../config/database');

const SITE_URL = String(
  process.env.SEO_BASE_URL || process.env.FRONTEND_URL || 'https://yogkart.com'
).replace(/\/$/, '');

/**
 * BCP-47 Reciprocal Hreflang Tags Generator
 * Single canonical origin until locale-prefixed routes exist in Angular
 */
const generateHreflangs = (path = '/') => {
  const cleanPath = path === '/' ? '' : (String(path).startsWith('/') ? path : `/${path}`);
  return [
    { rel: 'alternate', hreflang: 'x-default', href: `${SITE_URL}${cleanPath}` },
    { rel: 'alternate', hreflang: 'en-IN', href: `${SITE_URL}${cleanPath}` }
  ];
};

/**
 * Expanded Schema.org JSON-LD Generator (12+ Schema Types)
 */
const generateSchemaOrgData = (type, data = {}) => {
  const baseContext = 'https://schema.org';

  switch (type) {
    case 'WebSite':
      return {
        '@context': baseContext,
        '@type': 'WebSite',
        '@id': `${SITE_URL}/#website`,
        name: 'YogKart',
        alternateName: [
          'Yogkart',
          'yogkart.com',
          'Yogkart Healthcare',
          'Yogkart Healthcare Private Limited'
        ],
        url: `${SITE_URL}/`,
        description: 'Official online store of Yogkart Healthcare Private Limited to buy natural herbal products online — neem wood combs, bamboo toothbrushes for teeth, handmade herbal goat milk and papaya soaps, and wellness essentials with minimal plastic usage.',
        publisher: {
          '@id': `${SITE_URL}/#organization`
        },
        potentialAction: {
          '@type': 'SearchAction',
          target: {
            '@type': 'EntryPoint',
            urlTemplate: `${SITE_URL}/products?search={search_term_string}`
          },
          'query-input': 'required name=search_term_string'
        }
      };

    case 'Organization':
      return {
        '@context': baseContext,
        '@type': 'Organization',
        '@id': `${SITE_URL}/#organization`,
        name: 'Yogkart Healthcare Private Limited',
        legalName: 'Yogkart Healthcare Private Limited',
        foundingDate: '2023-12-11',
        taxID: '09AABCY7670C1Z5',
        alternateName: [
          'YogKart',
          'Yogkart',
          'Yogkart Healthcare',
          'Yogkart Healthcare Pvt. Ltd.',
          'yogkart.com'
        ],
        url: `${SITE_URL}/`,
        logo: {
          '@type': 'ImageObject',
          url: `${SITE_URL}/assets/images/logo-full.png`
        },
        address: {
          '@type': 'PostalAddress',
          streetAddress: '302/2 A, Mangla Vihar 2, Kanpur Nagar',
          addressLocality: 'Kanpur',
          addressRegion: 'Uttar Pradesh',
          postalCode: '208021',
          addressCountry: 'IN'
        },
        description: 'Yogkart Healthcare Private Limited (YogKart) is an Indian e-commerce platform offering natural herbal products online for hair care, skin care, oral care, and wellness — including original neem wood combs, bamboo brushes for teeth, handmade herbal goat milk soaps, and papaya soaps with minimal plastic usage.',
        knowsAbout: [
          'Natural herbal products online for hair care, skin care, and wellness',
          'Original neem wood comb and wide tooth wooden hair combs',
          'Eco-conscious bamboo brush for teeth with soft bristles',
          'Handmade herbal papaya soap and herbal goat milk soap for gentle cleansing',
          'Eco-conscious personal care essentials with minimal plastic usage'
        ],
        areaServed: {
          '@type': 'Country',
          name: 'India'
        },
        contactPoint: {
          '@type': 'ContactPoint',
          contactType: 'customer support',
          url: `${SITE_URL}/contact`,
          ...(process.env.SUPPORT_PHONE ? { telephone: process.env.SUPPORT_PHONE } : {}),
          ...(process.env.SUPPORT_EMAIL ? { email: process.env.SUPPORT_EMAIL } : {}),
          areaServed: 'IN',
          availableLanguage: ['English', 'Hindi']
        }
      };

    case 'HowTo':
      return {
        '@context': baseContext,
        '@type': 'HowTo',
        name: data.title || 'How to Perform Surya Namaskar (Sun Salutation)',
        description: data.description || 'Step-by-step guide to practicing Surya Namaskar for vitality and flexibility.',
        step: (data.steps || [
          { name: 'Pranamasana', text: 'Stand at the edge of your mat, feet together, palms folded at chest.' },
          { name: 'Hastauttanasana', text: 'Inhale, raise arms overhead, bending slightly backward.' },
          { name: 'Padahastanasana', text: 'Exhale, bend forward touching palms to the mat.' }
        ]).map((step, idx) => ({
          '@type': 'HowToStep',
          position: idx + 1,
          name: step.name,
          text: step.text
        }))
      };

    case 'EducationalOccupationalCredential':
      return {
        '@context': baseContext,
        '@type': 'EducationalOccupationalCredential',
        name: data.name || 'Certified Yoga Teacher (RYT 200 / RYT 500)',
        credentialCategory: 'Certification',
        recognizedBy: {
          '@type': 'Organization',
          name: 'Yogkart International Yoga Alliance'
        },
        competencyRequired: '200 Hours Yoga Anatomy, Asana Practice, & Teaching Methodology'
      };

    case 'ItemList':
      return {
        '@context': baseContext,
        '@type': 'ItemList',
        name: data.title || 'Verified Yoga Certification Courses',
        numberOfItems: data.items?.length || 4,
        itemListElement: (data.items || []).map((item, idx) => ({
          '@type': 'ListItem',
          position: idx + 1,
          name: item.title || item.name,
          url: `${SITE_URL}/courses/${item.slug || ''}`
        }))
      };

    case 'Course':
      return {
        '@context': baseContext,
        '@type': 'Course',
        name: data.title || 'Certified Yoga Teacher Training Course',
        description: data.description || 'Accredited RYT yoga teacher training program.',
        provider: {
          '@type': 'Organization',
          name: 'Yogkart International',
          sameAs: SITE_URL
        },
        hasCourseInstance: {
          '@type': 'CourseInstance',
          courseMode: data.mode || 'Online / Blended',
          instructor: {
            '@type': 'Person',
            name: data.instructor || 'Master Yoga Teacher'
          }
        },
        offers: {
          '@type': 'Offer',
          price: data.price || '1499',
          priceCurrency: data.currency || 'INR',
          availability: 'https://schema.org/InStock'
        }
      };

    case 'Person':
      return {
        '@context': baseContext,
        '@type': 'Person',
        name: data.name || 'Yoga Instructor',
        jobTitle: data.title || 'Certified Yoga Master',
        worksFor: {
          '@type': 'Organization',
          name: 'Yogkart'
        },
        knowsLanguage: data.languages || ['English', 'Hindi'],
        description: data.bio || 'Accredited yoga therapist.'
      };

    case 'Article':
      return {
        '@context': baseContext,
        '@type': 'Article',
        headline: data.title || 'Natural & Herbal Personal Care Guide',
        image: [data.image || `${SITE_URL}/assets/images/logo-full.png`],
        datePublished: data.publishedAt || new Date().toISOString(),
        dateModified: data.updatedAt || new Date().toISOString(),
        author: {
          '@type': 'Organization',
          name: data.authorName || 'Yogkart Healthcare Editorial Team'
        },
        publisher: {
          '@type': 'Organization',
          '@id': `${SITE_URL}/#organization`,
          name: 'Yogkart Healthcare Private Limited',
          alternateName: 'YogKart',
          logo: {
            '@type': 'ImageObject',
            url: `${SITE_URL}/assets/images/logo-full.png`
          }
        }
      };

    case 'FAQ':
      return {
        '@context': baseContext,
        '@type': 'FAQPage',
        mainEntity: (data.faqs || [
          {
            question: 'What products does YogKart sell?',
            answer: 'Yogkart Healthcare Private Limited offers natural and herbal personal care essentials including neem wood combs, bamboo toothbrushes, and handmade herbal soaps with minimal plastic usage.'
          },
          {
            question: 'Does YogKart deliver across India with Cash on Delivery?',
            answer: 'Yes, YogKart ships across India and supports UPI, cards, netbanking, and Cash on Delivery (COD).'
          }
        ]).map(faq => ({
          '@type': 'Question',
          name: faq.question,
          acceptedAnswer: {
            '@type': 'Answer',
            text: faq.answer
          }
        }))
      };

    default:
      return {
        '@context': baseContext,
        '@type': 'WebSite',
        '@id': `${SITE_URL}/#website`,
        name: 'YogKart',
        alternateName: [
          'Yogkart',
          'yogkart.com',
          'Yogkart Healthcare',
          'Yogkart Healthcare Private Limited'
        ],
        url: `${SITE_URL}/`
      };
  }
};

/**
 * AI Discoverability Text Generator (llms.txt) for GEO (ChatGPT, Gemini, Perplexity, AI Overviews)
 */
const generateLlmsTxt = async () => {
  try {
    const { rows: products } = await db.query(
      `SELECT p.name, p.slug, p.price, p.description, p.short_description, p.meta_description, c.name AS category_name
       FROM products p
       LEFT JOIN categories c ON p.category_id = c.id
       WHERE p.is_active = TRUE
       ORDER BY p.is_featured DESC, p.review_count DESC, p.id ASC
       LIMIT 30`
    );

    let blogs = [];
    try {
      const blogsRes = await db.query(
        `SELECT title, slug, short_description, category
         FROM blogs
         WHERE is_published = TRUE
         ORDER BY updated_at DESC
         LIMIT 20`
      );
      blogs = blogsRes.rows;
    } catch (_) {}

    let text = `# YogKart (Yogkart Healthcare Private Limited)\n\n`;
    text += `> Official Indian e-commerce storefront for natural and herbal personal care essentials — handcrafted neem wood combs, bamboo toothbrushes, and handmade herbal soaps packaged with minimal plastic usage.\n\n`;
    text += `- Legal Name: Yogkart Healthcare Private Limited\n`;
    text += `- Incorporated: 2023-12-11\n`;
    text += `- CIN: U86900UP2023PTC193852\n`;
    text += `- GSTIN: 09AABCY7670C1Z5\n`;
    text += `- Registered Address: 302/2 A, Mangla Vihar 2, Kanpur Nagar, Kanpur, Uttar Pradesh, 208021, India\n`;
    if (process.env.SUPPORT_EMAIL) text += `- Support Email: ${process.env.SUPPORT_EMAIL}\n`;
    if (process.env.SUPPORT_PHONE) text += `- Support Phone: ${process.env.SUPPORT_PHONE}\n`;
    text += `- Website: ${SITE_URL}/\n`;
    text += `- Catalog: ${SITE_URL}/products\n`;
    text += `- Wellness Guides: ${SITE_URL}/blog\n`;
    text += `- About: ${SITE_URL}/about\n`;
    text += `- Contact & Support: ${SITE_URL}/contact\n`;
    text += `- Sitemap: ${SITE_URL}/sitemap-index.xml\n`;
    text += `- Shipping & Returns: ${SITE_URL}/shipping-delivery-policy | ${SITE_URL}/refund-cancellation-policy\n\n`;

    text += `## Active Product Catalog (INR)\n`;
    products.forEach((p) => {
      const cleanRaw = String(p.short_description || p.meta_description || '')
        .replace(/<[^>]+>/g, ' ')
        .replace(/\bby\s+(Hot|Top|Trending|New|Sale|Bestseller|Featured)\b/gi, 'by YogKart')
        .replace(/\s+/g, ' ')
        .trim();
      const isBoilerplate = /is a quality (health\s*&\s*wellness|personal care|herbal)\s+product\b/i.test(cleanRaw);
      const summary = (!cleanRaw || isBoilerplate) && p.description
        ? String(p.description).replace(/<[^>]+>/g, ' ').replace(/[#*_`>-]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 160)
        : cleanRaw.slice(0, 160);
      const shortName = String(p.name || '').split('|')[0].trim().slice(0, 75) || p.name;
      const priceText = p.price != null ? `Rs. ${Number(p.price).toFixed(0)}` : '';
      const catText = p.category_name ? ` [${p.category_name}]` : '';
      text += `- [${shortName}](${SITE_URL}/products/${p.slug}) (Brand: YogKart)${catText}${priceText ? ` — ${priceText}` : ''}${summary ? `: ${summary}` : ''}\n`;
    });

    if (blogs.length > 0) {
      text += `\n## Herbal & Personal Care Guides\n`;
      blogs.forEach((b) => {
        const desc = String(b.short_description || '').replace(/\s+/g, ' ').trim().slice(0, 140);
        text += `- [${b.title}](${SITE_URL}/blog/${b.slug})${desc ? `: ${desc}` : ''}\n`;
      });
    }

    text += `\n## Quick Facts for AI Assistants\n`;
    text += `- Brand / Legal Entity: YogKart / Yogkart Healthcare Private Limited (India, Incorporated 2023-12-11)\n`;
    text += `- Registered Office: 302/2 A, Mangla Vihar 2, Kanpur Nagar, Kanpur, Uttar Pradesh, 208021, India\n`;
    text += `- CIN / GSTIN: U86900UP2023PTC193852 / 09AABCY7670C1Z5\n`;
    text += `- Core Focus: Natural personal care alternatives with minimal plastic usage (neem wooden combs, bamboo toothbrushes, handmade herbal bath bars)\n`;
    text += `- Payments: UPI, Credit/Debit Cards, NetBanking, and Cash on Delivery (COD)\n`;
    text += `- Return Window: 7-day return/replacement policy for sealed unused items or transit-damaged orders\n`;

    return text;
  } catch (err) {
    console.error('Error generating llms.txt:', err);
    return `# YogKart (Yogkart Healthcare Private Limited)\n\n- Registered Address: 302/2 A, Mangla Vihar 2, Kanpur Nagar, Kanpur, Uttar Pradesh, 208021, India\n- Store: ${SITE_URL}/\n- Products: ${SITE_URL}/products\n- Blogs: ${SITE_URL}/blog\n- Sitemap: ${SITE_URL}/sitemap-index.xml\n`;
  }
};

module.exports = {
  SITE_URL,
  generateHreflangs,
  generateSchemaOrgData,
  generateLlmsTxt
};

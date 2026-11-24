require('dotenv').config();
process.env.DB_SSL = 'require';
const { query } = require('../src/config/database');

async function test() {
  try {
    const res = await query('SELECT id, name, category, slug, images, thumbnail FROM products WHERE is_active = true');
    console.log('Total active products:', res.rows.length);
    const keywords = ['neem', 'comb', 'soap', 'steel', 'copper', 'bamboo'];
    for (const k of keywords) {
      const matches = res.rows.filter(p => (p.name + ' ' + (p.category || '')).toLowerCase().includes(k));
      console.log(`\n=== Keyword: "${k}" (${matches.length} matches) ===`);
      matches.slice(0, 5).forEach(m => {
        console.log(` - [${m.id}] ${m.name} (cat: ${m.category})`);
        console.log(`   img: ${m.thumbnail || (m.images && m.images[0])}`);
      });
    }

    const catRes = await query('SELECT id, name, image FROM categories ORDER BY name');
    console.log('\n=== All Categories in DB ===');
    catRes.rows.forEach(c => console.log(` - ${c.id}: ${c.name} (img: ${c.image})`));

    process.exit(0);
  } catch (err) {
    console.error('Test error:', err);
    process.exit(1);
  }
}

test();


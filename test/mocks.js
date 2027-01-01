// Stand-ins for Open Food Facts and the AI providers, used by tests only. The app never loads this file.
import http from 'node:http';

export const PRODUCTS = {
  '4006381333931': { code: '4006381333931', product_name: 'Test Protein Bar', brands: 'Testco', serving_size: '60 g', serving_quantity: 60, nutriments: { 'energy-kcal_100g': 380, proteins_100g: 33, carbohydrates_100g: 40, fat_100g: 11, fiber_100g: 8, sugars_100g: 5, sodium_100g: 0.3 } },
  '5000000000005': { code: '5000000000005', product_name: 'Mystery Drink', brands: 'Testco', nutriments: {} },
};

export const AI_REPLY = {
  items: [
    { name: 'Grilled chicken', portion: 'about 1 breast', grams: 150, is_drink: false, calories: 248, protein_g: 46, carbs_g: 0, fat_g: 5.4, fiber_g: 0, sugar_g: 0, sodium_mg: 110, confidence: 'medium' },
    { name: 'White rice', portion: 'about 1 cup', grams: 160, is_drink: false, calories: 208, protein_g: 4.3, carbs_g: 45, fat_g: 0.4, fiber_g: 0.6, sugar_g: 0.1, sodium_mg: 2, confidence: 'high' },
  ],
  notes: 'Cooking oil is not visible.',
};

export const seen = [];

export function startMocks() {
  const server = http.createServer(async (req, res) => {
    let raw = '';
    for await (const c of req) raw += c;
    const url = new URL(req.url, 'http://mock');
    const json = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
    seen.push({ path: url.pathname, headers: req.headers, body: raw ? JSON.parse(raw) : null });
    const product = /^\/api\/v2\/product\/(\d+)\.json$/.exec(url.pathname);
    if (product) return PRODUCTS[product[1]] ? json(200, { status: 1, product: PRODUCTS[product[1]] }) : json(404, { status: 0, status_verbose: 'product not found' });
    if (url.pathname === '/search') {
      if (url.searchParams.get('q') === 'fallback') return json(500, {});
      return json(200, { hits: [{ ...PRODUCTS['4006381333931'], brands: ['Testco'] }] });
    }
    if (url.pathname === '/cgi/search.pl') return json(200, { products: [PRODUCTS['4006381333931']] });
    if (url.pathname === '/v1/messages') return json(200, { id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-haiku-5-5', content: [{ type: 'text', text: JSON.stringify(AI_REPLY) }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } });
    // A model that refuses the savings settings.
    if (raw.includes('picky model') && raw.includes('reasoning_effort')) return json(400, { error: { message: 'unsupported parameter' } });
    // A typed meal of "nothing edible" comes back empty, like the real thing.
    if (raw.includes('nothing edible')) return json(200, { choices: [{ message: { content: '{"items":[],"notes":""}' } }] });
    if (url.pathname === '/openai/v1/chat/completions') return json(200, { choices: [{ message: { content: `<think>hm</think>\n${JSON.stringify(AI_REPLY)}` } }] });
    // Key check: made-up keys containing "good" are accepted.
    if (url.pathname === '/v1/models' || url.pathname === '/openai/v1/models') {
      const key = `${req.headers.authorization || ''}${req.headers['x-api-key'] || ''}`;
      return key.includes('good') ? json(200, { data: [], has_more: false }) : json(401, { error: { message: 'Invalid API Key' } });
    }
    return json(404, {});
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => {
    const base = `http://127.0.0.1:${server.address().port}`;
    Object.assign(process.env, { OFF_BASE_URL: base, OFF_SEARCH_URL: `${base}/search`, ANTHROPIC_BASE_URL: base, GROQ_BASE_URL: `${base}/openai/v1` });
    resolve({ server, base });
  }));
}

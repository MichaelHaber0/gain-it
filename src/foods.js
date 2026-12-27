import { NUTRIENTS } from './db.js';
import { HttpError, num, str, round } from './util.js';

const USER_AGENT = 'GainIt/1.0 (personal nutrition tracker)';
const OFF_FIELDS = 'code,product_name,product_name_en,brands,serving_size,serving_quantity,nutriments,categories_tags,quantity';

const offBase = () => process.env.OFF_BASE_URL || 'https://world.openfoodfacts.org';
const offSearch = () => process.env.OFF_SEARCH_URL || 'https://search.openfoodfacts.org/search';

export function foodOut(row) {
  if (!row) return null;
  const out = {
    id: row.id, source: row.source, barcode: row.barcode, name: row.name, brand: row.brand, category: row.category,
    serving_g: row.serving_g || 100, serving_label: row.serving_label || '100 g', liquid: !!row.liquid,
    mine: row.owner != null, favorite: !!row.favorite,
  };
  for (const n of NUTRIENTS) out[n] = row[n];
  return out;
}

const SELECT = `SELECT f.*, COALESCE(u.favorite,0) AS favorite FROM foods f LEFT JOIN user_foods u ON u.food_id=f.id AND u.user_id=?`;
const visible = '(f.owner IS NULL OR f.owner=?)';

export function getFood(db, userId, id) {
  return db.prepare(`${SELECT} WHERE f.id=? AND ${visible}`).get(userId, id, userId);
}

export function searchFoods(db, userId, q, { scope = 'all', category = null, limit = 40 } = {}) {
  const tokens = (q || '').toLowerCase().split(/[^\p{L}\p{N}%]+/u).filter(Boolean).slice(0, 6)
    .map((t) => (t.length > 3 && t.endsWith('s') && !t.endsWith('ss') ? t.slice(0, -1) : t));
  const where = [visible];
  const params = [userId, userId];
  if (scope === 'mine') { where.push('f.owner=?'); params.push(userId); }
  if (scope === 'generic') where.push("f.source='usda'");
  if (scope === 'branded') where.push("f.source='off'");
  if (scope === 'common') where.push('f.common=1');
  if (category) { where.push('f.category=?'); params.push(category); }
  for (const t of tokens) {
    where.push("(lower(f.name) LIKE ? ESCAPE '\\' OR lower(COALESCE(f.brand,'')) LIKE ? ESCAPE '\\')");
    const like = `%${t.replace(/[\\%_]/g, '\\$&')}%`;
    params.push(like, like);
  }
  const first = tokens[0] || '';
  const rows = db.prepare(`${SELECT} WHERE ${where.join(' AND ')}
    ORDER BY (f.owner IS NOT NULL) DESC, COALESCE(u.uses,0) DESC, f.common DESC, (instr(lower(f.name), ?)=1) DESC, length(f.name), f.name
    LIMIT ?`).all(...params, first, limit);
  return rows.map(foodOut);
}

export function categories(db) {
  return db.prepare("SELECT category AS name, COUNT(*) AS count FROM foods WHERE source='usda' AND common=0 GROUP BY category ORDER BY name").all()
    .map((r) => ({ ...r }));
}

export function usedFoods(db, userId, kind) {
  const where = kind === 'favorites' ? 'u.favorite=1' : kind === 'scanned' ? 'u.scanned=1' : 'u.uses>0';
  return db.prepare(`SELECT f.*, u.favorite FROM foods f JOIN user_foods u ON u.food_id=f.id WHERE u.user_id=? AND ${visible} AND ${where}
    ORDER BY u.last_used DESC, f.name LIMIT 60`).all(userId, userId).map(foodOut);
}

export function touchFood(db, userId, foodId, { used = 0, scanned = 0 } = {}) {
  db.prepare(`INSERT INTO user_foods(user_id,food_id,uses,scanned,last_used) VALUES(?,?,?,?,?)
    ON CONFLICT(user_id,food_id) DO UPDATE SET uses=uses+excluded.uses, scanned=MAX(scanned,excluded.scanned), last_used=excluded.last_used`)
    .run(userId, foodId, used, scanned, Date.now());
}

export function setFavorite(db, userId, foodId, favorite) {
  db.prepare(`INSERT INTO user_foods(user_id,food_id,favorite) VALUES(?,?,?)
    ON CONFLICT(user_id,food_id) DO UPDATE SET favorite=excluded.favorite`).run(userId, foodId, favorite ? 1 : 0);
}

// Custom foods are entered per serving and stored per 100 g/ml.
export function parseCustomFood(body) {
  const serving_g = num(body.serving_g, 'Serving size', 0.1, 5000);
  const per = body.per_serving || {};
  const factor = 100 / serving_g;
  const limits = { kcal: 10000, protein: 1000, carbs: 1500, fat: 1000, fiber: 500, sugar: 1000, sodium: 100000 };
  const out = {
    name: str(body.name, 'Name', 150),
    brand: str(body.brand, 'Brand', 100, { optional: true }),
    barcode: body.barcode ? normalizeBarcode(body.barcode) : null,
    serving_g,
    serving_label: str(body.serving_label, 'Serving name', 60, { optional: true }) || `${round(serving_g)} ${body.liquid ? 'ml' : 'g'}`,
    liquid: body.liquid ? 1 : 0,
  };
  for (const n of NUTRIENTS) {
    const v = num(per[n], n === 'kcal' ? 'Calories' : n, 0, limits[n], { optional: n !== 'kcal' });
    out[n] = v === null ? null : v * factor;
  }
  if (out.protein === null) out.protein = 0;
  if (out.carbs === null) out.carbs = 0;
  if (out.fat === null) out.fat = 0;
  return out;
}

export function insertFood(db, owner, source, f) {
  const cols = ['owner', 'source', 'barcode', 'name', 'brand', 'category', ...NUTRIENTS, 'serving_g', 'serving_label', 'liquid'];
  const res = db.prepare(`INSERT INTO foods(${cols.join(',')}) VALUES(${cols.map(() => '?').join(',')})`)
    .run(owner, source, ...cols.slice(2).map((c) => f[c] ?? null));
  return Number(res.lastInsertRowid);
}

export function updateFood(db, id, f) {
  const cols = ['barcode', 'name', 'brand', ...NUTRIENTS, 'serving_g', 'serving_label', 'liquid'];
  db.prepare(`UPDATE foods SET ${cols.map((c) => `${c}=?`).join(',')} WHERE id=?`).run(...cols.map((c) => f[c] ?? null), id);
}

export function normalizeBarcode(code) {
  const digits = String(code).replace(/\D/g, '');
  if (digits.length < 6 || digits.length > 14) throw new HttpError(400, 'A barcode has 6 to 14 digits.');
  return digits;
}

// Open Food Facts record -> our food. Returns nutrition:false when the record has no energy value.
export function mapOffProduct(p) {
  const n = p.nutriments || {};
  const val = (k) => {
    const v = Number(n[`${k}_100g`]);
    return Number.isFinite(v) && v >= 0 ? v : null;
  };
  let kcal = val('energy-kcal');
  if (kcal === null) {
    const kj = val('energy-kj') ?? val('energy');
    if (kj !== null) kcal = kj / 4.184;
  }
  const sodiumG = val('sodium') ?? (val('salt') !== null ? val('salt') / 2.5 : null);
  const liquid = /\d\s*(ml|cl|l|fl\.?\s?oz)\b/i.test(`${p.serving_size || ''} ${p.quantity || ''}`) ? 1 : 0;
  const serving = Number(p.serving_quantity);
  const hasServing = Number.isFinite(serving) && serving > 0 && serving <= 5000;
  const brand = Array.isArray(p.brands) ? p.brands.join(', ') : p.brands;
  const name = String(p.product_name_en || p.product_name || '').trim();
  return {
    nutrition: kcal !== null && kcal <= 950,
    food: {
      barcode: String(p.code || '').replace(/\D/g, '') || null,
      name: (name || 'Unnamed product').slice(0, 150),
      brand: brand ? String(brand).slice(0, 100) : null,
      category: 'Branded',
      kcal,
      protein: val('proteins') ?? 0,
      carbs: val('carbohydrates') ?? 0,
      fat: val('fat') ?? 0,
      fiber: val('fiber'),
      sugar: val('sugars'),
      sodium: sodiumG === null ? null : sodiumG * 1000,
      serving_g: hasServing ? serving : 100,
      serving_label: hasServing ? String(p.serving_size || `${serving} g`).slice(0, 60) : `100 ${liquid ? 'ml' : 'g'}`,
      liquid,
    },
  };
}

async function offFetch(url) {
  let res;
  try {
    res = await fetch(url, { headers: { 'User-Agent': process.env.OFF_USER_AGENT || USER_AGENT }, signal: AbortSignal.timeout(10000) });
  } catch {
    throw new HttpError(502, "Couldn't reach Open Food Facts. Check your connection and try again.", 'OFF_DOWN');
  }
  if (res.status === 429) throw new HttpError(429, 'Open Food Facts is rate limiting requests. Wait a minute and try again.', 'OFF_LIMIT');
  if (res.status !== 404 && !res.ok) throw new HttpError(502, 'Open Food Facts is unavailable right now.', 'OFF_DOWN');
  try {
    return { status: res.status, body: await res.json() };
  } catch {
    if (res.status === 404) return { status: 404, body: {} };
    throw new HttpError(502, 'Open Food Facts sent an unreadable reply.', 'OFF_DOWN');
  }
}

function cacheOff(db, food) {
  const existing = food.barcode && db.prepare("SELECT id FROM foods WHERE barcode=? AND source='off' AND owner IS NULL").get(food.barcode);
  if (existing) {
    updateFood(db, existing.id, food);
    return existing.id;
  }
  return insertFood(db, null, 'off', food);
}

export async function lookupBarcode(db, userId, raw) {
  const code = normalizeBarcode(raw);
  // UPC-A (12 digits) and its EAN-13 form (leading 0) are the same product.
  const forms = [...new Set([code, code.length === 12 ? `0${code}` : code, code.length === 13 && code[0] === '0' ? code.slice(1) : code])];
  const marks = forms.map(() => '?').join(',');
  const saved = db.prepare(`${SELECT} WHERE f.barcode IN (${marks}) AND ${visible} ORDER BY (f.owner IS NOT NULL) DESC, f.id DESC LIMIT 1`)
    .get(userId, ...forms, userId);
  if (saved) {
    touchFood(db, userId, saved.id, { scanned: 1 });
    return foodOut(getFood(db, userId, saved.id));
  }
  const { status, body } = await offFetch(`${offBase()}/api/v2/product/${code}.json?fields=${OFF_FIELDS}`);
  if (status === 404 || body.status === 0 || !body.product) {
    throw new HttpError(404, 'This barcode is not in Open Food Facts yet.', 'NOT_FOUND');
  }
  const { food, nutrition } = mapOffProduct({ code, ...body.product });
  food.barcode = code;
  if (!nutrition) {
    const err = new HttpError(422, 'The product was found but has no calorie data. Enter it from the label.', 'NO_NUTRITION');
    err.extra = { name: food.name, brand: food.brand, barcode: code };
    throw err;
  }
  const id = cacheOff(db, food);
  touchFood(db, userId, id, { scanned: 1 });
  return foodOut(getFood(db, userId, id));
}

export async function searchBranded(db, userId, q) {
  const query = str(q, 'Search', 80);
  let products;
  try {
    const { body, status } = await offFetch(`${offSearch()}?${new URLSearchParams({ q: query, page_size: '24', fields: OFF_FIELDS, langs: 'en' })}`);
    if (status === 404 || !Array.isArray(body.hits)) throw new HttpError(502, 'Search unavailable', 'OFF_DOWN');
    products = body.hits;
  } catch (err) {
    if (err.code === 'OFF_LIMIT') throw err;
    // Fall back to the classic keyword search.
    const params = new URLSearchParams({ search_terms: query, search_simple: '1', action: 'process', json: '1', page_size: '24', fields: OFF_FIELDS });
    const { body } = await offFetch(`${offBase()}/cgi/search.pl?${params}`);
    products = body.products || [];
  }
  const ids = [];
  db.exec('BEGIN');
  try {
    for (const p of products) {
      const { food, nutrition } = mapOffProduct(p);
      if (nutrition && food.barcode && food.name !== 'Unnamed product') ids.push(cacheOff(db, food));
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  return [...new Set(ids)].map((id) => foodOut(getFood(db, userId, id)));
}

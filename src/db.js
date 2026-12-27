import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const NUTRIENTS = ['kcal', 'protein', 'carbs', 'fat', 'fiber', 'sugar', 'sodium'];
const nut = NUTRIENTS.map((n) => `${n} REAL`).join(', ');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, email TEXT UNIQUE NOT NULL, pass TEXT NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS profiles(user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS foods(id INTEGER PRIMARY KEY, owner INTEGER REFERENCES users(id) ON DELETE CASCADE, source TEXT NOT NULL, barcode TEXT, name TEXT NOT NULL, brand TEXT, category TEXT, ${nut}, serving_g REAL, serving_label TEXT, liquid INTEGER DEFAULT 0, common INTEGER DEFAULT 0);
CREATE INDEX IF NOT EXISTS foods_barcode ON foods(barcode);
CREATE INDEX IF NOT EXISTS foods_owner ON foods(owner);
CREATE TABLE IF NOT EXISTS user_foods(user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, food_id INTEGER NOT NULL REFERENCES foods(id) ON DELETE CASCADE, favorite INTEGER DEFAULT 0, uses INTEGER DEFAULT 0, scanned INTEGER DEFAULT 0, last_used INTEGER DEFAULT 0, PRIMARY KEY(user_id, food_id));
CREATE TABLE IF NOT EXISTS entries(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, date TEXT NOT NULL, meal TEXT NOT NULL, food_id INTEGER, name TEXT NOT NULL, brand TEXT, qty REAL NOT NULL, unit TEXT NOT NULL, grams REAL NOT NULL, serving_g REAL, serving_label TEXT, ${nut}, source TEXT, estimated INTEGER DEFAULT 0, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS entries_day ON entries(user_id, date);
CREATE TABLE IF NOT EXISTS recipes(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, kind TEXT NOT NULL, name TEXT NOT NULL, servings REAL NOT NULL);
CREATE TABLE IF NOT EXISTS recipe_items(id INTEGER PRIMARY KEY, recipe_id INTEGER NOT NULL REFERENCES recipes(id) ON DELETE CASCADE, food_id INTEGER, name TEXT NOT NULL, grams REAL NOT NULL, ${nut});
CREATE TABLE IF NOT EXISTS water(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, date TEXT NOT NULL, ml REAL NOT NULL, ts INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS water_day ON water(user_id, date);
CREATE TABLE IF NOT EXISTS weights(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, date TEXT NOT NULL, kg REAL NOT NULL, UNIQUE(user_id, date));
CREATE TABLE IF NOT EXISTS push_subs(endpoint TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, sub TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sent(user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, key TEXT NOT NULL, PRIMARY KEY(user_id, key));
CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS ai_keys(user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, provider TEXT NOT NULL, key TEXT NOT NULL);
`;

// Everyday bulking foods: [friendly name, exact USDA row, grams per serving, serving label, is liquid]
export const COMMON = [
  ['Chicken breast, cooked', 'Chicken, breast, meat only, cooked, roasted', 172, '1 breast'],
  ['Chicken thigh, cooked', 'Chicken, thigh, meat only, cooked, roasted', 116, '1 thigh'],
  ['Ground beef 85/15, cooked', 'Beef, ground, 85% lean meat / 15% fat, patty, cooked', 113, '1 patty (4 oz)'],
  ['Ground turkey, cooked', 'Turkey, Ground, cooked', 113, '4 oz'],
  ['Salmon, cooked', 'Fish, salmon, Atlantic, farmed, cooked', 170, '1 fillet (6 oz)'],
  ['Tuna, canned in water', 'Fish, tuna, light, canned in water, drained solids', 142, '1 can, drained'],
  ['Egg, large', 'Egg, whole, raw, fresh', 50, '1 large egg'],
  ['Egg, hard-boiled', 'Egg, whole, cooked, hard-boiled', 50, '1 large egg'],
  ['Whole milk', 'Milk, whole, 3.25% milkfat, with added vitamin D', 244, '1 cup', 1],
  ['Chocolate milk, whole', 'Milk, chocolate, fluid, commercial, whole', 250, '1 cup', 1],
  ['Greek yogurt, whole milk', 'Yogurt, Greek, plain, whole milk', 170, '1 container (6 oz)'],
  ['Cottage cheese 2%', 'Cheese, cottage, lowfat, 2% milkfat', 226, '1 cup'],
  ['Cheddar cheese', 'Cheese, cheddar', 28, '1 oz'],
  ['White rice, cooked', 'Rice, white, long-grain, cooked', 158, '1 cup'],
  ['Brown rice, cooked', 'Rice, brown, long-grain, cooked', 195, '1 cup'],
  ['Pasta, cooked', 'Pasta, cooked, without added salt', 140, '1 cup'],
  ['Oats, dry', 'Cereals, oats, regular and quick, not fortified, dry', 40, '1/2 cup'],
  ['Granola', 'Cereals ready-to-eat, granola, homemade', 61, '1/2 cup'],
  ['Quinoa, cooked', 'Quinoa, cooked', 185, '1 cup'],
  ['Whole-wheat bread', 'Bread, whole-wheat', 32, '1 slice'],
  ['White bread', 'Bread, white', 29, '1 slice'],
  ['Bagel, plain', 'Bagels, plain, with calcium propionate', 105, '1 bagel'],
  ['Flour tortilla', 'Tortillas, ready-to-bake or -fry, flour, refrigerated', 49, '1 tortilla'],
  ['Potato, baked', 'Potatoes, baked, flesh and skin, without salt', 173, '1 medium'],
  ['Sweet potato, baked', 'Sweet potato, cooked, baked in skin, flesh, without salt', 114, '1 medium'],
  ['Banana', 'Bananas, raw', 118, '1 medium'],
  ['Apple', 'Apples, raw, with skin', 182, '1 medium'],
  ['Blueberries', 'Blueberries, raw', 148, '1 cup'],
  ['Strawberries', 'Strawberries, raw', 152, '1 cup'],
  ['Orange juice', 'Orange juice, raw', 248, '1 cup', 1],
  ['Dates, Medjool', 'Dates, medjool', 24, '1 date'],
  ['Avocado', 'Avocados, raw', 201, '1 avocado'],
  ['Broccoli, cooked', 'Broccoli, cooked, boiled, drained, without salt', 156, '1 cup'],
  ['Spinach, raw', 'Spinach, raw', 30, '1 cup'],
  ['Black beans, cooked', 'Beans, black, mature seeds, cooked, boiled', 172, '1 cup'],
  ['Lentils, cooked', 'Lentils, mature seeds, cooked, boiled, without salt', 198, '1 cup'],
  ['Almonds', 'Nuts, almonds', 28, '1 oz (about 23)'],
  ['Peanut butter', 'Peanut Butter, smooth', 32, '2 tbsp'],
  ['Trail mix', 'Snacks, trail mix', 38, '1/4 cup'],
  ['Chia seeds', 'Seeds, chia seeds, dried', 12, '1 tbsp'],
  ['Olive oil', 'Oil, olive, salad or cooking', 14, '1 tbsp'],
  ['Butter', 'Butter, salted', 14, '1 tbsp'],
  ['Honey', 'Honey', 21, '1 tbsp'],
  ['Hummus', 'Hummus, commercial', 30, '2 tbsp'],
  ['Whey protein powder', 'Beverages, Protein powder whey based', 32, '1 scoop'],
  ['Ice cream, vanilla', 'Ice creams, vanilla', 66, '1/2 cup'],
];

function seed(db) {
  if (db.prepare("SELECT 1 FROM meta WHERE key='seeded'").get()) return;
  const rows = JSON.parse(fs.readFileSync(path.join(here, '..', 'data', 'usda-foods.json'), 'utf8'));
  const cols = ['source', 'name', 'category', ...NUTRIENTS, 'serving_g', 'serving_label', 'liquid', 'common'];
  const ins = db.prepare(`INSERT INTO foods(${cols.join(',')}) VALUES(${cols.map(() => '?').join(',')})`);
  db.exec('BEGIN');
  const byName = new Map();
  for (const [name, cat, ...n] of rows) {
    ins.run('usda', name, cat, ...n, 100, '100 g', cat === 'Drinks' ? 1 : 0, 0);
    if (!byName.has(name)) byName.set(name, [cat, n]);
  }
  for (const [friendly, usda, grams, label, liquid] of COMMON) {
    const hit = byName.get(usda);
    if (!hit) throw new Error(`Reference food missing: ${usda}`);
    ins.run('usda', friendly, hit[0], ...hit[1], grams, label, liquid ? 1 : 0, 1);
  }
  db.prepare("INSERT INTO meta VALUES('seeded','1')").run();
  db.exec('COMMIT');
}

export function openDb(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=3000;');
  db.exec(SCHEMA);
  seed(db);
  return db;
}

export function tx(db, fn) {
  db.exec('BEGIN');
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

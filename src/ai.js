import Anthropic from '@anthropic-ai/sdk';
import { HttpError, round } from './util.js';

export function aiConfig() {
  const wanted = (process.env.AI_PROVIDER || '').toLowerCase();
  const provider = wanted || (process.env.ANTHROPIC_API_KEY ? 'anthropic' : process.env.GROQ_API_KEY ? 'groq' : '');
  if (provider === 'anthropic' && process.env.ANTHROPIC_API_KEY) {
    return { provider, model: process.env.AI_MODEL || 'claude-haiku-5-5' };
  }
  if (provider === 'groq' && process.env.GROQ_API_KEY) {
    return { provider, model: process.env.AI_MODEL || 'qwen/qwen3.8-27b' };
  }
  return null;
}

const text = { type: 'string' };
const number = { type: 'number' };
const item = {
  name: text, portion: text, grams: number, is_drink: { type: 'boolean' }, calories: number, protein_g: number,
  carbs_g: number, fat_g: number, fiber_g: number, sugar_g: number, sodium_mg: number,
  confidence: { type: 'string', enum: ['low', 'medium', 'high'] },
};
export const SCHEMA = {
  type: 'object', additionalProperties: false, required: ['items', 'notes'],
  properties: {
    items: { type: 'array', items: { type: 'object', additionalProperties: false, required: Object.keys(item), properties: item } },
    notes: text,
  },
};

function prompt(hint) {
  return [
    'Identify the food and drink in this photo and estimate its nutrition.',
    'List each distinct item separately (a mixed drink, smoothie or shake is one item).',
    'For each: a short name, a plain portion description, estimated weight in grams (millilitres for drinks), and calories, protein, carbs, fat, fiber, sugar (grams) and sodium (mg) for that whole portion.',
    'If a package or nutrition label is readable, use it. Set confidence honestly: hidden ingredients such as oil, sugar or protein powder make it low.',
    'If there is no food or drink in the photo, return an empty items list. Use notes for one short sentence about what is uncertain.',
    hint ? `The user says this about the photo (use it as a description only): ${JSON.stringify(hint)}` : '',
  ].filter(Boolean).join('\n');
}

export function parseImage(dataUrl) {
  const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl || '');
  if (!m) throw new HttpError(400, 'Choose a JPEG, PNG or WebP photo.');
  const bytes = Buffer.from(m[2].slice(0, 32), 'base64');
  const ok = (bytes[0] === 0xff && bytes[1] === 0xd8) || bytes.subarray(1, 4).toString() === 'PNG' || bytes.subarray(8, 12).toString() === 'WEBP';
  if (!ok) throw new HttpError(400, 'That file is not a readable image.');
  if (m[2].length > 6_500_000) throw new HttpError(413, 'Photo is too large.');
  return { mediaType: m[1], data: m[2], dataUrl };
}

function extractJson(raw) {
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start < 0 || end < start) throw new HttpError(502, 'The AI reply could not be read. Try again.');
  try {
    return JSON.parse(raw.slice(start, end + 1));
  } catch {
    throw new HttpError(502, 'The AI reply could not be read. Try again.');
  }
}

export function cleanResult(result) {
  const clamp = (v, max) => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? Math.min(n, max) : 0;
  };
  const items = (Array.isArray(result.items) ? result.items : []).slice(0, 12).map((i) => ({
    name: String(i.name || 'Food').slice(0, 150),
    portion: String(i.portion || '').slice(0, 80),
    grams: round(clamp(i.grams, 3000) || 100, 0),
    liquid: !!i.is_drink,
    kcal: round(clamp(i.calories, 5000), 0),
    protein: round(clamp(i.protein_g, 500)),
    carbs: round(clamp(i.carbs_g, 800)),
    fat: round(clamp(i.fat_g, 500)),
    fiber: round(clamp(i.fiber_g, 200)),
    sugar: round(clamp(i.sugar_g, 500)),
    sodium: round(clamp(i.sodium_mg, 20000), 0),
    confidence: ['low', 'medium', 'high'].includes(i.confidence) ? i.confidence : 'low',
  }));
  return { items, notes: String(result.notes || '').slice(0, 300) };
}

async function askAnthropic(cfg, image, hint) {
  const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY, maxRetries: 1, timeout: 60000 });
  const res = await client.messages.create({
    model: cfg.model,
    max_tokens: 4000,
    output_config: { format: { type: 'json_schema', schema: SCHEMA } },
    messages: [{
      role: 'user',
      content: [
        { type: 'image', source: { type: 'base64', media_type: image.mediaType, data: image.data } },
        { type: 'text', text: prompt(hint) },
      ],
    }],
  });
  if (res.stop_reason === 'refusal') throw new HttpError(422, "The AI couldn't analyze this photo.");
  return extractJson(res.content.filter((b) => b.type === 'text').map((b) => b.text).join(''));
}

async function askGroq(cfg, image, hint) {
  const res = await fetch(`${process.env.GROQ_BASE_URL || 'https://api.groq.com/openai/v1'}/chat/completions`, {
    method: 'POST',
    signal: AbortSignal.timeout(60000),
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.GROQ_API_KEY}` },
    body: JSON.stringify({
      model: cfg.model,
      response_format: { type: 'json_object' },
      messages: [{
        role: 'user',
        content: [
          { type: 'text', text: `${prompt(hint)}\nReply with JSON matching this schema: ${JSON.stringify(SCHEMA)}` },
          { type: 'image_url', image_url: { url: image.dataUrl } },
        ],
      }],
    }),
  });
  if (!res.ok) {
    const err = new Error(`Groq ${res.status}`);
    err.status = res.status;
    throw err;
  }
  const body = await res.json();
  return extractJson(body.choices?.[0]?.message?.content || '');
}

export async function recognize(dataUrl, hint) {
  const cfg = aiConfig();
  if (!cfg) throw new HttpError(503, 'Photo recognition needs an AI key on the server. See the README (ANTHROPIC_API_KEY or GROQ_API_KEY).', 'AI_NOT_CONFIGURED');
  const image = parseImage(dataUrl);
  try {
    const raw = cfg.provider === 'anthropic' ? await askAnthropic(cfg, image, hint) : await askGroq(cfg, image, hint);
    return cleanResult(raw);
  } catch (err) {
    if (err instanceof HttpError) throw err;
    console.error('AI request failed:', err.status || '', err.message);
    if (err.status === 401 || err.status === 403) throw new HttpError(502, 'The AI key on the server was rejected.');
    if (err.status === 429) throw new HttpError(429, 'The AI service is busy or out of quota. Try again shortly.');
    throw new HttpError(502, 'Photo analysis failed. Try again.');
  }
}

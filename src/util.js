export class HttpError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const bad = (msg) => new HttpError(400, msg);

export function num(value, label, min, max, { optional = false } = {}) {
  if (value === undefined || value === null || value === '') {
    if (optional) return null;
    throw bad(`${label} is required.`);
  }
  const n = Number(value);
  if (!Number.isFinite(n) || n < min || n > max) throw bad(`${label} must be between ${min} and ${max}.`);
  return n;
}

export function str(value, label, max = 200, { optional = false } = {}) {
  const s = typeof value === 'string' ? value.trim() : '';
  if (!s) {
    if (optional) return null;
    throw bad(`${label} is required.`);
  }
  if (s.length > max) throw bad(`${label} is too long.`);
  return s;
}

export function oneOf(value, label, list) {
  if (!list.includes(value)) throw bad(`${label} is not valid.`);
  return value;
}

export function isoDate(value, label = 'Date') {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw bad(`${label} must be YYYY-MM-DD.`);
  const d = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== value) throw bad(`${label} is not a real date.`);
  return value;
}

export const MEALS = ['breakfast', 'lunch', 'dinner', 'snack'];
export const round = (n, d = 1) => (n === null || n === undefined ? null : Math.round(n * 10 ** d) / 10 ** d);

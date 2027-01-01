// Calendar and pairing maths for the season. Pure functions, so they are easy to test.
export const DAY = 86400000;
export const addDays = (date, n) => new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
export const diffDays = (a, b) => Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / DAY);
export const dateIn = (tz, ms = Date.now()) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(ms);
export const PLAYOFF_WEEKS = 3;

export function firstMonday(year) {
  const jan1 = `${year}-01-01`;
  const dow = new Date(`${jan1}T00:00:00Z`).getUTCDay();
  return addDays(jan1, (8 - dow) % 7);
}

// Week 0 is the preseason (the days before the first Monday). Weeks then run Monday to Sunday.
export const defaultSeason = (year) => ({ year, start: firstMonday(year), regularWeeks: 48 });
export const lastWeek = (s) => s.regularWeeks + PLAYOFF_WEEKS;
export const weekOf = (s, date) => (date < s.start ? 0 : Math.floor(diffDays(date, s.start) / 7) + 1);
export function weekRange(s, week) {
  if (week === 0) return { start: `${s.year}-01-01`, end: addDays(s.start, -1) };
  const start = addDays(s.start, (week - 1) * 7);
  return { start, end: addDays(start, 6) };
}

// Circle-method round robin: every pair meets once in (n - 1) rounds. An odd field gets a bye.
export function roundRobin(ids, round) {
  if (ids.length < 2) return ids.map((id) => [id, null]);
  const list = ids.length % 2 ? [...ids, null] : [...ids];
  const n = list.length;
  const rest = list.slice(1);
  const r = ((round % (n - 1)) + (n - 1)) % (n - 1);
  const turned = [list[0], ...rest.slice(r), ...rest.slice(0, r)];
  const pairs = [];
  for (let i = 0; i < n / 2; i += 1) {
    const a = turned[i];
    const b = turned[n - 1 - i];
    pairs.push(a === null ? [b, null] : [a, b]);
  }
  return pairs;
}

export const isRivalryWeek = (week) => week > 0 && week % 16 === 0;

// members: [{ id, division }] in joining order.
export function pairings(members, week) {
  const ids = members.map((m) => m.id);
  if (!isRivalryWeek(week)) return roundRobin(ids, week);
  const out = [];
  const spare = [];
  for (const division of [1, 2]) {
    for (const [a, b] of roundRobin(members.filter((m) => m.division === division).map((m) => m.id), week / 16 - 1)) {
      if (b === null) spare.push(a);
      else out.push([a, b]);
    }
  }
  while (spare.length) out.push([spare.shift(), spare.shift() ?? null]);
  return out;
}

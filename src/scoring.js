// Fantasy points. Everything is calculated here, on the server, from what was actually logged.
const r1 = (n) => Math.round(n * 10) / 10;

export const RULES = {
  nutritionDays: 6, workoutDays: 5, nutritionMax: 300, workoutMax: 300,
  lines: [
    ['Nutrition', 'Up to 50 a day. Your best 6 days of the week count (300).'],
    ['Logging the day', '10, once you log 2 foods or half your calorie goal.'],
    ['Calories', '20 within 7% of YOUR goal, fading to 0 at 30% off. Eating less earns less.'],
    ['Protein', 'Up to 14, in proportion to your protein goal.'],
    ['Carbs and fat', '3 each within 25% of your goals.'],
    ['Workouts', 'Up to 300 a week. Your best 5 training days count.'],
    ['Training day', '35 for a workout of 3+ sets, 15+ minutes, or a total lifted.'],
    ['Volume', '1 per set (or per 3 minutes), up to 20 a day.'],
    ['Records', '5 per personal record, up to 10 a week.'],
    ['Progress', '15 for lifting more volume than your own 4-week average.'],
    ['Your training goal', '15 for reaching your own weekly training days. The bonus always needs at least 3 days and never more than 5.'],
    ['Fair play', 'Log each day by the end of the next one or it does not score, and editing older food stops it scoring. Goal changes start the following week.'],
    ['Rest', 'One food day and two training days never count against you, so Shabbat costs nothing.'],
  ],
};

const closeness = (ratio) => Math.max(0, Math.min(1, (0.3 - Math.abs(ratio - 1)) / 0.23));

export function nutritionDay(totals, foods, goals) {
  if (!foods || !goals?.calories) return { points: 0, logged: false, onTarget: false, protein: false };
  const logged = foods >= 2 || totals.kcal >= goals.calories * 0.5;
  if (!logged) return { points: 0, logged, onTarget: false, protein: false };
  const ratio = (k, g) => (g ? totals[k] / g : 0);
  const near = (x) => (Math.abs(x - 1) <= 0.25 ? 3 : 0);
  const cal = closeness(ratio('kcal', goals.calories));
  const points = 10 + 20 * cal + 14 * Math.min(1, ratio('protein', goals.protein)) + near(ratio('carbs', goals.carbs)) + near(ratio('fat', goals.fat));
  return { points: r1(points), logged, onTarget: cal === 1, protein: ratio('protein', goals.protein) >= 0.95 };
}

// day: { sets, minutes, volume }
export function workoutDay(day) {
  const totalOnly = day && !day.sets && day.volume > 0;
  if (!day || (day.sets < 3 && day.minutes < 15 && !totalOnly)) return 0;
  return 35 + Math.min(20, Math.max(day.sets, Math.floor(day.minutes / 3)));
}

const best = (list, n) => [...list].sort((a, b) => b - a).slice(0, n).reduce((s, x) => s + x, 0);

// days: [{ nutrition, workout }], extra: { prs, volume, baseline, trainingGoal }
export function weekScore(days, { prs = 0, volume = 0, baseline = 0, trainingGoal = 4 } = {}) {
  const nutrition = r1(best(days.map((d) => d.nutrition), RULES.nutritionDays));
  const trained = days.filter((d) => d.workout > 0).length;
  const bonus = {
    records: trained ? Math.min(10, prs * 5) : 0,
    progress: baseline > 0 && volume > baseline ? 15 : 0,
    goal: trained >= Math.max(3, Math.min(5, trainingGoal)) ? 15 : 0,
  };
  const workout = Math.min(RULES.workoutMax, best(days.map((d) => d.workout), RULES.workoutDays) + bonus.records + bonus.progress + bonus.goal);
  return { nutrition, workout, total: r1(nutrition + workout), trained, bonus };
}

// Lifetime levels: each one needs a little more than the last.
export const xpForLevel = (level) => 100 * (level - 1) + 25 * (level - 1) ** 2;
export function levelFor(xp) {
  let level = 1;
  while (xp >= xpForLevel(level + 1)) level += 1;
  return { level, xp, into: xp - xpForLevel(level), need: xpForLevel(level + 1) - xpForLevel(level) };
}

export const RARITY_XP = { common: 10, uncommon: 25, rare: 50, epic: 100, legendary: 250 };
const b = (id, name, rarity, stat, target, desc) => ({ id, name, rarity, stat, target, desc });
export const BADGES = [
  b('first-meal', 'First Meal Logged', 'common', 'foods', 1, 'Log your first food.'),
  b('first-workout', 'First Workout', 'common', 'workouts', 1, 'Finish your first workout.'),
  b('foods-100', 'Food Journal', 'uncommon', 'foods', 100, 'Log 100 foods.'),
  b('streak-3', 'Warming Up', 'common', 'streak', 3, 'Log food 3 days in a row. Saturdays never break it.'),
  b('streak-7', 'Seven-Day Consistency', 'uncommon', 'streak', 7, 'Log 7 days in a row.'),
  b('streak-14', 'Fourteen-Day Consistency', 'rare', 'streak', 14, 'Log 14 days in a row.'),
  b('streak-30', 'Month of Discipline', 'epic', 'streak', 30, 'Log 30 days in a row.'),
  b('streak-100', 'Unbreakable', 'legendary', 'streak', 100, 'Log 100 days in a row.'),
  b('target-7', 'On the Number', 'uncommon', 'onTarget', 7, 'Hit your calorie goal on 7 days.'),
  b('target-50', 'Dialed In', 'epic', 'onTarget', 50, 'Hit your calorie goal on 50 days.'),
  b('protein-7', 'Protein Consistency', 'uncommon', 'protein', 7, 'Reach your protein goal on 7 days.'),
  b('protein-50', 'Protein Machine', 'epic', 'protein', 50, 'Reach your protein goal on 50 days.'),
  b('perfect-week', 'Perfect Tracking Week', 'rare', 'perfectWeeks', 1, 'Log 6 days in one week.'),
  b('perfect-10', 'Clockwork', 'epic', 'perfectWeeks', 10, 'Ten perfect tracking weeks.'),
  b('workouts-10', 'Regular', 'common', 'workouts', 10, '10 workouts.'),
  b('workouts-25', '25 Workouts', 'uncommon', 'workouts', 25, '25 workouts.'),
  b('workouts-50', '50 Workouts', 'rare', 'workouts', 50, '50 workouts.'),
  b('workouts-100', '100 Workouts', 'epic', 'workouts', 100, '100 workouts.'),
  b('sets-500', 'Set Collector', 'rare', 'sets', 500, 'Complete 500 sets.'),
  b('pr-1', 'Personal Record', 'common', 'prs', 1, 'Beat one of your own records.'),
  b('pr-25', 'Record Breaker', 'epic', 'prs', 25, '25 personal records.'),
  b('win-1', 'First Victory', 'common', 'wins', 1, 'Win a weekly matchup.'),
  b('win-10', 'Competitor', 'rare', 'wins', 10, 'Win 10 matchups.'),
  b('win-25', 'Powerhouse', 'epic', 'wins', 25, 'Win 25 matchups.'),
  b('comeback', 'Comeback', 'rare', 'comebacks', 1, 'Win a week you trailed on Thursday.'),
  b('score-500', '500 Club', 'epic', 'bestWeek', 500, 'Score 500 points in one week.'),
  b('level-10', 'Level 10', 'uncommon', 'level', 10, 'Reach level 10.'),
  b('level-25', 'Level 25', 'epic', 'level', 25, 'Reach level 25.'),
  b('division', 'Division Champion', 'epic', 'divisionTitles', 1, 'Finish the regular season on top of your division.'),
  b('champion', 'League Champion', 'legendary', 'titles', 1, 'Win the championship.'),
  b('champion-5', 'Five-Time Champion', 'legendary', 'titles', 5, 'Win five championships.'),
];

// Profile looks are earned by level or badge. Nothing is for sale.
const c = (id, name, need) => ({ id, name, need });
export const COSMETICS = {
  frame: [c('none', 'No frame'), c('bronze', 'Bronze frame', { level: 5 }), c('silver', 'Silver frame', { level: 10 }), c('gold', 'Gold frame', { level: 20 }), c('diamond', 'Diamond frame', { level: 35 })],
  name: [c('plain', 'White name'), c('ice', 'Ice name', { badge: 'streak-14' }), c('gold', 'Gold name', { badge: 'champion' })],
  title: [c('rookie', 'Rookie'), c('grinder', 'Grinder', { badge: 'workouts-25' }), c('ironclad', 'Ironclad', { badge: 'workouts-100' }), c('champion', 'Champion', { badge: 'champion' }), c('legend', 'Legend', { level: 50 })],
  background: [c('plain', 'Plain'), c('turf', 'Home turf', { level: 8 }), c('arena', 'Arena lights', { level: 15 }), c('trophy', 'Trophy room', { badge: 'division' })],
};
export const unlocked = (item, level, badges) => !item.need || (item.need.level ? level >= item.need.level : badges.has(item.need.badge));

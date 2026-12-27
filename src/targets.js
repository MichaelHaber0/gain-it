// Daily target estimates. Mifflin-St Jeor resting energy x activity factor, adjusted for the objective.
// These are estimates for healthy adults, not medical prescriptions.
export const ACTIVITY = { sedentary: 1.2, light: 1.375, moderate: 1.55, very: 1.725, extra: 1.9 };
const KCAL_PER_KG = 7700;
const PROTEIN_PER_KG = { gain: 1.8, maintain: 1.6, lose: 2.0 };
const SEX_CONSTANT = { male: 5, female: -161, unspecified: -78 };

export function bmi(weightKg, heightCm) {
  return weightKg / (heightCm / 100) ** 2;
}

export function calculateTargets({ age, sex = 'unspecified', height_cm, weight_kg, activity, objective, rate_kg_week }) {
  const bmr = 10 * weight_kg + 6.25 * height_cm - 5 * age + SEX_CONSTANT[sex];
  const tdee = bmr * ACTIVITY[activity];
  const rate = objective === 'maintain' ? 0 : Math.min(rate_kg_week ?? 0.25, objective === 'lose' ? 0.75 : 1);
  const delta = (rate * KCAL_PER_KG) / 7;
  let calories = objective === 'gain' ? tdee + delta : objective === 'lose' ? tdee - delta : tdee;
  if (objective === 'lose') calories = Math.max(calories, bmr, sex === 'male' ? 1500 : 1200);
  calories = Math.round(calories / 10) * 10;
  const protein = Math.round(Math.min(PROTEIN_PER_KG[objective] * weight_kg, (calories * 0.35) / 4));
  const fat = Math.round(Math.max((calories * 0.25) / 9, Math.min(0.6 * weight_kg, (calories * 0.35) / 9)));
  const carbs = Math.max(0, Math.round((calories - protein * 4 - fat * 9) / 4));
  return {
    bmr: Math.round(bmr),
    tdee: Math.round(tdee),
    calories,
    protein,
    carbs,
    fat,
    water_ml: Math.round((weight_kg * 35) / 50) * 50,
  };
}

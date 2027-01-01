// The exercise list. The kind decides what a set records:
// w weight and reps, b bodyweight (added weight optional), t time, c cardio (time and distance).
const of = (kind, names) => names.split('|').map((name) => [name, kind]);

export const LIBRARY = [
  ['Chest', [
    ...of('w', 'Bench press|Incline bench press|Decline bench press|Dumbbell bench press|Incline dumbbell press|Decline dumbbell press|Machine chest press|Incline machine press|Hammer strength chest press|Smith machine bench press|Smith machine incline press|Floor press|Landmine press|Svend press|Chest fly|Incline dumbbell fly|Pec deck|Cable fly|Low cable fly|High cable fly|Cable crossover|Dumbbell pullover'),
    ...of('b', 'Push-up|Incline push-up|Decline push-up|Wide push-up|Clap push-up|Dip'),
  ]],
  ['Back', [
    ...of('w', 'Deadlift|Sumo deadlift|Rack pull|Snatch-grip deadlift|Deficit deadlift|Barbell row|Pendlay row|Yates row|Dumbbell row|Chest-supported row|T-bar row|Meadows row|Seal row|Landmine row|Kettlebell row|Seated cable row|Wide cable row|Machine row|Hammer strength row|Lat pulldown|Wide-grip pulldown|Close-grip pulldown|Reverse-grip pulldown|Single-arm pulldown|Straight-arm pulldown|Assisted pull-up|Good morning'),
    ...of('b', 'Pull-up|Chin-up|Neutral-grip pull-up|Muscle-up|Inverted row|Back extension|Superman'),
  ]],
  ['Shoulders', [
    ...of('w', 'Overhead press|Seated barbell press|Dumbbell shoulder press|Arnold press|Machine shoulder press|Smith machine shoulder press|Push press|Landmine shoulder press|Lateral raise|Cable lateral raise|Machine lateral raise|Front raise|Plate front raise|Cable front raise|Rear delt fly|Reverse pec deck|Bent-over rear delt raise|Face pull|Upright row|Shrug|Dumbbell shrug|Trap bar shrug|Cable shrug|Y raise|Cuban press|External rotation|Internal rotation'),
    ...of('b', 'Pike push-up|Handstand push-up'),
  ]],
  ['Biceps', of('w', 'Barbell curl|EZ-bar curl|Dumbbell curl|Alternating dumbbell curl|Hammer curl|Cross-body hammer curl|Incline dumbbell curl|Preacher curl|Machine preacher curl|Concentration curl|Cable curl|Rope hammer curl|Bayesian curl|Spider curl|Drag curl|Reverse curl|Zottman curl|21s')],
  ['Triceps', [
    ...of('w', 'Triceps pushdown|Rope pushdown|Single-arm pushdown|Overhead triceps extension|Overhead cable extension|Skull crusher|Close-grip bench press|JM press|French press|Dumbbell kickback|Cable kickback|Machine dip|Triceps extension machine'),
    ...of('b', 'Bench dip|Triceps dip|Diamond push-up'),
  ]],
  ['Legs', [
    ...of('w', 'Back squat|Front squat|Box squat|Pause squat|Goblet squat|Zercher squat|Overhead squat|Safety bar squat|Hack squat|Pendulum squat|Belt squat|Smith machine squat|Leg press|Single-leg press|Leg extension|Lunge|Walking lunge|Reverse lunge|Lateral lunge|Curtsy lunge|Bulgarian split squat|Split squat|Step-up|Trap bar deadlift'),
    ...of('b', 'Air squat|Jump squat|Pistol squat|Sissy squat|Box jump|Broad jump'),
    ...of('t', 'Wall sit'),
  ]],
  ['Glutes and hamstrings', [
    ...of('w', 'Romanian deadlift|Dumbbell Romanian deadlift|Stiff-leg deadlift|Single-leg Romanian deadlift|Leg curl|Lying leg curl|Seated leg curl|Standing leg curl|Hip thrust|Barbell glute bridge|Glute kickback machine|Cable glute kickback|Cable pull-through|Hip abduction|Hip adduction|Sumo squat|Kettlebell swing|Reverse hyperextension'),
    ...of('b', 'Glute bridge|Single-leg glute bridge|Nordic curl|Glute-ham raise|Frog pump|Fire hydrant|Donkey kick'),
  ]],
  ['Calves', [
    ...of('w', 'Calf raise|Standing calf raise|Seated calf raise|Leg press calf raise|Smith machine calf raise|Donkey calf raise'),
    ...of('b', 'Single-leg calf raise|Tibialis raise'),
  ]],
  ['Abs and core', [
    ...of('w', 'Cable crunch|Machine crunch|Russian twist|Pallof press|Cable woodchop|Dumbbell side bend'),
    ...of('b', 'Crunch|Sit-up|Decline sit-up|Bicycle crunch|Reverse crunch|V-up|Toe touch|Leg raise|Hanging leg raise|Hanging knee raise|Toes to bar|Ab wheel rollout|Dead bug|Bird dog|Dragon flag'),
    ...of('t', 'Plank|Side plank|Hollow hold|L-sit|Mountain climber|Flutter kick'),
  ]],
  ['Forearms and grip', [
    ...of('w', 'Wrist curl|Reverse wrist curl|Wrist roller'),
    ...of('t', "Farmer's carry|Suitcase carry|Dead hang|Plate pinch"),
  ]],
  ['Full body and Olympic', [
    ...of('w', 'Clean|Power clean|Hang clean|Clean and jerk|Clean and press|Snatch|Power snatch|Hang snatch|Jerk|Thruster|Dumbbell snatch|Kettlebell clean and press|Turkish get-up|Man maker|Devil press|Wall ball|Medicine ball slam'),
    ...of('b', 'Burpee|Tire flip'),
    ...of('t', 'Sled push|Sled pull|Battle ropes|Bear crawl'),
  ]],
  ['Cardio', of('c', 'Running|Treadmill|Incline walk|Walking|Jogging|Sprints|Cycling|Stationary bike|Assault bike|Rowing machine|Elliptical|Stair climber|Swimming|Jump rope|Hiking|Ski erg|HIIT|Boxing|Kickboxing|Dancing')],
  ['Sports', of('c', 'Basketball|Football|Soccer|Baseball|Softball|Tennis|Pickleball|Volleyball|Hockey|Golf|Wrestling|Martial arts|Climbing|Skiing|Snowboarding|Skating|Surfing|Handball|Racquetball|Frisbee')],
  ['Stretch and mobility', of('t', 'Stretching|Yoga|Pilates|Foam rolling|Mobility work')],
];

export const EXERCISES = LIBRARY.flatMap(([group, items]) => items.map(([name, kind]) => ({ name, kind, group })));
export const KINDS = new Map(EXERCISES.map((e) => [e.name, e.kind]));

// Ready-made days, so a workout can start with one tap.
export const TEMPLATES = [
  ['Push', ['Bench press', 'Overhead press', 'Incline dumbbell press', 'Lateral raise', 'Triceps pushdown']],
  ['Pull', ['Deadlift', 'Pull-up', 'Barbell row', 'Face pull', 'Barbell curl']],
  ['Legs', ['Back squat', 'Romanian deadlift', 'Leg press', 'Leg curl', 'Calf raise']],
  ['Upper', ['Bench press', 'Barbell row', 'Overhead press', 'Lat pulldown', 'Dumbbell curl', 'Triceps pushdown']],
  ['Full body', ['Back squat', 'Bench press', 'Barbell row', 'Overhead press', 'Plank']],
  ['Cardio', ['Running']],
];

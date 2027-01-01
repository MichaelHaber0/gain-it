"""Browser test on an iPhone: every screen and main button in Safari's engine (WebKit),
then live barcode scanning with a fake camera (Chromium, the only engine that can fake one).

Run:  python3 test/e2e.py [screenshot-folder]      (needs: pip install playwright pillow, and ffmpeg)
Food database and AI calls go to local stand-ins (test/mocks.js).
"""
import os, re, shutil, subprocess, sys, tempfile, traceback
from PIL import Image, ImageDraw
from playwright.sync_api import sync_playwright, expect

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = 3217
BASE = f'http://127.0.0.1:{PORT}'
TMP = tempfile.mkdtemp(prefix='gainit-e2e-')
SHOTS = sys.argv[1] if len(sys.argv) > 1 else os.path.join(TMP, 'shots')
os.makedirs(SHOTS, exist_ok=True)
expect.set_options(timeout=8000)

def ean13_image(code, path):
    L = ['0001101','0011001','0010011','0111101','0100011','0110001','0101111','0111011','0110111','0001011']
    G = ['0100111','0110011','0011011','0100001','0011101','0111001','0000101','0010001','0001001','0010111']
    R = [''.join('1' if c == '0' else '0' for c in x) for x in L]
    P = ['LLLLLL','LLGLGG','LLGGLG','LLGGGL','LGLLGG','LGGLLG','LGGGLL','LGLGLG','LGLGGL','LGGLGL']
    d = [int(c) for c in code]
    bits = '101' + ''.join((L if P[d[0]][i] == 'L' else G)[d[i + 1]] for i in range(6)) + '01010' + ''.join(R[x] for x in d[7:]) + '101'
    im = Image.new('RGB', (1280, 720), 'white'); dr = ImageDraw.Draw(im)
    x = (1280 - 95 * 6) // 2
    for i, b in enumerate(bits):
        if b == '1': dr.rectangle([x + i * 6, 220, x + i * 6 + 5, 500], fill='black')
    im.save(path)

ean13_image('4006381333931', f'{TMP}/bar.png')
ean13_image('7622210449283', f'{TMP}/unknown.png')
subprocess.run(['ffmpeg', '-loglevel', 'error', '-y', '-loop', '1', '-i', f'{TMP}/bar.png', '-t', '2', '-r', '10', '-pix_fmt', 'yuv420p', f'{TMP}/cam.y4m'], check=True)
Image.new('RGB', (900, 700), (180, 120, 60)).save(f'{TMP}/meal.jpg')
for name, shade in [('body', (60, 90, 140)), ('body2', (130, 80, 50))]:
    im = Image.new('RGB', (900, 1200), shade); dr = ImageDraw.Draw(im)
    dr.ellipse([360, 130, 540, 330], fill=(232, 200, 170)); dr.rounded_rectangle([290, 350, 610, 1050], radius=90, fill=(232, 200, 170)); im.save(f'{TMP}/{name}.jpg')

def start_server():
    env = {**os.environ, 'DB_FILE': f'{TMP}/app.db', 'PORT': str(PORT)}
    p = subprocess.Popen(['node', '--disable-warning=ExperimentalWarning', 'test/e2e-server.js'], cwd=ROOT, env=env, stdout=subprocess.PIPE, text=True)
    assert p.stdout.readline().strip() == 'ready'
    return p

errors, passed = [], []

def step(name):
    passed.append(name); print('ok -', name, flush=True)

def shot(page, name):
    page.wait_for_timeout(450)
    page.screenshot(path=f'{SHOTS}/{name}.png', scale='css' if name.startswith('size-') else 'device')

def fits(page, where):
    over = page.evaluate('document.documentElement.scrollWidth - window.innerWidth')
    wide = over > 0 and page.evaluate("[...document.querySelectorAll('#view *')].filter(e => e.getBoundingClientRect().right > innerWidth + .4).slice(0, 6).map(e => e.tagName + '.' + e.className + ' ' + (e.type || '') + ' ' + e.getBoundingClientRect().right)")
    assert over <= 0, f'{where}: page is {over}px wider than the screen {wide}'

def go(page, path):
    page.goto(f'{BASE}/{path}')
    page.wait_for_selector('#view > *:not(.spinner)')

def toast(page, text):
    expect(page.locator('#toasts')).to_contain_text(text)

def closed(page):
    expect(page.locator('.overlay')).to_have_count(0)

def btn(scope, name, exact=True):
    return scope.get_by_role('button', name=name, exact=exact)

def run(page):
    sheet = lambda: page.locator('.sheet').last
    row = lambda text: page.locator('#view .item', has_text=text).first
    close = lambda: (btn(sheet(), 'Close').click(), closed(page))
    add_to = re.compile('^Add to ')

    # ---- account and onboarding
    page.goto(BASE); expect(page.locator('[data-install]')).to_contain_text('Add to Home Screen'); shot(page, '00-home-screen'); fits(page, 'home screen steps')
    btn(page, 'Continue in the browser').click()
    page.wait_for_selector('form.auth'); shot(page, '00-sign-in')
    page.fill('[name=email]', 'me@example.test'); page.fill('[name=password]', 'testpass-123'); page.fill('[name=username]', 'Tester')
    page.locator('button[type=submit]').click()
    page.wait_for_url('**/#/onboarding')
    btn(page, 'Continue').click()
    page.fill('[name=age]', '28'); page.select_option('[name=sex]', 'male'); page.fill('[name=feet]', '5'); page.fill('[name=inches]', '11')
    btn(page, 'Continue').click()
    page.fill('[name=weight]', '150'); page.fill('[name=target]', '170')
    btn(page, 'Back').click(); expect(page.locator('[name=age]')).to_have_value('28'); btn(page, 'Continue').click()
    expect(page.locator('[name=weight]')).to_have_value('150')
    btn(page, 'Continue').click()
    page.select_option('[name=activity]', 'moderate'); page.select_option('[name=objective]', 'gain')
    btn(page, 'Continue').click()
    expect(page.locator('[name=water]')).not_to_have_value('')
    btn(page, 'Continue').click()
    calories = int(page.input_value('[name=calories]'))
    assert 2500 < calories < 3600, calories
    shot(page, '01-targets'); fits(page, 'onboarding')
    btn(page, 'Start tracking').click()
    page.wait_for_url('**/#/home')
    expect(page.locator('[data-remaining]')).to_have_text(f'{calories:,}')
    step('register, onboarding, Back keeps values, Home Screen steps come first, Today shows the calculated goal')

    # ---- water and weight
    water = page.locator('[data-water-total]')
    page.locator('.more > summary').click()
    page.click('[data-water="16"]'); expect(water).to_contain_text('16 fl oz of')
    page.click('#toasts button'); expect(water).to_have_text(re.compile(r'^0 fl oz of'))
    page.click('[data-water="24"]'); expect(water).to_have_text(re.compile(r'^24 fl oz of'))
    page.locator('[data-weight-card]').click(); page.wait_for_url('**/#/weight'); btn(page, 'Log weight').click()
    sheet().get_by_label('Weight', exact=True).fill('151'); btn(sheet(), 'Save weight').click(); closed(page)
    closed(page); go(page, '#/home'); expect(page.locator('[data-weight-card]')).to_contain_text('151 lb')
    step('water quick add and undo, weigh-in')

    # ---- search, quick plus, detail sheet, units, favorite
    go(page, '#/add?meal=breakfast')
    expect(page.locator('[data-food="Banana"]')).to_be_visible()
    btn(page, 'Quick add Banana').click(); toast(page, 'Added to breakfast')
    page.get_by_label('Search foods').fill('chicken breast')
    page.locator('[data-food="Chicken breast, cooked"]').click()
    expect(sheet().locator('[data-n=kcal]')).to_have_text('284')
    btn(sheet(), 'More').click(); expect(sheet().locator('[name=qty]')).to_have_value('1.5'); btn(sheet(), 'Less').click()
    expect(sheet().locator('[data-n=kcal]')).to_have_text('284')
    sheet().locator('select[name=unit]').select_option('oz'); expect(sheet().locator('[name=qty]')).to_have_value('6.07')
    sheet().locator('[name=qty]').fill('8'); expect(sheet().locator('[data-n=kcal]')).to_have_text('374')
    expect(sheet()).to_contain_text('Sodium')
    btn(sheet(), 'Favorite').click(); toast(page, 'Saved to favorites')
    btn(sheet(), 'Lunch').click()
    shot(page, '03-food'); fits(page, 'food sheet')
    expect(btn(sheet(), 'Add to Lunch')).to_be_in_viewport()
    btn(sheet(), 'Add to Lunch').click(); closed(page)
    page.get_by_label('Search foods').fill('')
    btn(page, 'Favorites').click(); expect(page.get_by_text('Bulking staples')).to_have_count(0); expect(page.locator('[data-food="Chicken breast, cooked"]')).to_be_visible()
    btn(page, 'Suggested').click(); expect(page.locator('#view h2', has_text='Recent')).to_be_visible()
    step('search, one-tap add, amount stepper, units, favorite, recent')

    # ---- category browsing and branded search
    btn(page, 'Fruit').click(); expect(page.locator('#view .list .item').first).to_be_visible()
    btn(page, 'Fruit ✕').click()
    page.get_by_label('Search foods').fill('protein bar'); page.locator('[data-branded]').click()
    expect(page.locator('[data-food="Test Protein Bar"]')).to_be_visible()
    page.get_by_label('Search foods').fill('')
    step('categories and branded product search')

    # ---- custom food, edit it, quick add
    btn(page, 'Create a food').click()
    for label, value in [('Name', 'Mass shake'), ('Serving name', '1 bottle'), ('Serving size (g or ml)', '500'), ('Calories', '900'), ('Protein (g)', '50'), ('Carbs (g)', '110'), ('Fat (g)', '28')]:
        sheet().get_by_label(label, exact=True).fill(value)
    sheet().get_by_label('This is a drink').check()
    btn(sheet(), 'Save food').click()
    expect(sheet().locator('[data-n=kcal]')).to_have_text('900')
    sheet().locator('summary').click(); btn(sheet(), 'Edit food').click(); sheet().get_by_label('Calories', exact=True).fill('950'); btn(sheet(), 'Save food').click()
    expect(sheet().locator('[data-n=kcal]')).to_have_text('950')
    btn(sheet(), add_to).click(); closed(page)
    btn(page, 'My foods').click(); expect(page.locator('[data-food="Mass shake"]')).to_be_visible()
    btn(page, 'Quick add calories').click(); sheet().get_by_label('What did you have?').fill('Deli sandwich'); sheet().get_by_label('Calories', exact=True).fill('600'); sheet().get_by_label('Protein (g)').fill('30')
    btn(sheet(), 'Add to diary').click(); closed(page)
    step('custom food create and edit, quick add')

    # ---- barcode in Safari: from a photo, typed number, unknown product
    go(page, '#/scan?meal=snack')
    page.get_by_label('Scan from a photo').set_input_files(f'{TMP}/bar.png')
    expect(sheet().locator('h3')).to_have_text('Test Protein Bar', timeout=20000)
    expect(sheet().locator('[data-n=kcal]')).to_have_text('228')
    shot(page, '04-scanned')
    sheet().locator('[name=qty]').fill('2'); expect(sheet().locator('[data-n=kcal]')).to_have_text('456')
    btn(sheet(), add_to).click(); closed(page)
    page.get_by_label('Scan from a photo').set_input_files(f'{TMP}/unknown.png')
    expect(page.locator('[data-status]')).to_contain_text("isn't in the database")
    btn(page, 'Create this product').click()
    expect(sheet().get_by_label('Barcode (optional)')).to_have_value('7622210449283')
    sheet().get_by_label('Name', exact=True).fill('Corner store cookie'); sheet().get_by_label('Calories', exact=True).fill('210')
    btn(sheet(), 'Save food').click(); close()
    btn(page, 'Type it').click(); page.get_by_label('Barcode number').fill('7622210449283'); btn(page, 'Look up').click()
    expect(sheet().locator('h3')).to_have_text('Corner store cookie'); close()
    expect(page.locator('#view [data-food="Test Protein Bar"]')).to_be_visible()
    shot(page, '05-scan'); fits(page, 'scan')
    step('Safari barcode reader: from a photo and by number, unknown code, scan history')

    # ---- photo recognition: review, correct, confirm
    go(page, '#/photo?meal=dinner')
    page.get_by_label('Choose photo').set_input_files(f'{TMP}/meal.jpg')
    btn(page, 'Analyze photo').click()
    cards = page.locator('[data-estimate]')
    expect(cards).to_have_count(2)
    expect(cards.first).to_contain_text('estimate')
    expect(page.locator('#view')).to_contain_text('not measurements')
    cards.first.get_by_label('Portion weight').fill('300'); expect(cards.first.get_by_label('Calories', exact=True)).to_have_value('496')
    btn(cards.nth(1), 'Swap for a database food').click()
    sheet().get_by_label('Search foods').fill('brown rice'); sheet().locator('[data-food="Brown rice, cooked"]').click()
    expect(cards.nth(1).get_by_label('Food name')).to_have_value('Brown rice, cooked')
    shot(page, '06-photo'); fits(page, 'photo')
    assert not page.evaluate("fetch('/api/day?date='+new Date().toLocaleDateString('en-CA')).then(r=>r.json()).then(d=>d.entries.some(e=>e.estimated))"), 'nothing may be logged before confirming'
    btn(page, 'Confirm and save').click()
    page.wait_for_url('**/#/diary**')
    expect(page.locator('[data-entry="Grilled chicken"]')).to_be_visible()
    step('photo estimate: review, rescale, swap food, confirm')

    # ---- diary: edit, duplicate, move, delete, days, meals
    kcal = page.locator('[data-total=kcal]')
    total = lambda: int(kcal.inner_text().replace(',', ''))
    before = total()
    page.locator('[data-entry="Banana"]').click(); sheet().get_by_label('Amount', exact=True).fill('2'); btn(sheet(), 'Save changes').click(); closed(page)
    expect(kcal).not_to_have_text(f'{before:,}')
    assert total() > before
    page.locator('[data-entry="Banana"]').click(); btn(sheet(), 'Duplicate').click(); closed(page)
    expect(page.locator('[data-entry="Banana"]')).to_have_count(2)
    page.locator('[data-entry="Banana"]').last.click(); btn(sheet(), 'Snacks').click(); btn(sheet(), 'Save changes').click(); closed(page)
    expect(page.locator('[data-meal=snack] [data-entry="Banana"]')).to_have_count(1)
    page.locator('[data-meal=snack] [data-entry="Banana"]').click(); btn(sheet(), 'Delete').click(); closed(page)
    expect(page.locator('[data-entry="Banana"]')).to_have_count(1)
    page.click('#toasts button'); expect(page.locator('[data-entry="Banana"]')).to_have_count(2)
    page.locator('[data-entry="Deli sandwich"]').click(); sheet().locator('summary').click(); sheet().get_by_label('Calories', exact=True).fill('650'); btn(sheet(), 'Save changes').click(); closed(page)
    expect(page.locator('[data-entry="Deli sandwich"]')).to_contain_text('650')
    shot(page, '07-diary'); fits(page, 'diary')
    btn(page, 'Lunch options').click(); sheet().locator('.item', has_text='Save as meal').click()
    sheet().get_by_label('Meal name').fill('Chicken lunch'); btn(sheet(), 'Save meal').click(); closed(page)
    btn(page, 'Previous day').click(); expect(kcal).to_have_text('0')
    btn(page, 'Saved').click(); sheet().locator('.item', has_text='Chicken lunch').click(); closed(page)
    expect(kcal).to_have_text('374')
    btn(page, 'Next day').click(); expect(page.locator('[data-day]')).to_have_text('Today')
    step('diary edit, duplicate, move, delete + undo, correction, save meal, previous day')

    # ---- recipes
    go(page, '#/meals'); page.locator('a.btn', has_text='New meal or recipe').click()
    page.get_by_label('Name', exact=True).fill('PB oat bowl'); page.get_by_label('Servings this makes').fill('2')
    for food in ['Oats, dry', 'Peanut butter']:
        btn(page, 'Add ingredient').click(); sheet().get_by_label('Search foods').fill(food); sheet().locator(f'[data-food="{food}"]').click(); closed(page)
    page.get_by_label('Oats, dry grams').fill('100')
    total_kcal = int(page.locator('[data-total="Total-kcal"]').inner_text().replace(',', ''))
    per = int(page.locator('[data-total="Per serving-kcal"]').inner_text().replace(',', ''))
    assert total_kcal > 500 and abs(per * 2 - total_kcal) <= 1, (total_kcal, per)
    shot(page, '08-recipe'); fits(page, 'recipe')
    btn(page, 'Save').click(); page.wait_for_url('**/#/meals')
    page.locator('[data-recipe="PB oat bowl"]').click(); btn(sheet(), 'Add to diary').click(); closed(page)
    page.locator('[data-recipe="PB oat bowl"]').click(); sheet().locator('a', has_text='Edit').click()
    page.get_by_label('Name', exact=True).fill('PB oats'); btn(page, 'Save').click()
    page.locator('[data-recipe="PB oats"]').click(); btn(sheet(), 'Delete').click(); btn(sheet(), 'Delete').click()
    expect(page.locator('[data-recipe="PB oats"]')).to_have_count(0); closed(page)
    expect(page.locator('[data-recipe="Chicken lunch"]')).to_be_visible()
    step('recipe from ingredients, log, rename, delete')

    # ---- water screen
    go(page, '#/water')
    btn(page, 'Custom amount').click(); sheet().get_by_label('Custom amount').fill('1'); sheet().get_by_label('Unit').select_option('l'); btn(sheet(), 'Add water').click(); closed(page); toast(page, 'of water')
    expect(btn(page, 'Delete water entry')).to_have_count(2)
    btn(page, 'Delete water entry').first.click(); expect(btn(page, 'Delete water entry')).to_have_count(1)
    row('Daily goal').click(); sheet().get_by_label('Daily water goal').fill('100'); btn(sheet(), 'Save goal').click(); closed(page)
    expect(page.locator('#view')).to_contain_text('of 100 fl oz')
    row('Daily goal').click(); expect(sheet().get_by_label('Daily water goal')).to_have_value('100'); close()
    shot(page, '09-water'); fits(page, 'water')
    step('water custom amount, delete, goal, history')

    # ---- weight screen
    go(page, '#/weight')
    yesterday = page.evaluate("new Date(Date.now()-86400000).toLocaleDateString('en-CA')")
    btn(page, 'Log weight').click(); sheet().get_by_label('Weight', exact=True).fill('149'); sheet().get_by_label('Date', exact=True).fill(yesterday); btn(sheet(), 'Save weight').click(); closed(page); toast(page, 'Weight saved')
    row('Weight goal').click(); sheet().get_by_label('Starting weight').fill('149'); sheet().get_by_label('Target change').fill('20')
    expect(sheet().get_by_label('Target weight')).to_have_value('169')
    btn(sheet(), 'Save target').click(); closed(page); toast(page, 'Target saved')
    expect(page.locator('[data-change]')).to_have_text('+2 lb')
    expect(page.locator('[data-progress]')).to_contain_text('10% of the way')
    expect(page.locator('svg[aria-label="Body weight over time"] circle')).to_have_count(2)
    shot(page, '10-weight'); fits(page, 'weight')
    step('weight log by date, target by gain amount, chart, progress')

    # ---- statistics
    go(page, '#/stats')
    expect(page.locator('[data-stat=kcal]')).not_to_have_text('—')
    shot(page, '11-stats'); fits(page, 'stats')
    page.locator('summary', has_text='More detail').click()
    for label in ['Month', '3 mo', 'Year', 'Custom']:
        btn(page, label).click(); expect(page.locator('h3', has_text='Goal completion')).to_be_visible()
    page.get_by_label('From').fill(yesterday); btn(page, 'Apply').click()
    expect(page.locator('#view')).to_contain_text('of 2 days')
    btn(page, 'Week').click(); expect(page.locator('#view')).to_contain_text('of 7 days')
    fits(page, 'stats detail')
    step('statistics ranges, charts, weekly and monthly, history')

    # ---- day totals typed in one go
    go(page, '#/home')
    eaten = lambda: int(page.locator('[data-eaten]').inner_text().replace(',', ''))
    want = eaten() + 500
    btn(page, 'Total eaten').click(); sheet().get_by_label('Total calories today').fill(str(want)); btn(sheet(), 'Save total').click(); closed(page)
    expect(page.locator('[data-eaten]')).to_have_text(f'{want:,}')
    btn(page, 'Total eaten').click(); sheet().get_by_label('Total calories today').fill(str(want + 100)); btn(sheet(), 'Save total').click(); closed(page)
    expect(page.locator('[data-eaten]')).to_have_text(f'{want + 100:,}')
    btn(page, 'Total lifted').click(); sheet().get_by_label('Total lifted today').fill('12000'); btn(sheet(), 'Save total').click(); closed(page)
    btn(page, 'Total lifted').click(); expect(sheet().get_by_label('Total lifted today')).to_have_value('12000'); shot(page, '11-total-lifted'); btn(sheet(), 'Close').click(); closed(page)
    step('type the day total eaten and lifted; typing again replaces it')
    # ---- navigation
    go(page, '#/home'); shot(page, '12-today'); fits(page, 'home')
    for label, url in [('Food', 'diary'), ('League', 'league'), ('Profile', 'profile'), ('Today', 'home')]:
        page.locator('#nav a', has_text=label).click(); page.wait_for_url(f'**/#/{url}**'); expect(page.locator('#view h1')).to_be_visible(); fits(page, url)
    expect(page.locator('#nav a')).to_have_count(4)
    page.locator('#nav a', has_text='Profile').click(); page.wait_for_url('**/#/profile'); expect(page.locator('#view h1')).to_be_visible(); shot(page, '13-profile')
    for name in ['My week and history', 'Trophies and badges', 'Weight and trends', 'Workouts', 'Saved meals', 'Invite friends', 'Commissioner', 'What friends can see', 'My details', 'Daily goals', 'Units', 'Reminders', 'Appearance', 'AI key', 'Export data', 'Account']:
        expect(page.locator('#view .item', has_text=name).first).to_be_visible()
    page.locator('#view .item', has_text='What friends can see').click(); expect(page.locator('.sheet').last.locator('input[type=checkbox]')).to_have_count(2); btn(page.locator('.sheet').last, 'Close').click(); closed(page)
    page.locator('#view .item', has_text='My details').click(); expect(page.locator('.sheet').last.locator('[name=activity]')).to_be_visible(); btn(page.locator('.sheet').last, 'Close').click(); closed(page)
    page.get_by_role('link', name='Trophies and badges').click(); page.wait_for_url('**/#/rewards'); expect(page.locator('#view h1')).to_be_visible()
    go(page, '#/settings'); row('Meals & recipes').click(); page.wait_for_url('**/#/meals'); page.locator('a.back').click(); page.wait_for_url('**/#/settings')
    go(page, '#/stats'); btn(page, 'Water').click(); page.wait_for_url('**/#/water'); btn(page, 'Weight').click(); page.wait_for_url('**/#/weight')
    step('three tabs, profile and rewards, back links')

    # ---- workouts: the full list, weights, cardio, your own exercise, ticks, saved on the phone
    go(page, '#/workouts'); shot(page, '14-workouts'); fits(page, 'workouts')
    btn(page, 'Start workout').click(); page.wait_for_url('**/#/workout')
    btn(page, 'Add exercise').click()
    assert int(re.search(r'\d+', sheet().get_by_label('Search exercises').get_attribute('placeholder')).group()) > 250
    expect(btn(sheet(), 'Tap exercises to add')).to_be_disabled()
    sheet().get_by_label('Search exercises').fill('squat'); sheet().locator('[data-pick="Back squat"]').click()
    sheet().locator('.chip', has_text='Cardio').click(); sheet().locator('[data-pick="Running"]').click()
    sheet().get_by_label('Search exercises').fill('Yoke walk'); btn(sheet(), 'Weights').click()
    expect(sheet().locator('[data-pick="Yoke walk"]')).to_have_attribute('aria-pressed', 'true')
    shot(page, '15-picker'); fits(page, 'exercise picker')
    btn(sheet(), 'Add 3 exercises').click(); closed(page)
    expect(page.locator('[data-exercise]')).to_have_count(3)
    field = lambda name: page.get_by_label(name, exact=True)
    field('Back squat set 1 weight').fill('135'); btn(page, 'Back squat, set 1: more weight').click()
    expect(field('Back squat set 1 weight')).to_have_value('140')
    btn(page, 'Back squat, set 1: more reps').click(); expect(field('Back squat set 1 reps')).to_have_value('8')
    btn(page, 'Back squat set 1 done').click(); expect(btn(page, 'Back squat set 1 done')).to_have_attribute('aria-pressed', 'true')
    page.locator('[data-exercise="Back squat"]').get_by_role('button', name='Add set').click()
    expect(field('Back squat set 2 weight')).to_have_value('140')
    field('Running set 1 minutes').fill('30'); field('Running set 1 distance').fill('3.1')
    btn(page, 'Yoke walk set 1 done').click(); expect(btn(page, 'Yoke walk set 1 done')).to_have_attribute('aria-pressed', 'false')
    btn(page, 'Remove Yoke walk').click(); expect(page.locator('[data-exercise]')).to_have_count(2)
    shot(page, '16-editor'); fits(page, 'editor with sets')
    size = page.viewport_size
    page.set_viewport_size({'width': 320, 'height': 568}); page.wait_for_timeout(300); fits(page, 'editor at 320px'); shot(page, 'size-zoomed-editor')
    page.set_viewport_size(size)
    page.reload(); expect(page.locator('[data-exercise]')).to_have_count(2); expect(field('Back squat set 2 weight')).to_have_value('140')
    btn(page, 'Save workout').click(); page.wait_for_url('**/#/workouts')
    expect(page.locator('.celebrate')).to_contain_text('Workout saved'); shot(page, '17-saved')
    page.locator('#view .item', has_text='Workout').first.click()
    expect(sheet()).to_contain_text('140 × 8'); expect(sheet()).to_contain_text('30 min, 3.1 mi')
    btn(sheet(), 'Do again').click(); page.wait_for_url('**/#/workout'); expect(field('Back squat set 1 weight')).to_have_value('140')
    btn(page, 'Discard').click(); page.locator('[data-confirm]').click(); page.wait_for_url('**/#/workouts')
    btn(page, 'Push workout').click(); page.wait_for_url('**/#/workout'); expect(page.locator('[data-exercise]')).to_have_count(5)
    btn(page, 'Discard').click(); page.locator('[data-confirm]').click(); page.wait_for_url('**/#/workouts')
    step('workouts: full exercise list, weights, cardio, own exercise, ticks, kept after reload, save, do again, templates')

    # ---- progress on Profile: private photos, weight, bests, measurements
    go(page, '#/profile')
    card = lambda name: page.locator(f'#view [data-card="{name}"]')
    for name in ['photos', 'weight', 'training', 'bests', 'body', 'food']:
        expect(card(name)).to_be_visible()
    expect(card('bests')).to_contain_text('140 lb')
    shows = "(q) => { const all = [...document.querySelectorAll(q)]; return all.length > 0 && all.every((i) => i.naturalWidth > 0); }"
    card('photos').get_by_label('Add photo').set_input_files(f'{TMP}/body.jpg')
    page.wait_for_function(shows, arg='.sheet img.photo-full'); shot(page, '18-new-photo'); fits(page, 'new photo')
    btn(sheet(), 'Save photo').click(); closed(page); toast(page, 'Photo saved')
    expect(card('photos').locator('.shot')).to_have_count(1)
    go(page, '#/photos'); page.get_by_label('Add photo').set_input_files(f'{TMP}/body2.jpg')
    btn(sheet(), 'Side').click(); btn(sheet(), 'Save photo').click(); closed(page)
    expect(page.locator('#view .shot')).to_have_count(2); page.wait_for_function(shows, arg='#view .shot img')
    shot(page, '19-photos'); fits(page, 'photos')
    btn(page, 'Side').click(); expect(page.locator('#view .shot')).to_have_count(1); btn(page, 'All').click()
    btn(page, 'Compare before and after').click(); page.wait_for_function(shows, arg='.versus img'); shot(page, '19-compare'); fits(page, 'compare'); close()
    page.locator('#view .shot').first.click(); page.wait_for_function(shows, arg='.sheet img.photo-full')
    btn(sheet(), 'Delete photo').click(); page.locator('[data-confirm]').click(); closed(page); expect(page.locator('#view .shot')).to_have_count(1)
    go(page, '#/profile')
    btn(card('body'), 'Add measurements').click(); sheet().get_by_label('Waist (in)').fill('32'); btn(sheet(), 'Save measurements').click(); closed(page); toast(page, 'Measurements saved')
    expect(card('body')).to_contain_text('32 in')
    card('body').locator('.best', has_text='Waist').click(); expect(sheet()).to_contain_text('32 in'); close()
    btn(card('weight'), 'Log weight').click(); expect(sheet().get_by_label('Weight', exact=True)).to_be_visible(); close()
    card('bests').locator('.best', has_text='Back squat').click(); expect(sheet().locator('svg.chart')).to_be_visible(); close()
    page.wait_for_function(shows, arg='#view [data-card="photos"] img')
    shot(page, '19-profile-progress'); fits(page, 'profile with progress')
    page.screenshot(path=f'{SHOTS}/19-profile-full.png', full_page=True, scale='css')
    step('profile progress: photos (add, filter, compare, delete), measurements, weight and bests')

    # ---- settings
    go(page, '#/settings'); shot(page, '13-settings'); fits(page, 'settings')
    row('My details').click(); sheet().locator('[name=activity]').select_option('very'); btn(sheet(), 'Save profile').click(); closed(page); toast(page, 'Profile saved')
    row('Daily goals').click(); expect(sheet().locator('[name=calories]')).not_to_have_value(str(calories))
    sheet().locator('[name=protein]').fill('190'); btn(sheet(), 'Save goals').click(); closed(page); toast(page, 'Goals saved')
    row('Daily goals').click(); expect(sheet()).to_contain_text('yours')
    btn(sheet(), 'Reset to calculated').click(); closed(page); toast(page, 'Back to calculated')
    row('Daily goals').click(); expect(sheet().locator('[name=protein]')).not_to_have_value('190'); close()
    row('Units').click(); btn(sheet(), 'Kilograms').click(); btn(sheet(), 'ml').click(); btn(sheet(), 'Save units').click(); closed(page); toast(page, 'Units saved')
    row('My details').click(); expect(sheet().get_by_label('Weight (kg)')).to_be_visible(); close()
    row('Appearance').click(); btn(sheet(), 'Blue').click(); toast(page, 'Theme saved'); expect(page.locator('html')).to_have_attribute('data-accent', 'blue')
    btn(sheet(), 'Pure black').click(); expect(page.locator('html')).to_have_attribute('data-bg', 'black')
    btn(sheet(), 'Lime').click(); expect(page.locator('html')).to_have_attribute('data-accent', 'lime'); close()
    row('Reminders').click(); sheet().locator('[name=water]').check(); sheet().locator('[name=meals]').check(); btn(sheet(), 'Save reminders').click(); closed(page); toast(page, 'Reminders saved')
    page.reload(); row('Reminders').click(); expect(sheet().locator('[name=meals]')).to_be_checked()
    # A reminder set for this minute appears in the app (water is still below target today).
    sheet().get_by_label('Water from').fill(page.evaluate("new Date().toTimeString().slice(0, 5)"))
    sheet().get_by_label('Water until').fill('23:59')
    btn(sheet(), 'Save reminders').click(); closed(page); toast(page, 'Reminders saved')
    page.reload(); row('Reminders').wait_for(); toast(page, 'Time for water')
    row('Reminders').click(); btn(sheet(), 'Send a test notification').click(); toast(page, 'No device is subscribed'); close()
    row('Export data').click()
    for label, ext in [('Everything (JSON)', '.json'), ('Food (CSV)', '.csv'), ('Water (CSV)', '.csv'), ('Weight (CSV)', '.csv')]:
        with page.expect_download() as d:
            sheet().locator('a', has_text=label).click()
        assert d.value.suggested_filename.endswith(ext) and os.path.getsize(d.value.path()) > 10, label
    close()
    row('Account').click()
    sheet().get_by_label('Current password').fill('testpass-123'); sheet().get_by_label('New password').fill('testpass-456'); btn(sheet(), 'Change password').click(); closed(page); toast(page, 'Password changed')
    row('Account').click(); btn(sheet(), 'Sign out').click(); page.wait_for_url('**/#/login')
    step('settings: profile, goals, reset, units, theme, reminders, exports, password, sign out')

def layouts(page):
    for w, hgt, tag in [(320, 568, 'zoomed'), (375, 667, 'se'), (393, 659, 'iphone15'), (430, 932, 'promax')]:
        page.set_viewport_size({'width': w, 'height': hgt})
        for path in ['home', 'diary', 'add', 'scan', 'photo', 'meals', 'meal/new', 'water', 'weight', 'stats', 'settings', 'profile', 'photos', 'workouts', 'workout']:
            go(page, f'#/{path}'); page.wait_for_timeout(350); fits(page, f'{path} at {w}px')
            if path in ('home', 'diary'):
                shot(page, f'size-{tag}-{path}')
        go(page, '#/add'); page.locator('[data-food="Banana"]').first.click()
        expect(btn(page.locator('.sheet'), re.compile('^Add to '))).to_be_in_viewport(); fits(page, f'food sheet at {w}px')
        shot(page, f'size-{tag}-food'); btn(page.locator('.sheet'), 'Close').click()
    step('no sideways scrolling on 15 screens at four iPhone sizes; Add button always on screen')

def onboard(page):
    page.wait_for_url('**/#/onboarding'); btn(page, 'Continue').click()
    page.fill('[name=age]', '30'); page.select_option('[name=sex]', 'male'); page.fill('[name=feet]', '5'); page.fill('[name=inches]', '9'); btn(page, 'Continue').click()
    page.fill('[name=weight]', '160'); page.fill('[name=target]', '175'); btn(page, 'Continue').click()
    page.select_option('[name=activity]', 'moderate'); page.select_option('[name=objective]', 'gain')
    for _ in range(2):
        btn(page, 'Continue').click()
    btn(page, 'Start tracking').click(); page.wait_for_url('**/#/home')

def log_workout(page):
    go(page, '#/workouts'); btn(page, 'Start workout').click(); page.wait_for_url('**/#/workout')
    btn(page, 'Add exercise').click()
    sheet = page.locator('.sheet').last
    sheet.get_by_label('Search exercises').fill('bench press'); sheet.locator('[data-pick="Bench press"]').click()
    btn(sheet, 'Add 1 exercise').click(); closed(page)
    for n in (1, 2, 3):
        if n > 1:
            btn(page, 'Add set').click()
        page.get_by_label(f'Bench press set {n} weight', exact=True).fill('135'); page.get_by_label(f'Bench press set {n} reps', exact=True).fill('8')
    page.get_by_label('Minutes', exact=True).fill('45'); shot(page, '20-workout-editor'); fits(page, 'workout editor')
    btn(page, 'Save workout').click(); page.wait_for_url('**/#/workouts')
    expect(page.locator('#view')).to_contain_text('Last 7 days')
    for n in ('7 days', '1 day'):
        btn(page, n).click(); expect(btn(page, n)).to_have_attribute('aria-pressed', 'true')
    shot(page, '32-days'); fits(page, 'training days')

def league(browser, p, page):
    invite = page.evaluate("fetch('/api/admin').then(r => r.json()).then(d => d.invite)")
    assert invite, 'no invite code'
    context = browser.new_context(**{**p.devices['iPhone 15'], 'timezone_id': 'America/New_York'})
    other = context.new_page(); watch(other)
    other.add_init_script("sessionStorage.setItem('gi-skip-install', '1')")
    other.goto(BASE); other.wait_for_selector('form.auth'); btn(other, 'New account').click()
    other.fill('[name=email]', 'rival@example.test'); other.fill('[name=password]', 'testpass-789'); other.fill('[name=username]', 'Rival'); other.fill('[name=invite]', invite)
    shot(other, '21-join'); fits(other, 'register'); other.locator('button[type=submit]').click(); onboard(other)
    log_workout(other); log_workout(page)
    step('second member joins with the code; both log a workout')
    for path, name in [('home', '22-home'), ('league', '23-leaderboard'), ('league?tab=matchups', '24-matchups'), ('league?tab=standings', '25-standings'), ('league?tab=power', '26-power'), ('league?tab=season', '27-season'), ('league?tab=talk', '28-talk'), ('rewards', '29-rewards'), ('profile', '30-profile'), ('admin', '31-commissioner'), ('workouts', '32-workouts')]:
        go(page, f'#/{path}'); expect(page.locator('#view h1').first).to_be_visible(); shot(page, name); fits(page, name)
    go(page, '#/league?tab=standings'); page.locator('#view').get_by_text('Rival').first.click(); page.wait_for_url('**/#/member/**'); expect(page.locator('#view')).to_contain_text('Rival'); shot(page, '33-member'); fits(page, 'member')
    go(page, '#/league?tab=talk')
    page.set_viewport_size({'width': 1280, 'height': 800})
    for path, name in [('home', '40-desktop-home'), ('league', '41-desktop-league'), ('rewards', '42-desktop-rewards')]:
        go(page, f'#/{path}'); shot(page, name); fits(page, name)
    page.set_viewport_size({'width': 320, 'height': 568})
    for path in ['home', 'league', 'league?tab=matchups', 'rewards', 'profile', 'admin', 'workouts', 'photos']:
        go(page, f'#/{path}'); page.wait_for_timeout(300); fits(page, f'{path} at 320px')
    context.close()
    step('league, matchup, rewards, profile and commissioner screens on iPhone, small iPhone and desktop')

def live_camera(p):
    browser = p.chromium.launch(args=['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', f'--use-file-for-fake-video-capture={TMP}/cam.y4m'])
    context = browser.new_context(viewport={'width': 393, 'height': 659}, is_mobile=True, has_touch=True, permissions=['camera'], timezone_id='America/New_York')
    page = context.new_page()
    watch(page)
    sign_in(page)
    go(page, '#/scan?meal=snack')
    sheet = page.locator('.sheet').last
    expect(sheet.locator('h3')).to_have_text('Test Protein Bar', timeout=20000)
    btn(sheet, re.compile('^Add to ')).click(); closed(page)
    expect(btn(page, 'Scan another')).to_be_visible()
    browser.close()
    step('live camera opens by itself, reads the barcode, adds the product')

def watch(page):
    page.on('pageerror', lambda e: errors.append(f'page error: {e}'))
    # The signed-out check and the deliberate unknown-barcode lookup return 401/404 on purpose.
    page.on('console', lambda m: m.type == 'error' and not re.search(r'status of 40|40[14] \(|Connection terminated unexpectedly', m.text) and errors.append(m.text))

def sign_in(page):
    page.goto(BASE); page.wait_for_selector('form.auth'); btn(page, 'Sign in').first.click()
    page.fill('[name=email]', 'me@example.test'); page.fill('[name=password]', 'testpass-456'); page.locator('button[type=submit]').click()
    page.wait_for_url('**/#/home')

server = start_server()
try:
    with sync_playwright() as p:
        browser = p.webkit.launch()
        context = browser.new_context(**{**p.devices['iPhone 15'], 'accept_downloads': True, 'timezone_id': 'America/New_York'})
        page = context.new_page()
        watch(page)
        try:
            run(page)
            # Persistence: stop the server, start it again, sign back in.
            page.wait_for_selector('form.auth')
            server.terminate(); server.wait(); server = start_server()
            sign_in(page)
            go(page, '#/diary')
            expect(page.locator('[data-entry="Test Protein Bar"]')).to_be_visible()
            step('data still there after a server restart')
            layouts(page)
            league(browser, p, page)
            live_camera(p)
        except Exception:
            shot(page, 'FAILED'); traceback.print_exc(); errors.append('test stopped')
        browser.close()
finally:
    server.terminate()
    if len(sys.argv) > 1:
        shutil.rmtree(TMP, ignore_errors=True)

print(f'\n{len(passed)} steps passed, {len(errors)} problems')
for e in errors:
    print(' -', e)
sys.exit(1 if errors else 0)

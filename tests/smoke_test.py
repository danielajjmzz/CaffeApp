"""
tests/smoke_test.py: walks the core flow in a real (headless) phone-sized
browser and checks every step, using the app's own buttons. Also checks
each fix from the HCI review (IDs A–Q in HCI_REVIEW.md).

Run (from the project folder):
    pip install playwright && python -m playwright install chromium
    python3 -m http.server 8000 &          # serve the app
    python3 tests/smoke_test.py http://localhost:8000/
"""
import re
import sys
from playwright.sync_api import sync_playwright

URL = sys.argv[1] if len(sys.argv) > 1 else 'http://localhost:8000/'
STORAGE_KEY = 'cafeRank.v2'   # must match app.js
results = []


def check(name, ok, detail=''):
    results.append((name, bool(ok), detail))
    print(('PASS ' if ok else 'FAIL ') + name + (f'  [{detail}]' if detail else ''))


def list_names(pg, purpose):
    pg.goto(URL + '#lists-' + purpose)
    pg.wait_for_selector('#list-panel')
    return [n.inner_text() for n in pg.query_selector_all('#list-panel .row-name')]


def visible_scores(pg):
    # the number only (each score also carries hidden screen-reader text)
    return [s.evaluate("e => [...e.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join('').trim()")
            for s in pg.query_selector_all('#list-panel .row-score:not(.locked)')]


class Taps:
    """Counts the user's taps during a ranking."""
    def __init__(self, pg): self.pg, self.n = pg, 0
    def __call__(self, sel): self.pg.click(sel); self.n += 1


def rank(pg, cafe_id, purpose=None, feel='liked', answers=('new',)):
    """Rank one visit from the Lists screen. Returns (cafés compared with, taps)."""
    pg.goto(URL + '#lists-study')
    tap = Taps(pg)
    tap('.topbar [data-act=rank]')
    tap(f'[data-act=pick-cafe][data-id={cafe_id}]')
    if purpose:
        tap(f'[data-act=pick-purpose][data-p={purpose}]')
    tap(f'[data-act=pick-feel][data-f={feel}]')
    shown, i = [], 0
    while pg.query_selector('.vcard:not(.mine)'):
        shown.append(pg.inner_text('.vcard:not(.mine) .vcard-name'))
        tap(f'[data-act=answer][data-a={answers[min(i, len(answers) - 1)]}]')
        i += 1
    pg.wait_for_selector('.sheet', state='detached')   # old banner may still sit behind the sheet
    pg.wait_for_selector('.placed')
    return shown, tap.n


with sync_playwright() as p:
    browser = p.chromium.launch()
    pg = browser.new_page(viewport={'width': 390, 'height': 844})
    errors = []
    pg.on('pageerror', lambda e: errors.append(str(e)))

    # ---------- 0. Clean start through the hidden demo menu ----------
    pg.goto(URL + '#me')
    pg.wait_for_selector('[data-act=avatar]')
    for _ in range(5):
        pg.click('[data-act=avatar]')
    check('Demo menu opens after 5 avatar taps', pg.query_selector('.modal'))
    pg.click('[data-act=reset][data-k=standard]')

    # [P3] a save under the old v1 key (invented cafés) is ignored
    pg.evaluate("() => localStorage.setItem('cafeRank.v1', JSON.stringify({ v: 1, lists: { study: [{ cafeId: 'moss', feel: 'liked' }], social: [], grab: [] }, visits: [] }))")
    pg.reload(); pg.wait_for_selector('#list-panel')
    check('[P3] Old v1 saves are ignored (app uses cafeRank.v2)', 'Paper Tiger Cafe' in pg.inner_text('#list-panel') and 'moss' not in pg.content())

    # ---------- 1. Lists: Study starts at 4, scores hidden with why + how many ----------
    pg.wait_for_selector('#list-panel')
    check('[Q] First-run tip explains one café, three rankings', 'One café, three rankings' in pg.inner_text('.tip'))
    pg.click('[data-act=dismiss-tip]')
    check('[Q] Tip stays dismissed after reload', (pg.reload(), pg.wait_for_selector('#list-panel'), not pg.query_selector('.tip'))[2])
    study = list_names(pg, 'study')
    check('Study list starts with 4 cafés', len(study) == 4, ', '.join(study))
    check('Scores hidden under 5', len(pg.query_selector_all('.row-score.locked')) == 4)
    check('[J] No padlock icon on hidden scores', not pg.query_selector('.row-score.locked svg'))
    lock = pg.inner_text('.lock')
    check('Banner says how many to go (1 more)', '1 more' in lock)
    check('[I] Banner says why (5 cafés to compare against)', 'Scores need 5 cafés to compare against' in lock)

    # ---------- 2. Rank a visit: picker ----------
    pg.click('.topbar [data-act=rank]')
    groups = [h.inner_text() for h in pg.query_selector_all('.sheet h2.label')]
    check("[M] Picker groups cafés: \"You've been\" then \"New to you\"", groups == ["You've been", 'New to you'], str(groups))
    check('[F] No distance or opening hours in the picker', not re.search(r'\d mi\b|Open until', pg.inner_text('.sheet')))
    pg.fill('#cafe-q', 'zzz')
    check('[M] No-match search explains and offers a way out', 'This demo has 12 cafés' in pg.inner_text('.sheet') and pg.query_selector('[data-act=clear-search]'))
    pg.click('[data-act=clear-search]')
    pg.click('[data-act=pick-cafe][data-id=good-ambler]')
    check('Purpose picker shown when there is no habit', len(pg.query_selector_all('[data-act=pick-purpose]')) == 3)
    pg.click('[data-act=pick-purpose][data-p=study]')
    pg.click('[data-act=pick-feel][data-f=liked]')

    # ---------- 3. Compare: names the purpose, same list only ----------
    check('Compare question names the purpose', pg.inner_text('.question') == 'Which was better for studying?')
    facts = [f.inner_text() for f in pg.query_selector_all('.vcard-fact')]
    check('[P4] Study comparison cards show outlets + noise', len(facts) == 2 and all(re.fullmatch(r'\d+ outlets · (quiet|some chatter|lively)', f) for f in facts), str(facts))
    check("[G] Skip says what it means: \"Haven't studied there\"", pg.inner_text('[data-act=answer][data-a=skip]') == "Haven't studied there")
    shown = []
    while pg.query_selector('.vcard:not(.mine)'):
        shown.append(pg.inner_text('.vcard:not(.mine) .vcard-name'))
        pg.click('[data-act=answer][data-a=new]')
    check('Only compared with cafés already in Study', all(n in study for n in shown), ', '.join(shown))
    check('Took 3 comparisons or fewer', 1 <= len(shown) <= 3, f'{len(shown)} comparisons')

    # ---------- 4. Back on the list with the just-placed banner (no Done tap) ----------
    pg.wait_for_selector('.placed')
    banner = pg.inner_text('.placed')
    check('[A] Ranking ends on the list automatically (no result screen)', not pg.query_selector('.sheet') and pg.query_selector('#list-panel'))
    check('Banner: Good Ambler is #1 for studying', 'Good Ambler is #1 for studying' in banner)
    check('Banner: scores unlocked at the 5th café', 'Scores unlocked for Study' in banner)
    study = list_names(pg, 'study')
    check('Good Ambler is #1 in the Study list', study[:1] == ['Good Ambler'], ', '.join(study))
    scores = visible_scores(pg)
    check('Study now shows 5 numeric scores', len(scores) == 5 and all(re.fullmatch(r'\d+\.\d', s) for s in scores), ', '.join(scores))
    check('[O] Top score is capped at 9.5 (not a perfect 10)', max(float(s) for s in scores) <= 9.5, ', '.join(scores))
    check('Lock banner gone', not pg.query_selector('.lock'))

    # ---------- 5. Undo, then the optional second purpose ----------
    pg.goto(URL + '#lists-study')
    shown, taps = rank(pg, 'starbucks', 'study', 'fine', answers=('old',))
    check('[A] A full visit takes 6 taps or fewer', taps <= 6, f'{taps} taps incl. {len(shown)} comparisons')
    # [P7] optional drink + would return, saved on the visit; Undo removes it
    check('[P7] Drink section is offered but folded away (no extra required tap)', pg.query_selector('.drink-details') and not pg.eval_on_selector('.drink-details', 'd => d.open'))
    pg.click('.drink-details summary')
    pg.click('[data-act=drink-chip][data-k="Matcha latte"]')
    pg.click('[data-act=would-return][data-k=yes]')
    last = pg.evaluate("(k) => JSON.parse(localStorage.getItem(k)).visits.slice(-1)[0]", STORAGE_KEY)
    check('[P7] Drink chip + Would return save onto the visit', last['cafeId'] == 'starbucks' and last['drink'] == 'Matcha latte' and last['wouldReturn'] == 'yes', str(last))
    check('[P7] Section stays open and shows the choices as pressed', pg.eval_on_selector('.drink-details', 'd => d.open')
          and pg.get_attribute('[data-act=drink-chip][data-k="Matcha latte"]', 'aria-pressed') == 'true')
    pg.fill('#drink-q', 'Iced oat latte')
    last = pg.evaluate("(k) => JSON.parse(localStorage.getItem(k)).visits.slice(-1)[0]", STORAGE_KEY)
    check('[P7] Typing a drink saves it as you type', last['drink'] == 'Iced oat latte', str(last.get('drink')))
    pg.goto(URL + '#me'); pg.wait_for_selector('.stat-grid')
    check('[P7] Me → Recent visits shows the drink', 'Starbucks · Iced oat latte · would return' in pg.inner_text('#view'))
    pg.goto(URL + '#lists-study'); pg.wait_for_selector('.placed')
    n_before = pg.evaluate("(k) => JSON.parse(localStorage.getItem(k)).visits.length", STORAGE_KEY)
    pg.click('[data-act=undo-placed]')
    gone = pg.evaluate("(k) => JSON.parse(localStorage.getItem(k)).visits.every(v => v.drink !== 'Iced oat latte')", STORAGE_KEY)
    check('[P7] Undo removes the visit and its drink', gone and pg.evaluate("(k) => JSON.parse(localStorage.getItem(k)).visits.length", STORAGE_KEY) == n_before - 1)
    check('[B] Undo on the banner takes the café back out', 'Starbucks' not in list_names(pg, 'study'))
    pg.goto(URL + '#lists-study')
    rank(pg, 'marshalls-landing', 'study', 'liked', answers=('skip', 'tie'))
    study = list_names(pg, 'study')
    check('Skip + Too close to call still files the café', "Marshall's Landing" in study and len(study) == 6, ', '.join(study))
    pg.click('[data-act=also][data-p=social]')
    pg.click('[data-act=pick-feel][data-f=fine]')
    sfacts = [f.inner_text() for f in pg.query_selector_all('.vcard-fact')]
    check('[P4] Social comparison cards show seats + noise', sfacts and all(re.fullmatch(r'About \d+ seats · (quiet|some chatter|lively)', f) for f in sfacts), str(sfacts))
    while pg.query_selector('[data-act=answer][data-a=tie]'):
        pg.click('[data-act=answer][data-a=tie]')
    pg.wait_for_selector('.placed.social')
    check('Optional second purpose ranked from the banner', 'for hanging out' in pg.inner_text('.placed'))
    check('[P7] No drink section for the optional second purpose (not a new visit)', not pg.query_selector('.drink-details'))
    check('…and Willow is now also in Social', "Marshall's Landing" in list_names(pg, 'social'))

    # ---------- 6. One-way auto-filing after 3 visits ----------
    # visits so far: grab, social, study, study (Fern), study (Willow) → habit = study
    pg.goto(URL + '#lists-study')
    pg.click('.topbar [data-act=rank]')
    pg.click('[data-act=pick-cafe][data-id=starbucks]')
    habit = pg.query_selector('.habit')
    check('After 3 study visits, the purpose question is skipped', habit and 'Adding to Study' in habit.inner_text())
    check('No purpose picker while auto-filing', not pg.query_selector('[data-act=pick-purpose]'))
    pg.click('[data-act=show-picker]')
    check('"Change" brings the picker back with Study selected', pg.get_attribute('[data-act=pick-purpose][data-p=study]', 'aria-pressed') == 'true')
    pg.keyboard.press('Escape')
    shown, _ = rank(pg, 'starbucks', None, 'fine', answers=('old',))
    check('Auto-filed visit only compares within Study', all(n in study for n in shown), ', '.join(shown))
    check('Starbucks filed straight into Study', 'Starbucks' in list_names(pg, 'study'))
    check('…and not into Social', 'Starbucks' not in list_names(pg, 'social'))

    # [N] habit is visible + can be switched off
    pg.goto(URL + '#me')
    pg.click('[data-act=toggle-ask]')
    check('[N] "Always ask" switch turns on', pg.get_attribute('[data-act=toggle-ask]', 'aria-checked') == 'true')
    pg.goto(URL + '#lists-study')
    pg.click('.topbar [data-act=rank]')
    pg.click('[data-act=pick-cafe][data-id=metric]')
    check('[N] With "Always ask" on, the purpose question comes back', not pg.query_selector('.habit') and pg.query_selector('[data-act=pick-purpose]'))
    pg.keyboard.press('Escape')
    pg.goto(URL + '#me')
    pg.click('[data-act=toggle-ask]')

    # ---------- 7. Habit preset + the "habit switched on" note ----------
    pg.goto(URL + '#demo')
    pg.click('[data-act=reset][data-k=habit]')
    pg.click('.topbar [data-act=rank]')
    pg.click('[data-act=pick-cafe][data-id=good-ambler]')
    check('Habit demo preset auto-files to Grab-and-go', 'Adding to Grab-and-go' in pg.inner_text('.habit'))
    pg.keyboard.press('Escape')
    pg.goto(URL + '#demo')
    pg.click('[data-act=reset][data-k=standard]')
    rank(pg, 'good-ambler', 'study', 'liked')
    rank(pg, 'marshalls-landing', 'study', 'liked')
    check('[N] Banner tells you when auto-filing switches on', "next time we'll skip" in pg.inner_text('.placed'))

    # [P2] an old save with plain-string visits still loads and still triggers the habit
    pg.evaluate("""(k) => localStorage.setItem(k, JSON.stringify({
      v: 1, preset: 'standard', lists: { study: [], social: [], grab: [] },
      visits: ['study', 'grab', 'grab', 'grab'], lastRanked: null }))""", STORAGE_KEY)
    pg.goto(URL + '#lists-study'); pg.reload(); pg.wait_for_selector('#list-panel')
    pg.click('.topbar [data-act=rank]')
    pg.click('[data-act=pick-cafe][data-id=good-ambler]')
    check('[P2] Old string visits upgrade and still trigger auto-filing', pg.query_selector('.habit') and 'Adding to Grab-and-go' in pg.inner_text('.habit'))
    pg.keyboard.press('Escape')
    pg.goto(URL + '#demo')
    pg.click('[data-act=reset][data-k=standard]')
    rank(pg, 'good-ambler', 'study', 'liked')
    v = pg.evaluate("(k) => JSON.parse(localStorage.getItem(k)).visits.slice(-1)[0]", STORAGE_KEY)
    check('[P2] A ranked visit is saved as a record (café, purpose, time)',
          v and v.get('cafeId') == 'good-ambler' and v.get('purpose') == 'study' and isinstance(v.get('at'), (int, float)), str(v))
    pg.goto(URL + '#me')
    check('[P2] Me → Recent visits names the café', 'Study · Good Ambler' in pg.inner_text('#view'))

    # all three demo presets: Brand-new user starts empty everywhere
    pg.goto(URL + '#demo')
    pg.click('[data-act=reset][data-k=empty]')
    pg.wait_for_selector('#list-panel .empty')
    empty_ok = all('No ' in pg.inner_text('#list-panel') for _ in [0]) and all(len(list_names(pg, p)) == 0 for p in ('study', 'social', 'grab'))
    check('Brand-new user preset starts with all three lists empty', empty_ok)
    pg.goto(URL + '#demo')
    pg.click('[data-act=reset][data-k=standard]')
    rank(pg, 'good-ambler', 'study', 'liked')

    # ---------- 8. Café profile: move / remove (B), honesty (C–F), split (K), collapse (P) ----------
    pg.goto(URL + '#cafe-paper-tiger')
    pg.wait_for_selector('#ft-title')
    page = pg.inner_text('#view')
    check('[P3] Profile shows the real address', '628 W Webster Ave, Chicago, IL 60614' in page)
    link = pg.eval_on_selector('.maps-link', 'a => ({ href: a.href, target: a.target, rel: a.rel })')
    check('[P3] "Open in Google Maps" links to the place, in a new tab',
          link['href'].startswith('https://www.google.com/maps/search/?api=1&query=Paper%20Tiger%20Cafe')
          and 'query_place_id=ChIJawtiYUPTD4gR0_NQk_ma89M' in link['href'] and link['target'] == '_blank' and 'noreferrer' in link['rel'], str(link))
    check('[F] Profile shows no distance or opening hours', not re.search(r'\d mi\b|Open until', page))
    check('[C] Busy bar says "typical day" + sample, no weekday or "now"',
          'A typical day' in page and not re.search(r'Typical (Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day|\(now\)', page))
    check('[D] Floor plan no longer claims an owner update date', 'updated' not in page.lower() and 'Sample layout' in page)
    facts_strip = pg.inner_text('.facts')
    legend = pg.text_content('.plan + .sr-only + .legend')
    outlets_strip = re.search(r'Outlets\s*(\d+)', facts_strip); outlets_legend = re.search(r'Outlet\s*·\s*(\d+)', legend)
    check('[P4] Facts strip shows outlets, seats and noise', all(k in facts_strip for k in ('Outlets', 'Seats', 'Noise')) and 'Quiet' in facts_strip, facts_strip.replace('\n', ' '))
    check('[P4] Facts strip and floor plan agree on outlets', outlets_strip and outlets_legend and outlets_strip.group(1) == outlets_legend.group(1),
          f'{outlets_strip and outlets_strip.group(1)} vs {outlets_legend and outlets_legend.group(1)}')
    detail = pg.inner_text('.busy-detail')
    check('[P4] Busy detail gives advice for the hour', any(a in detail for a in ('Easy to find a seat', 'Good for focus', 'Good focus energy', 'Relaxed for a chat', 'Better for meeting', 'In and out', 'Short line', 'Expect a line')), detail.replace('\n', ' '))
    check('[P4] Screen-reader hour list includes the advice', 'Good focus energy' in pg.inner_text('[data-busy-summary]') or 'Good for focus' in pg.inner_text('[data-busy-summary]'))
    check("[E] Friends' Take, tags, busy bar and plan are labelled as sample", pg.eval_on_selector_all('#view .sample-tag', 'els => els.length') >= 4)
    social_row = pg.inner_text('#ft-title >> xpath=../..')   # the Friends' take card
    check('[K] Split friends: the range is the headline, with who is high and low',
          '4.2–7.9' in social_row and 'loves it' in social_row and "doesn't" in social_row)
    check("[P] Each friend's score is folded away by default", pg.eval_on_selector('.disclosure', 'd => !d.open'))
    pg.goto(URL + '#cafe-bueno-days')
    pg.wait_for_selector('.scores3')
    card = pg.inner_text('.score-card.on.social')
    check('[H] Locked score card leads with how many to go', 'more to unlock' in card and '#1 of' in card, card.replace('\n', ' / '))
    pg.click('[data-act=manage]')
    pg.click('[data-act=move][data-p=social][data-k=grab]')
    pg.click('[data-act=pick-feel][data-f=liked]')
    while pg.query_selector('[data-act=answer][data-a=new]'):
        pg.click('[data-act=answer][data-a=new]')
    pg.wait_for_selector('.placed.grab')
    check('[B] Move: Bueno Days now in Grab-and-go', 'Bueno Days' in list_names(pg, 'grab'))
    check('[B] …and no longer in Social', 'Bueno Days' not in list_names(pg, 'social'))
    pg.goto(URL + '#cafe-bueno-days')
    pg.wait_for_selector('.scores3')
    pg.click('[data-act=manage]')
    pg.click('[data-act=remove][data-p=grab]')
    pg.wait_for_selector('[data-act=undo-toast]')
    check('[B] Remove takes it out of the list (Grab-and-go card back to "Not ranked")', pg.query_selector('.score-card.unranked[data-p=grab]'))
    pg.click('[data-act=undo-toast]')
    check('[B] Undo in the toast puts it back', 'Bueno Days' in list_names(pg, 'grab'))

    # [P5] maps: no key in the repo, so the fallback shows and every other path still works
    pg.goto(URL + '#cafe-paper-tiger'); pg.wait_for_selector('.scores3')
    check('[P5] Café profile: map fallback text shows without a key', pg.is_visible('#map-cafe-fallback')
          and 'The map did not load here. The address below still works.' in pg.inner_text('#map-cafe-fallback') and not pg.is_visible('#map-cafe'))
    check('[P5] Café profile: address and Google Maps link still there', pg.is_visible('.maps-link') and 'Chicago, IL' in pg.inner_text('#view'))
    pg.goto(URL + '#explore-study'); pg.wait_for_selector('.ptabs')
    check('[P5] Explore: fallback (no "tap a pin" caption) without a key, list still works',
          pg.is_visible('#map-explore-fallback') and not pg.is_visible('#map-explore-caption') and len(pg.query_selector_all('[data-act=open-cafe]')) == 12)
    # a key that can't load (script blocked) must also fall back, never leave an empty box
    ctx2 = browser.new_context(viewport={'width': 390, 'height': 844})
    p2 = ctx2.new_page()
    p2.route('**/config.js', lambda r: r.fulfill(status=200, content_type='text/javascript', body="window.MAPS_KEY = 'test-key';"))
    p2.route('https://maps.googleapis.com/**', lambda r: r.abort())
    p2.goto(URL + '#cafe-paper-tiger'); p2.wait_for_selector('#map-cafe-fallback:not([hidden])', timeout=8000)
    check('[P5] With a key whose script fails, the map hides and the fallback shows', p2.is_visible('#map-cafe-fallback') and not p2.is_visible('#map-cafe'))
    ctx2.close()
    # with a working key: a stand-in Maps script checks our pins, fitBounds, styling and pin taps (no real tiles)
    FAKE_MAPS = """
      window.__pins = [];
      window.google = { maps: {
        SymbolPath: { CIRCLE: 0 },
        Map: function (el, opts) { el.dataset.mapped = '1'; window.__mapOpts = opts;
          this.setCenter = () => {}; this.setZoom = (z) => { el.dataset.zoom = z; }; this.fitBounds = () => { el.dataset.fit = '1'; }; },
        LatLngBounds: function () { this.extend = () => {}; this.getCenter = () => ({}); },
        Marker: function (o) { this.o = o; this.l = {}; window.__pins.push(this);
          this.addListener = (e, f) => { this.l[e] = f; }; this.getPosition = () => o.position; }
      } };
      window[new URL(document.currentScript.src).searchParams.get('callback')]();
    """
    ctx3 = browser.new_context(viewport={'width': 390, 'height': 844})
    p3 = ctx3.new_page()
    p3.route('**/config.js', lambda r: r.fulfill(status=200, content_type='text/javascript', body="window.MAPS_KEY = 'test-key';"))
    p3.route('https://maps.googleapis.com/**', lambda r: r.fulfill(status=200, content_type='text/javascript', body=FAKE_MAPS))
    p3.goto(URL + '#explore-study'); p3.wait_for_selector('#map-explore[data-mapped]', timeout=8000)
    pins = p3.evaluate("() => window.__pins.map(p => p.o.title)")
    opts = p3.evaluate("() => JSON.stringify(window.__mapOpts.styles)")
    check('[P5] Explore map: one pin per café, fitted to all of them', len(pins) == 12 and p3.get_attribute('#map-explore', 'data-fit') == '1', f'{len(pins)} pins')
    check('[P5] Map style is grayscale with POIs and transit hidden, colors from tokens',
          '"saturation":-100' in opts and '"featureType":"poi"' in opts and '"featureType":"transit"' in opts and '#d9e2d2' in opts.lower(), opts[:120])
    check('[P5] Fallback stays hidden when the map loads; caption shows', not p3.is_visible('#map-explore-fallback') and '12 cafés on the map. Tap a pin to open it.' in p3.inner_text('#map-explore-caption'))
    p3.evaluate("() => window.__pins.find(p => p.o.title === 'Good Ambler').l.click()")
    p3.wait_for_selector('#map-cafe[data-mapped]', timeout=8000)
    check('[P5] Tapping a pin opens that café, which shows its own one-pin map', 'Good Ambler' in p3.inner_text('h1') and p3.evaluate("() => window.__pins.length") == 13)
    ctx3.close()

    # [P6] Explore search: name or area, map + list follow it, no-match state
    pg.goto(URL + '#explore-study'); pg.wait_for_selector('#explore-q')
    pg.type('#explore-q', 'lincoln')
    names = [n.inner_text() for n in pg.query_selector_all('#view .row-name')]
    check('[P6] Explore search matches by area (Lincoln Park → 2 cafés)', sorted(names) == ['Olive and Oak', 'Paper Tiger Cafe'], str(names))
    check('[P6] Focus stays in the search box while typing', pg.evaluate("() => document.activeElement.id") == 'explore-q' and pg.input_value('#explore-q') == 'lincoln')
    check('[P6] Map caption follows the search', '2 cafés on the map' in pg.text_content('#map-explore-caption'))
    pg.fill('#explore-q', ''); pg.type('#explore-q', 'wormh')
    check('[P6] Explore search matches by name', [n.inner_text() for n in pg.query_selector_all('#view .row-name')] == ['Wormhole'])
    pg.fill('#explore-q', ''); pg.type('#explore-q', 'zzz')
    check('[P6] No match explains and offers Clear search', 'No café called “zzz”' in pg.inner_text('#view') and 'This demo has 12 cafés.' in pg.inner_text('#view'))
    pg.click('[data-act=clear-explore-search]')
    check('[P6] Clear search brings all 12 back', len(pg.query_selector_all('#view [data-act=open-cafe]')) == 12 and pg.input_value('#explore-q') == '')

    # [P8] Saved cafés
    pg.goto(URL + '#lists-saved'); pg.wait_for_selector('#list-panel')
    check('[P8] Saved tab exists with an empty state', pg.get_attribute('#tab-saved', 'aria-selected') == 'true'
          and 'Nothing saved yet' in pg.inner_text('#list-panel') and 'Tap Save on any café to keep it here.' in pg.inner_text('#list-panel'))
    pg.goto(URL + '#cafe-froth'); pg.wait_for_selector('.action-row')
    pg.click('.action-row [data-act=toggle-save]')
    check('[P8] Save on the café profile turns into Saved', pg.get_attribute('.action-row [data-act=toggle-save]', 'aria-pressed') == 'true' and 'Saved' in pg.inner_text('.action-row'))
    pg.goto(URL + '#explore-study'); pg.wait_for_selector('.row-wrap')
    pg.click('[data-act=toggle-save][data-id=wormhole]')
    check('[P8] Save from an Explore row (button beside the row, not inside it)',
          pg.get_attribute('[data-act=toggle-save][data-id=wormhole]', 'aria-pressed') == 'true' and not pg.query_selector('.row [data-act=toggle-save]'))
    names = list_names(pg, 'saved')
    check('[P8] Saved view lists them newest first', names == ['Wormhole', 'Froth'], str(names))
    pg.focus('#tab-saved'); pg.keyboard.press('ArrowRight')
    pg.wait_for_function("() => location.hash === '#lists-study' && document.activeElement.id === 'tab-study'", timeout=5000)
    check('[P8] Arrow keys wrap across all 4 tabs (Saved → Study)', pg.evaluate("() => document.activeElement.id") == 'tab-study')
    pg.keyboard.press('ArrowLeft')
    pg.wait_for_function("() => location.hash === '#lists-saved' && document.activeElement.id === 'tab-saved'", timeout=5000)
    check('[P8] …and back (Study → Saved)', pg.evaluate("() => document.activeElement.id") == 'tab-saved')
    pg.click('[data-act=toggle-save][data-id=wormhole]')
    pg.wait_for_selector('[data-act=undo-toast]')
    check('[P8] Un-save from Saved shows Undo', list_names(pg, 'saved') == ['Froth'])
    pg.goto(URL + '#lists-saved'); pg.click('[data-act=toggle-save][data-id=froth]'); pg.click('[data-act=undo-toast]')
    check('[P8] Undo puts it back', 'Froth' in list_names(pg, 'saved'))

    # [P9] events (sample)
    pg.goto(URL + '#explore-study'); pg.wait_for_selector('#coming-title')
    coming = pg.query_selector_all('#coming-title >> xpath=../.. >> .event')
    check('[P9] Explore shows the next 3 events, labelled sample', len(coming) == 3 and 'Sample events' in pg.inner_text('#coming-title >> xpath=../..'))
    pg.click('a[href="#events"]'); pg.wait_for_function("() => location.hash === '#events' && document.querySelector('h1').textContent === 'Events'")
    check('[P9] Events screen lists all 10, soonest first, and Explore stays the active tab',
          len(pg.query_selector_all('.event')) == 10 and pg.get_attribute('.tabbar [data-tab=explore]', 'aria-current') == 'page'
          and pg.inner_text('.event-when >> nth=0').startswith('Tomorrow'))
    pg.click('[data-act=events-kind][data-k=music]'); pg.wait_for_function("() => location.hash === '#events-music' && document.querySelectorAll('.event').length < 10")
    kinds = [k.inner_text() for k in pg.query_selector_all('.event-kind')]
    check('[P9] Filter chips narrow the list (#events-music)', kinds and all(k == 'Live music' for k in kinds), str(kinds))
    pg.click('.event-cafe >> nth=0'); pg.wait_for_selector('#events-here-title')
    check('[P9] Tapping the café opens it, with an "Events here" card', 'Bueno Days' in pg.inner_text('h1') and 'Acoustic night' in pg.inner_text('#events-here-title >> xpath=../..'))
    pg.goto(URL + '#cafe-starbucks'); pg.wait_for_selector('#events-here-title')
    check('[P9] A café with no events says so', 'Nothing announced here yet.' in pg.inner_text('#events-here-title >> xpath=../..'))

    # ---------- 9. Explore wording (L) ----------
    pg.goto(URL + '#explore-social')
    pg.wait_for_selector('.ptabs')
    labels = [b.inner_text() for b in pg.query_selector_all('[data-act=explore-tab]')]
    check('[L] Explore calls it "Social", like everywhere else', labels == ['Study', 'Social', 'Grab-and-go'], str(labels))
    check('[K] Explore shows split cafés as a range', bool(re.search(r'\d\.\d–\d\.\d', pg.inner_text('#view'))))

    # ---------- 10. Persistence + errors ----------
    pg.goto(URL + '#lists-study'); pg.reload(); pg.wait_for_selector('#list-panel')
    check('State persists after reload', 'Good Ambler' in list_names(pg, 'study'))
    check('No JavaScript errors', not errors, '; '.join(errors))
    browser.close()

passed = sum(ok for _, ok, _ in results)
print(f'\n{passed}/{len(results)} checks passed')
sys.exit(0 if passed == len(results) else 1)

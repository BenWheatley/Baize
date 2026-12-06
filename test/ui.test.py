"""Browser checks for baize.html (needs Python Playwright with Chromium).

Run from anywhere:  python3 test/ui.test.py [check_name ...]
"""
import pathlib
import sys
import traceback
from playwright.sync_api import sync_playwright

URL = (pathlib.Path(__file__).resolve().parent.parent / 'baize.html').as_uri()
GAMES = {'klondike': '0', 'freecell': '1', 'golf': '2', 'pyramid': '3', 'spider': '4', 'forty': '5', 'yukon': '6', 'tripeaks': '7', 'accordion': '8', 'canfield': '9', 'bakers': '10', 'scorpion': '11', 'castle': '12'}
FACE_DOWN = 'Face-down card'

# Deals are fixed so that the checks do not depend on luck. Seed 1 of FreeCell has three
# movable aces; seed 14 of Golf has two playable column cards; seed 2 of Pyramid has exactly one
# pair (queen and ace of spades) and one king (hearts) in the free bottom row; seed 30 of Spider
# (one suit) has exactly one tap-move: the six of spades onto the seven; seed 8 of Forty Thieves
# has exactly one, the two of hearts onto the three, and no ace showing.
SEEDS = {'klondike': 7, 'freecell': 1, 'golf': 14, 'pyramid': 2, 'spider': 30, 'forty': 8, 'yukon': 3, 'tripeaks': 5, 'accordion': 1, 'canfield': 6, 'bakers': 1, 'scorpion': 1, 'castle': 1}


def status(pg):
    return pg.evaluate("document.getElementById('status').innerText.replace(/\\s+/g,' ')")


def count(pg, cls):
    return pg.locator(f'.card.{cls}').count()


def lit(pg):
    return sorted(pg.evaluate("[...document.querySelectorAll('.card.hint')].map(c => c.getAttribute('data-name'))"))


def open_game(pg, name):
    open_settings(pg)
    pg.select_option('#game', GAMES[name])
    pg.wait_for_timeout(900)
    pg.wait_for_function("document.getElementById('busy').hidden", timeout=60000)   # a winnable deal may take a while to find


def start(pg, name):
    """Replace the saved game of one ruleset with its fixed deal, and open it."""
    pg.evaluate("""([game, seed]) => localStorage.setItem('baize.v2', JSON.stringify(
        { current: game, games: { [game]: { options: {}, seed, actions: [], proved: false } } }))""", [name, SEEDS[name]])
    pg.reload()
    pg.wait_for_timeout(800)


def shift(pg, down):
    (pg.keyboard.down if down else pg.keyboard.up)('Shift')
    pg.wait_for_timeout(120)


def tap(pg, selector, where=0.5, wait=300):
    """Click the middle of an element, `where` of the way down it, and let the move settle."""
    b = pg.locator(selector).bounding_box()
    pg.mouse.click(b['x'] + b['width'] / 2, b['y'] + b['height'] * where)
    pg.wait_for_timeout(wait)


def wait_for_deal(pg):
    """Wait until a redeal (cards gathered, then dealt out) has finished."""
    pg.wait_for_timeout(100)
    pg.wait_for_function("!document.getElementById('board').dataset.dealing", timeout=10000)
    pg.wait_for_timeout(300)


def check_menu_and_saves(pg):
    names = pg.eval_on_selector_all('#game option', 'o => o.map(x => x.textContent)')
    assert names == ['Accordion', "Baker's Dozen", 'Beleaguered Castle', 'Canfield', 'Forty Thieves', 'FreeCell', 'Golf', 'Klondike', 'Pyramid', 'Scorpion', 'Spider', 'TriPeaks', 'Yukon'], names
    start(pg, 'klondike')
    box = pg.locator('.slot[data-pile=stock]').bounding_box()
    pg.mouse.click(box['x'] + box['width'] / 2, box['y'] + box['height'] / 2)
    pg.wait_for_timeout(300)
    klondike = status(pg)
    assert 'Moves 1' in klondike, klondike
    open_game(pg, 'freecell')
    open_game(pg, 'klondike')
    assert status(pg) == klondike, 'switching games must not lose the game left behind'
    pg.reload()
    pg.wait_for_timeout(700)
    assert status(pg) == klondike, 'a reload must restore the saved game'


def check_shift_highlight(pg):
    start(pg, 'freecell')
    assert count(pg, 'hint') == 0 and count(pg, 'dim') == 0
    shift(pg, True)
    assert count(pg, 'hint') > 0 and count(pg, 'dim') > 0
    assert count(pg, 'hint') + count(pg, 'dim') == pg.locator('.card').count(), 'every card is lit or dimmed'
    # Performance guard: a CSS filter, or a transition on one, forces every card's SVG to be re-rendered.
    style = pg.evaluate("""() => { const c = document.querySelector('.card.dim');
        return { filter: getComputedStyle(c).filter, transition: getComputedStyle(c).transitionProperty,
                 overlay: getComputedStyle(c, '::after').content } }""")
    assert style['filter'] == 'none', style
    assert 'filter' not in style['transition'] and 'all' not in style['transition'], style
    assert style['overlay'] != 'none', 'dimming should be an overlay'
    shift(pg, False)
    assert count(pg, 'hint') == 0 and count(pg, 'dim') == 0, 'releasing Shift clears everything'


def check_rank_keys(pg):
    start(pg, 'freecell')
    pg.keyboard.down('1')
    pg.wait_for_timeout(120)
    assert lit(pg) == ['Ace of clubs', 'Ace of diamonds', 'Ace of hearts', 'Ace of spades'], 'a rank key lights every ace'
    pg.keyboard.down('Shift')
    pg.wait_for_timeout(120)
    both = lit(pg)
    assert len(both) == 3 and all(l.startswith('Ace') for l in both), f'adding Shift keeps only the movable aces: {both}'
    pg.keyboard.up('Shift')
    pg.keyboard.up('1')
    pg.wait_for_timeout(120)
    assert count(pg, 'hint') == 0

    start(pg, 'klondike')
    for key in 'a23456789jqk0t':
        pg.keyboard.down(key)
        pg.wait_for_timeout(40)
        assert FACE_DOWN not in lit(pg), f'key {key} lit a face-down card'
        pg.keyboard.up(key)

    open_settings(pg)
    pg.focus('#game')
    pg.keyboard.press('k')
    assert count(pg, 'hint') == 0, 'rank keys are ignored while the menu has focus'
    pg.evaluate('document.activeElement.blur()')


def check_toggle_persists(pg):
    start(pg, 'golf')
    pg.click('#hints')
    assert pg.get_attribute('#hints', 'aria-pressed') == 'true' and count(pg, 'hint') > 0
    pg.reload()
    pg.wait_for_timeout(700)
    assert pg.get_attribute('#hints', 'aria-pressed') == 'true' and count(pg, 'hint') > 0, 'Show moves is remembered'
    pg.click('#hints')
    assert count(pg, 'hint') == 0 and count(pg, 'dim') == 0


def check_golf_tap_and_undo(pg):
    start(pg, 'golf')
    before = status(pg)
    shift(pg, True)
    labels = [l for l in lit(pg) if l != FACE_DOWN]
    assert labels, 'a Golf deal should offer a playable card'
    box = pg.locator(f'.card[data-name="{labels[0]}"]').bounding_box()
    shift(pg, False)
    pg.mouse.click(box['x'] + box['width'] / 2, box['y'] + box['height'] * 0.2)
    pg.wait_for_timeout(300)
    assert status(pg) != before and 'Moves 1' in status(pg), status(pg)
    pg.click('#undo')
    pg.wait_for_timeout(200)
    assert status(pg) == before, 'undo restores the position'


def check_tap_moves_are_animated_even_with_reduced_motion(pg):
    """A short slide stays when the device asks for reduced motion: iPads often do, and it is feedback."""
    context = pg.context.browser.new_context(viewport={'width': 1000, 'height': 900}, reduced_motion='reduce')
    context.route('**/fonts.googleapis.com/**', lambda route: route.abort())
    page = context.new_page()
    page.goto(URL)
    page.wait_for_timeout(700)
    check_tap_moves_are_animated(page)
    context.close()


def check_animation_survives_a_small_resize(pg):
    """A wobble of a few dozen pixels in the height (as a standalone iPad app reports) must not switch animation off."""
    pg.set_viewport_size({'width': 1000, 'height': 850})
    pg.wait_for_timeout(300)
    check_tap_moves_are_animated(pg)


def check_diagnostics_panel(pg):
    assert pg.locator('#diagnostics').is_hidden()
    for _ in range(5):
        pg.click('h1')
    assert pg.locator('#diagnostics').is_visible()
    text = pg.locator('#diagnostics').inner_text()
    assert 'inner 1000x900' in text and 'relayouts' in text, text
    for _ in range(5):
        pg.click('h1')
    assert pg.locator('#diagnostics').is_hidden()


def check_tap_moves_are_animated(pg):
    """A tapped card glides to its place, above the other cards, rather than jumping."""
    start(pg, 'golf')
    shift(pg, True)
    label = [l for l in lit(pg) if l != FACE_DOWN][0]
    box = pg.locator(f'.card[data-name="{label}"]').bounding_box()
    shift(pg, False)
    pg.evaluate("""label => { const el = document.querySelector(`.card[data-name="${label}"]`);
        window.__track = []; const t0 = performance.now();
        const sample = () => { const m = new DOMMatrix(getComputedStyle(el).transform);
            window.__track.push({ t: performance.now() - t0, x: m.m41, y: m.m42, z: +getComputedStyle(el).zIndex });
            if (performance.now() - t0 < 600) requestAnimationFrame(sample); };
        sample(); }""", label)
    pg.mouse.click(box['x'] + box['width'] / 2, box['y'] + box['height'] * 0.2)
    pg.wait_for_timeout(700)
    track = pg.evaluate("window.__track")
    far = lambda s, t: abs(s['x'] - t['x']) + abs(s['y'] - t['y']) > 8        # the last pixels of an ease-out do not count
    moving = [s for s in track if far(s, track[0]) and far(s, track[-1])]
    assert len(moving) >= 3, f'the card should be seen part-way along its path: {len(moving)} samples'
    assert all(s['z'] >= 60000 for s in moving), ('it flies above the other cards', [s for s in moving if s['z'] < 60000][:3], track[:3])
    assert track[-1]['z'] < 60000, f'and settles into the stack: {track[-1]}'


def check_freecell_drag_and_double_tap(pg):
    start(pg, 'freecell')
    cards = pg.evaluate("""() => [...document.querySelectorAll('.card')].map(c => {
        const m = c.style.transform.match(/translate\\(([-\\d.]+)px, ([-\\d.]+)px\\)/);
        return { id: c.dataset.id, x: +m[1], y: +m[2], z: +c.style.zIndex } })""")
    columns = sorted({round(c['x']) for c in cards if c['y'] > 50})
    def last_of(x):
        return sorted([c for c in cards if abs(c['x'] - x) < 2 and c['y'] > 50], key=lambda c: c['z'])[-1]['id']
    centre = lambda sel: (lambda b: (b['x'] + b['width'] / 2, b['y'] + b['height'] / 2))(pg.locator(sel).bounding_box())
    (sx, sy), (tx, ty) = centre(f'.card[data-id="{last_of(columns[0])}"]'), centre('.slot[data-pile=c0]')
    pg.mouse.move(sx, sy)
    pg.mouse.down()
    pg.mouse.move(tx, ty, steps=8)
    pg.mouse.up()
    pg.wait_for_timeout(300)
    assert 'Free cells 3 / 4' in status(pg), status(pg)
    cx, cy = centre(f'.card[data-id="{last_of(columns[1])}"]')
    pg.mouse.dblclick(cx, cy)
    pg.wait_for_timeout(300)
    assert 'Moves 2' in status(pg), status(pg)


def check_rules_card(pg):
    start(pg, 'klondike')
    assert pg.locator('.notes').count() == 0, 'the old bottom notes are gone'
    assert not pg.is_visible('#rules')
    via_menu(pg, '#rules-btn')
    assert pg.is_visible('#rules')
    assert pg.inner_text('#rules-title') == 'Klondike' and 'foundations' in pg.inner_text('#rules-text')
    assert pg.evaluate("document.activeElement.id") == 'rules-close', 'focus moves into the card'
    # nothing from the table may paint over the card: sample points across it
    covered = pg.evaluate("""() => { const r = document.getElementById('rules').getBoundingClientRect(); const bad = [];
        for (const fx of [0.1, 0.3, 0.5, 0.7, 0.9]) for (const fy of [0.1, 0.3, 0.5, 0.7, 0.9]) {
          const el = document.elementFromPoint(r.left + r.width * fx, r.top + Math.min(r.height, 500) * fy);
          if (!el || !el.closest('#rules')) bad.push([fx, fy, el && (el.className || el.tagName)]); }
        return bad }""")
    assert not covered, f'something paints over the rules card: {covered}'
    # rank keys must not light cards behind the open card
    pg.keyboard.down('a')
    pg.wait_for_timeout(100)
    assert count(pg, 'hint') == 0, 'rank keys are ignored while the rules are open'
    pg.keyboard.up('a')
    # the card is fully inside the viewport and does not overflow the page
    box = pg.locator('#rules').bounding_box()
    assert box['x'] >= 0 and box['x'] + box['width'] <= 1000, box
    # Escape closes it and returns focus to the button
    pg.keyboard.press('Escape')
    assert not pg.is_visible('#rules') and pg.evaluate("document.activeElement.id") == 'settings-btn'
    # the close button works
    via_menu(pg, '#rules-btn')
    pg.click('#rules-close')
    assert not pg.is_visible('#rules')
    # a click outside closes it
    via_menu(pg, '#rules-btn')
    pg.mouse.click(900, 700)
    assert not pg.is_visible('#rules'), 'clicking elsewhere closes the card'
    # it follows the game while open
    open_game(pg, 'golf')
    pg.click('#settings-btn')
    via_menu(pg, '#rules-btn')
    assert pg.inner_text('#rules-title') == 'Golf' and 'column' in pg.inner_text('#rules-text')
    # on a phone it stays inside the screen
    pg.set_viewport_size({'width': 400, 'height': 760})
    pg.wait_for_timeout(300)
    box = pg.locator('#rules').bounding_box()
    assert box['x'] >= 0 and box['x'] + box['width'] <= 400, box
    assert not pg.evaluate('document.documentElement.scrollWidth > innerWidth'), 'no sideways scroll'


def check_pyramid(pg):
    start(pg, 'pyramid')
    assert status(pg).count('Redeals') == 1 and 'Redeals 2' in status(pg), f'one Redeals figure, as a number: {status(pg)}'
    start(pg, 'pyramid')
    assert 'Left 28 / 28' in status(pg), status(pg)
    assert pg.locator('.slot').count() == 3, 'the stock, waste and removed pile have outlines'
    shift(pg, True)
    assert lit(pg) == sorted([FACE_DOWN, 'Ace of spades', 'King of hearts', 'Queen of spades']), lit(pg)
    shift(pg, False)

    def tap_label(label):
        tap(pg, f'.card[data-name="{label}"]', wait=250)

    tap_label('Queen of spades')
    assert pg.locator('.card.selected').count() == 1, 'the first card of a pair is selected'
    tap_label('Ace of spades')
    assert 'Left 26 / 28' in status(pg) and 'Moves 1' in status(pg), status(pg)
    pg.wait_for_timeout(300)
    out = pg.locator('.slot[data-pile=out]').bounding_box()
    gone = pg.locator('.card[data-name="Ace of spades"]').bounding_box()
    assert abs(gone['x'] - out['x']) < 3 and abs(gone['y'] - out['y']) < 3, 'removed cards go to the removed pile'
    tap_label('King of hearts')
    assert 'Left 25 / 28' in status(pg), status(pg)
    pg.click('#undo')
    pg.click('#undo')
    pg.wait_for_timeout(300)
    assert 'Left 28 / 28' in status(pg) and 'Moves 0' in status(pg), status(pg)
    # two cards that do not add up to 13 only move the selection
    cards = pg.evaluate("""() => [...document.querySelectorAll('.card')].map(c => ({
        label: c.getAttribute('data-name'), y: c.getBoundingClientRect().y }))""")
    free_row = max(c['y'] for c in cards if c['label'] != FACE_DOWN)
    bottom = [c['label'] for c in cards if abs(c['y'] - free_row) < 3 and c['label'] not in
              ('Queen of spades', 'Ace of spades', 'King of hearts')][:2]
    assert len(bottom) == 2, bottom
    tap_label(bottom[0])
    tap_label(bottom[1])
    assert 'Moves 0' in status(pg) and pg.locator('.card.selected').count() == 1, status(pg)
    # the stock draws
    box = pg.locator('.slot[data-pile=stock]').bounding_box()
    pg.mouse.click(box['x'] + box['width'] / 2, box['y'] + box['height'] / 2)
    pg.wait_for_timeout(250)
    assert 'Stock 23' in status(pg) and 'Moves 1' in status(pg), status(pg)
    assert pg.locator('.card.selected').count() == 0, 'drawing clears the selection'


STACKING_PROBLEMS = """() => {
    const cards = [...document.querySelectorAll('.card')].map(c => {
        const r = c.getBoundingClientRect();
        return { label: c.getAttribute('data-name'), x: r.x, y: r.y, w: r.width, h: r.height,
                 z: +c.style.zIndex, order: [...c.parentNode.children].indexOf(c) };
    });
    const bad = [];
    for (const a of cards) for (const b of cards) {
        const overlap = Math.min(a.x + a.w, b.x + b.w) > Math.max(a.x, b.x) + 2 &&
                        Math.min(a.y + a.h, b.y + b.h) > Math.max(a.y, b.y) + 2;
        if (!overlap || b.y - a.y < 5) continue;          // b is the lower card and must paint above a
        const above = b.z > a.z || (b.z === a.z && b.order > a.order);
        if (!above) bad.push([a.label, b.label]);
    }
    return bad;
}"""


def check_pyramid_stacking(pg):
    start(pg, 'pyramid')
    assert not pg.evaluate(STACKING_PROBLEMS), 'fresh deal'
    # A new deal reuses the card elements, so stacking must not depend on their order in the page.
    for n in range(3):
        pg.click('#new')
        wait_for_deal(pg)
        problems = pg.evaluate(STACKING_PROBLEMS)
        assert not problems, f'after new deal {n + 1}: {problems[:3]}'
    # Undo re-creates cards that were taken off the table.
    pg.evaluate("""() => localStorage.setItem('baize.v2', JSON.stringify({ current: 'pyramid', games: { pyramid: {
        options: {}, seed: 1, actions: [{ type: 'take', from: ['p6_2'] }, { type: 'take', from: ['p6_3', 'p6_4'] },
                                        { type: 'take', from: ['p5_3', 'p6_6'] }] } } }))""")
    pg.reload()
    pg.wait_for_timeout(800)
    for step in range(3):
        pg.click('#undo')
        pg.wait_for_timeout(300)
        problems = pg.evaluate(STACKING_PROBLEMS)
        assert not problems, f'after undo {step + 1}: {problems[:3]}'


def check_stacking_every_game(pg):
    for name in GAMES:
        start(pg, name)
        wait_for_deal(pg)
        problems = pg.evaluate(STACKING_PROBLEMS)
        assert not problems, f'{name}: {problems[:3]}'


def check_spider(pg):
    start(pg, 'spider')
    assert 'Runs 0 / 8' in status(pg) and 'Deals left 5' in status(pg), status(pg)
    assert pg.locator('.card').count() == 104, 'two decks are on the table'
    shift(pg, True)
    assert pg.locator('.card.hint').count() > 0, 'some card can move'
    shift(pg, False)

    def tap_card(card_id, where=0.2):
        tap(pg, f'.card[data-id="{card_id}"]', where)

    tap_card('s6.2')
    assert pg.locator('.card.selected').count() == 1, 'the first tap selects'
    tap_card('s7.2')
    assert 'Moves 1' in status(pg), status(pg)
    pg.click('#undo')
    pg.wait_for_timeout(300)
    box = pg.locator('.slot[data-pile="stock"]').bounding_box()
    pg.mouse.click(box['x'] + box['width'] / 2, box['y'] + box['height'] / 2)
    pg.wait_for_timeout(500)
    assert 'Deals left 4' in status(pg) and 'Moves 1' in status(pg), status(pg)
    problems = pg.evaluate(STACKING_PROBLEMS)
    assert not problems, problems[:3]


def check_yukon(pg):
    start(pg, 'yukon')
    assert 'Home 0 / 52' in status(pg) and 'Hidden 21' in status(pg), status(pg)
    assert pg.locator('.card').count() == 52
    assert pg.locator('#hint-btn').is_visible() and pg.locator('#options [data-option="winnable"]').count() == 2, 'Yukon has hints and winnable deals'
    # find a move that carries several cards
    move = pg.evaluate("""() => {
        const rules = CardSim.yukon, state = rules.setup({}, CardSim.mulberry32(3));
        for (const [from, es] of Object.entries(state.piles)) for (let index = 0; index < es.length - 1; index++)
            for (const to of Object.keys(state.piles)) {
                const m = { type: 'move', from, index, to };
                if (to.startsWith('t') && rules.reduce(state, m, {}).state) {
                    return { ...m, lead: es[index].card.id, landing: state.piles[to].at(-1)?.card.id, size: es.length - index };
                }
            }
        return null; }""")
    assert move and move['size'] > 1 and move['landing'], move

    def tap_card(card_id, where=0.2):
        tap(pg, f'.card[data-id="{card_id}"]', where)

    tap_card(move['lead'])
    assert pg.locator('.card.selected').count() == move['size'], 'the whole stack is selected'
    tap_card(move['landing'], 0.5)
    assert 'Moves 1' in status(pg), status(pg)
    pg.click('#undo')
    pg.wait_for_timeout(300)
    assert 'Moves 0' in status(pg)
    problems = pg.evaluate(STACKING_PROBLEMS)
    assert not problems, problems[:3]


def check_tripeaks(pg):
    start(pg, 'tripeaks')
    assert 'Left 28 / 28' in status(pg) and 'Stock 23' in status(pg), status(pg)
    assert pg.locator('.card').count() == 52
    hidden = pg.evaluate("l => [...document.querySelectorAll('.card')].filter(c => c.getAttribute('data-name') === l).length", FACE_DOWN)
    assert hidden == 18 + 23, f'only the base row and the waste show: {hidden} face down'
    play = pg.evaluate("""() => {
        const rules = CardSim.tripeaks, state = rules.setup({ wrap: 0 }, CardSim.mulberry32(5));
        const showing = state.piles.waste.at(-1).card.rank;
        return rules.moves(state, { wrap: 0 }).filter(a => a.type === 'play')
            .map(a => ({ pile: a.from, id: state.piles[a.from][0].card.id }))[0] ?? null; }""")
    assert play, 'seed 5 offers a first play'
    b = pg.locator(f'.card[data-id="{play["id"]}"]').bounding_box()
    pg.mouse.click(b['x'] + b['width'] / 2, b['y'] + b['height'] * 0.2)
    pg.wait_for_timeout(400)
    assert 'Left 27 / 28' in status(pg) and 'Moves 1' in status(pg), status(pg)
    pg.click('#undo')
    pg.wait_for_timeout(300)
    assert 'Left 28 / 28' in status(pg)
    box = pg.locator('.slot[data-pile="stock"]').bounding_box()
    pg.mouse.click(box['x'] + box['width'] / 2, box['y'] + box['height'] / 2)
    pg.wait_for_timeout(400)
    assert 'Stock 22' in status(pg), status(pg)
    problems = pg.evaluate(STACKING_PROBLEMS)
    assert not problems, problems[:3]


def check_accordion(pg):
    start(pg, 'accordion')
    assert 'Piles 52 / 52' in status(pg), status(pg)
    assert pg.locator('.card').count() == 52
    plays = pg.evaluate("""() => {
        const rules = CardSim.accordion, state = rules.setup({}, CardSim.mulberry32(1));
        const named = a => ({ from: a.from, to: a.to, lead: state.piles[a.from][0].card.id, target: state.piles[a.to][0].card.id });
        const moves = rules.moves(state);
        const once = moves.filter(a => moves.filter(b => b.from === a.from).length === 1).map(named);
        const twice = moves.filter(a => moves.filter(b => b.from === a.from).length === 2).map(named);
        return { once: once[0] ?? null, twice: twice.slice(0, 2) }; }""")
    assert plays['once'], 'seed 1 has a pile with exactly one move'
    tap(pg, f'.card[data-id="{plays["once"]["lead"]}"]', 0.5)
    assert 'Piles 51 / 52' in status(pg) and 'Moves 1' in status(pg), status(pg)
    pg.click('#undo')
    pg.wait_for_timeout(300)
    assert 'Piles 52 / 52' in status(pg), status(pg)
    drag = plays['once']
    a, b = pg.locator(f'.card[data-id="{drag["lead"]}"]').bounding_box(), pg.locator(f'.card[data-id="{drag["target"]}"]').bounding_box()
    pg.mouse.move(a['x'] + a['width'] / 2, a['y'] + a['height'] / 2)
    pg.mouse.down()
    pg.mouse.move(b['x'] + b['width'] / 2, b['y'] + b['height'] / 2, steps=8)
    pg.mouse.up()
    pg.wait_for_timeout(400)
    assert 'Piles 51 / 52' in status(pg), f'dragging a pile onto its target moves it: {status(pg)}'
    if plays['twice']:
        pg.click('#undo')
        pg.wait_for_timeout(300)
        two = plays['twice'][0]
        tap(pg, f'.card[data-id="{two["lead"]}"]', 0.5)
        assert 'Piles 52 / 52' in status(pg), 'with two places to go a tap only picks the pile up'
    problems = pg.evaluate(STACKING_PROBLEMS)
    assert not problems, problems[:3]
    pg.set_viewport_size({'width': 375, 'height': 800})
    pg.wait_for_timeout(400)
    box = pg.locator('#board').bounding_box()
    assert pg.evaluate("document.documentElement.scrollWidth <= innerWidth"), 'no sideways scrolling on a phone'
    cards = pg.evaluate("[...document.querySelectorAll('.card')].every(c => { const r = c.getBoundingClientRect(); return r.right <= innerWidth + 1 && r.left >= -1; })")
    assert cards, 'every pile is on the screen on a phone'


def check_canfield(pg):
    start(pg, 'canfield')
    assert 'Home 1 / 52' in status(pg) and 'Reserve 13' in status(pg) and 'Stock 34' in status(pg), status(pg)
    assert pg.locator('.card').count() == 52
    hidden = pg.evaluate("l => [...document.querySelectorAll('.card')].filter(c => c.getAttribute('data-name') === l).length", FACE_DOWN)
    assert hidden == 12 + 34, f'only the top of the reserve shows: {hidden} face down'
    play = pg.evaluate("""() => {
        const rules = CardSim.canfield, state = rules.setup({ draw: 3 }, CardSim.mulberry32(6));
        const move = rules.moves(state, { draw: 3 }).find(a => a.type === 'move' && a.from !== 'waste');
        return move ? { ...move, id: state.piles[move.from][move.index].card.id, target: state.piles[move.to].at(-1)?.card.id ?? null } : null; }""")
    assert play and play['target'], 'seed 6 offers a first move onto a card'
    tap(pg, f'.card[data-id="{play["id"]}"]', 0.2)
    tap(pg, f'.card[data-id="{play["target"]}"]', 0.5)
    assert 'Moves 1' in status(pg), status(pg)
    pg.click('#undo')
    pg.wait_for_timeout(300)
    assert 'Moves 0' in status(pg), status(pg)
    box = pg.locator('.slot[data-pile="stock"]').bounding_box()
    pg.mouse.click(box['x'] + box['width'] / 2, box['y'] + box['height'] / 2)
    pg.wait_for_timeout(400)
    assert 'Stock 31' in status(pg), status(pg)
    problems = pg.evaluate(STACKING_PROBLEMS)
    assert not problems, problems[:3]
    pg.set_viewport_size({'width': 375, 'height': 800})
    pg.wait_for_timeout(400)
    assert pg.evaluate("document.documentElement.scrollWidth <= innerWidth"), 'no sideways scrolling on a phone'


def check_bakers(pg):
    start(pg, 'bakers')
    assert 'Home 0 / 52' in status(pg), status(pg)
    assert pg.locator('.card').count() == 52
    play = pg.evaluate("""() => {
        const rules = CardSim.bakers, state = rules.setup({}, CardSim.mulberry32(1));
        const move = rules.moves(state, {}).find(a => !a.to.startsWith('f'));
        return move ? { id: state.piles[move.from].at(-1).card.id, target: state.piles[move.to].at(-1).card.id } : null; }""")
    assert play, 'seed 1 offers a move onto a card'
    tap(pg, f'.card[data-id="{play["id"]}"]', 0.5)
    tap(pg, f'.card[data-id="{play["target"]}"]', 0.5)
    assert 'Moves 1' in status(pg), status(pg)
    pg.click('#undo')
    pg.wait_for_timeout(300)
    assert 'Moves 0' in status(pg), status(pg)
    problems = pg.evaluate(STACKING_PROBLEMS)
    assert not problems, problems[:3]
    for width, height in ((375, 800), (800, 600)):
        pg.set_viewport_size({'width': width, 'height': height})
        pg.wait_for_timeout(400)
        assert pg.evaluate("document.documentElement.scrollWidth <= innerWidth"), f'no sideways scrolling at {width}'
        assert pg.evaluate("[...document.querySelectorAll('.card')].every(c => { const r = c.getBoundingClientRect(); return r.right <= innerWidth + 1 && r.left >= -1 && r.bottom <= innerHeight + 1; })"), f'every card fits at {width} x {height}'


def check_scorpion(pg):
    start(pg, 'scorpion')
    assert 'Runs 0 / 4' in status(pg) and 'Stock 3' in status(pg), status(pg)
    assert pg.locator('.card').count() == 52
    play = pg.evaluate("""() => {
        const rules = CardSim.scorpion, state = rules.setup({}, CardSim.mulberry32(1));
        const move = rules.moves(state, {}).find(a => a.type === 'move' && state.piles[a.to].length);
        return move ? { id: state.piles[move.from][move.index].card.id, target: state.piles[move.to].at(-1).card.id } : null; }""")
    assert play, 'seed 1 offers a move onto a card'
    tap(pg, f'.card[data-id="{play["id"]}"]', 0.2)
    tap(pg, f'.card[data-id="{play["target"]}"]', 0.5)
    assert 'Moves 1' in status(pg), status(pg)
    pg.click('#undo')
    pg.wait_for_timeout(300)
    assert 'Moves 0' in status(pg), status(pg)
    box = pg.locator('.slot[data-pile="stock"]').bounding_box()
    pg.mouse.click(box['x'] + box['width'] / 2, box['y'] + box['height'] / 2)
    pg.wait_for_timeout(500)
    assert 'Stock 0' in status(pg) and pg.locator('.card').count() == 52, status(pg)
    problems = pg.evaluate(STACKING_PROBLEMS)
    assert not problems, problems[:3]
    for width, height in ((375, 800), (800, 600)):
        pg.set_viewport_size({'width': width, 'height': height})
        pg.wait_for_timeout(400)
        assert pg.evaluate("document.documentElement.scrollWidth <= innerWidth"), f'no sideways scrolling at {width}'


def check_castle(pg):
    start(pg, 'castle')
    assert 'Home 4 / 52' in status(pg), status(pg)
    assert pg.locator('.card').count() == 52
    play = pg.evaluate("""() => {
        const rules = CardSim.castle, state = rules.setup({}, CardSim.mulberry32(1));
        const move = rules.moves(state, {}).find(a => !a.to.startsWith('f') && state.piles[a.to].length);
        return move ? { id: state.piles[move.from].at(-1).card.id, target: state.piles[move.to].at(-1).card.id } : null; }""")
    assert play, 'seed 1 offers a move onto a card'
    tap(pg, f'.card[data-id="{play["id"]}"]', 0.5)
    tap(pg, f'.card[data-id="{play["target"]}"]', 0.5)
    assert 'Moves 1' in status(pg), status(pg)
    pg.click('#undo')
    pg.wait_for_timeout(300)
    assert 'Moves 0' in status(pg), status(pg)
    problems = pg.evaluate(STACKING_PROBLEMS)
    assert not problems, problems[:3]
    for width, height in ((375, 800), (800, 600)):
        pg.set_viewport_size({'width': width, 'height': height})
        pg.wait_for_timeout(400)
        assert pg.evaluate("document.documentElement.scrollWidth <= innerWidth"), f'no sideways scrolling at {width}'


def check_forty_thieves(pg):
    start(pg, 'forty')
    assert 'Home 0 / 104' in status(pg) and 'Stock 64' in status(pg), status(pg)
    assert pg.locator('.card').count() == 104

    def tap_card(card_id, where=0.2):
        tap(pg, f'.card[data-id="{card_id}"]', where)

    tap_card('h2.1')
    tap_card('h3.1')
    assert 'Moves 1' in status(pg), status(pg)
    pg.click('#undo')
    pg.wait_for_timeout(300)
    box = pg.locator('.slot[data-pile="stock"]').bounding_box()
    pg.mouse.click(box['x'] + box['width'] / 2, box['y'] + box['height'] / 2)
    pg.wait_for_timeout(500)
    assert 'Stock 63' in status(pg) and 'Moves 1' in status(pg), status(pg)
    problems = pg.evaluate(STACKING_PROBLEMS)
    assert not problems, problems[:3]


def check_redeal_order(pg):
    """A new deal picks the cards up top first, clears the whole table, and only then deals."""
    for name in ('klondike', 'pyramid'):
        start(pg, name)
        pg.wait_for_timeout(300)
        before = pg.evaluate("""() => Object.fromEntries([...document.querySelectorAll('.card')].map(
            c => [c.dataset.id, { z: +c.style.zIndex, at: c.style.transform }]))""")
        pg.evaluate("""() => {
            window.__departures = [];
            const stock = document.querySelector('.slot[data-pile="stock"]');
            window.__anchor = stock.style.transform;
            window.__t0 = performance.now();
            new MutationObserver(() => {
                const moved = [...document.querySelectorAll('.card')].some(c => c.style.transform !== window.__anchor);
                if (moved) window.__departures.push(performance.now() - window.__t0);
            }).observe(document.getElementById('board'), { subtree: true, attributes: true, attributeFilter: ['style'] });
        }""")
        pg.click('#new')
        gathering = pg.evaluate("""() => [...document.querySelectorAll('.card')].map(c => (
            { id: c.dataset.id, delay: parseFloat(c.style.transitionDelay) || 0, at: c.style.transform }))""")
        anchor = pg.evaluate('window.__anchor')
        moving = sorted((c for c in gathering if before[c['id']]['at'] != anchor), key=lambda c: c['delay'])
        assert moving and all(c['at'] == anchor for c in moving), f'{name}: every card heads for the deck'
        zs = [before[c['id']]['z'] for c in moving]
        assert zs == sorted(zs, reverse=True), f'{name}: cards are picked up from the top of the stacking order down'
        wait_for_deal(pg)
        assert not pg.evaluate(STACKING_PROBLEMS), f'{name}: stacking after the redeal'
        gather_ms = moving[-1]['delay'] + 220
        # Every card has left in the gather phase; the first move away from the deck after that is the deal.
        later = pg.evaluate('window.__departures')
        assert later, f'{name}: the new deal was laid out'
        assert later[0] >= gather_ms, f'{name}: dealing began at {later[0]:.0f} ms, before the table was clear ({gather_ms:.0f} ms)'
        assert pg.evaluate("document.querySelectorAll('.card').length") == len(before)


def via_menu(pg, selector):
    """Press a button that lives in the menu, opening the menu first if it is not open."""
    open_settings(pg)
    pg.click(selector)


def open_settings(pg):
    if pg.locator('#settings').is_hidden():
        pg.click('#settings-btn')
    assert pg.locator('#settings').is_visible()


def choose(pg, option, value):
    """Pick a game option the way a person does: open Settings, press the button, put the panel away."""
    open_settings(pg)
    pg.click(f'button[data-option="{option}"][data-value="{value}"]')
    pg.click('#settings-close')


def check_winnable_deals(pg):
    start(pg, 'freecell')
    choose(pg, 'winnable', 1)
    wait_for_deal(pg)
    stored = pg.evaluate("JSON.parse(localStorage.getItem('baize.v2')).games.freecell")
    assert stored['options']['winnable'] == 1, stored
    assert 'No winnable' not in status(pg), status(pg)
    solved = pg.evaluate("""({ seed, options }) => {
        const rules = CardSim.freecell;
        return Boolean((f => f?.sure ? f.line : null)(CardSim.search(rules, options, rules.setup(options, CardSim.mulberry32(seed)), { nodes: 3000, winOnly: true })));
    }""", stored)
    assert solved, 'the dealt game can be won'
    pg.click('#new')
    wait_for_deal(pg)
    again = pg.evaluate("JSON.parse(localStorage.getItem('baize.v2')).games.freecell")
    assert again['seed'] != stored['seed'] and again['options']['winnable'] == 1, 'New deal keeps the setting and picks another'
    pg.evaluate('window.Worker = undefined')            # where workers are blocked the search runs on the page
    pg.click('#new')
    wait_for_deal(pg)
    last = pg.evaluate("JSON.parse(localStorage.getItem('baize.v2')).games.freecell")
    assert last['seed'] != again['seed'] and 'No winnable' not in status(pg), status(pg)
    assert pg.evaluate("""({ seed, options }) => Boolean((f => f?.sure ? f.line : null)(CardSim.search(CardSim.freecell, options,
        CardSim.freecell.setup(options, CardSim.mulberry32(seed)), { nodes: 3000, winOnly: true })))""", last), 'fallback deal can be won'
    # Spider promises winnable deals with every number of suits, four with the help of WebAssembly.
    start(pg, 'spider')
    open_settings(pg)
    assert pg.locator('[data-option-group="winnable"]').is_visible()
    pg.click('button[data-option="suits"][data-value="4"]')
    pg.wait_for_function("document.body.innerText.includes('Suits Four') && document.getElementById('busy').hidden && !document.querySelector('[data-dealing]')", timeout=60000)
    assert pg.locator('#settings').is_visible(), 'changing an option leaves the panel open, to try another'
    assert pg.locator('[data-option-group="winnable"]').is_visible()
    assert 'Deals Winnable' in status(pg), f'four suits can be searched: {status(pg)}'
    pg.keyboard.press('Escape')
    assert pg.locator('#settings').is_hidden(), 'Escape closes the panel'
    assert pg.evaluate("document.activeElement.id") == 'settings-btn'
    pg.click('#settings-btn')
    via_menu(pg, '#rules-btn')
    assert pg.locator('#settings').is_hidden() and pg.locator('#rules').is_visible(), 'only one popover at a time'


VIEWPORTS = {'phone': (390, 844, True), 'phone landscape': (844, 390, True), 'tablet': (820, 1180, True),
             'tablet landscape': (1180, 820, True), 'desktop': (1280, 800, False)}


def check_responsive(pg):
    """Every game fits every screen: nothing hangs over the table or the page edge, buttons are
    finger-sized on touch screens, and the options menu fits."""
    browser = pg.context.browser
    for label, (w, h, touch) in VIEWPORTS.items():
        context = browser.new_context(viewport={'width': w, 'height': h}, has_touch=touch, is_mobile=touch)
        context.route('**/fonts.googleapis.com/**', lambda route: route.abort())     # keep the run offline-fast
        page = context.new_page()
        page.goto(URL)
        for name in GAMES:
            start(page, name)
            fit = page.evaluate("""() => {
                const board = document.getElementById('board').getBoundingClientRect();
                const out = [...document.querySelectorAll('.card')].map(c => c.getBoundingClientRect())
                    .filter(r => r.left < board.left - 1 || r.right > board.right + 1);
                const root = document.documentElement;
                return { outside: out.length, overflowX: root.scrollWidth - root.clientWidth,
                         bottom: board.bottom, height: innerHeight };
            }""")
            assert fit['outside'] == 0, f'{label} {name}: {fit["outside"]} cards stick out of the table'
            assert fit['overflowX'] <= 0, f'{label} {name}: the page scrolls sideways'
            assert fit['bottom'] <= fit['height'] + 2, f'{label} {name}: the table runs off the bottom ({fit})'
            lock = page.evaluate("""() => { const r = document.documentElement;
                return { scrollbar: innerWidth - r.clientWidth, overflowY: r.scrollHeight - r.clientHeight,
                         overflow: getComputedStyle(r).overflow, body: getComputedStyle(document.body).overflow }; }""")
            assert lock['scrollbar'] == 0 and lock['overflowY'] <= 0 and lock['overflow'] == 'hidden' == lock['body'], f'{label} {name}: the page can scroll {lock}'
        if touch:
            small = page.evaluate("""() => [...document.querySelectorAll('.bar button, .bar select')]
                .filter(b => b.offsetParent !== null && b.getBoundingClientRect().height < 43).map(b => b.id || b.textContent)""")
            assert not small, f'{label}: buttons under 44 px: {small}'
        start(page, 'klondike')
        assert page.locator('#settings').is_hidden(), f'{label}: settings start closed'
        page.click('#settings-btn')
        panel = page.evaluate("""() => { const r = document.getElementById('settings').getBoundingClientRect(), b = document.getElementById('settings-btn').getBoundingClientRect();
            return { left: r.left, right: innerWidth - r.right, bottom: innerHeight - r.bottom, belowButton: r.top - b.bottom, rightEdge: Math.abs(r.right - b.right) }; }""")
        assert min(panel['left'], panel['right'], panel['bottom'], panel['belowButton']) >= 0 and panel['rightEdge'] < 12, f'{label}: the menu hangs from its button, inside the screen {panel}'
        reach = page.evaluate("[...document.querySelectorAll('#settings button')].filter(b => b.getBoundingClientRect().width < 20 || b.getBoundingClientRect().height < 20).length")
        assert reach == 0, f'{label}: every settings button can be hit'
        body = page.evaluate("(() => { const r = document.body.getBoundingClientRect(); return [r.left, r.top, r.width, r.height, innerWidth, innerHeight]; })()")
        assert body[:2] == [0, 0] and body[2:4] == body[4:], f'{label}: the page fills the screen exactly {body}'
        context.close()


def check_search_can_be_cancelled(pg):
    start(pg, 'freecell')
    choose(pg, 'winnable', 1)
    wait_for_deal(pg)
    # A worker that never answers stands in for a search that takes a long time.
    pg.evaluate("() => { window.Worker = class { postMessage() {} terminate() {} }; }")
    pg.click('#new')
    assert pg.locator('#busy').is_hidden(), 'a search that has only just begun shows nothing'
    pg.wait_for_timeout(600)
    assert pg.locator('#busy').is_visible() and 'winnable' in pg.locator('#busy-title').inner_text().lower()
    assert pg.locator('#busy-spinner').is_visible() and pg.locator('#busy-btn').inner_text() == 'Cancel'
    over = pg.evaluate("""() => { const r = document.getElementById('busy').getBoundingClientRect();
        return r.left == 0 && r.top == 0 && r.right == innerWidth && r.bottom == innerHeight; }""")
    assert over, 'the dialogue covers the window'
    pg.click('#busy-btn')
    wait_for_deal(pg)
    assert pg.locator('#busy').is_hidden(), 'Cancel closes the dialogue'
    assert pg.locator('.card').count() == 52, 'a deal was made all the same'
    # Escape cancels too
    pg.click('#new')
    pg.wait_for_timeout(600)
    pg.keyboard.press('Escape')
    wait_for_deal(pg)
    assert pg.locator('#busy').is_hidden()
    # A search does not give up by itself: the player chose Winnable, and Cancel (or Random) is theirs to press.
    pg.click('#new')
    pg.wait_for_timeout(3000)
    assert pg.locator('#busy').is_visible() and pg.locator('#busy-spinner').is_visible(), 'still searching'
    pg.click('#busy-btn')
    wait_for_deal(pg)
    assert 'Deals Random' in status(pg), f'a deal the player cancelled for is called random: {status(pg)}'


def check_first_deal_honours_winnable(pg):
    """The first deal of a game, and the first after switching game, are searched for like any other."""
    pg.evaluate("localStorage.removeItem('baize.v2')")
    pg.reload()
    pg.wait_for_function("document.querySelectorAll('.card').length === 52 && document.getElementById('busy').hidden", timeout=60000)
    assert 'Deals Winnable' in status(pg), status(pg)
    open_game(pg, 'freecell')
    pg.wait_for_function("document.querySelectorAll('.card').length === 52 && document.getElementById('busy').hidden", timeout=60000)
    assert 'Deals Winnable' in status(pg), status(pg)


def check_page_cannot_zoom(pg):
    assert pg.evaluate("document.querySelector('meta[name=viewport]').content") .count('user-scalable=no') == 1
    # the rules card still scrolls on its own
    via_menu(pg, '#rules-btn')
    assert pg.evaluate("getComputedStyle(document.querySelector('.rules-scroll')).overflowY") == 'auto'
    assert pg.evaluate("getComputedStyle(document.querySelector('.rules-scroll')).touchAction") == 'pan-y'
    assert pg.evaluate("getComputedStyle(document.body).touchAction") == 'none'
    # Ctrl and the wheel, and a double-click, are not allowed to zoom
    prevented = pg.evaluate("""() => [new WheelEvent('wheel', { ctrlKey: true, cancelable: true, bubbles: true }),
        new Event('gesturestart', { cancelable: true, bubbles: true })].map(e => { document.body.dispatchEvent(e); return e.defaultPrevented; })""")
    assert prevented == [True, True], prevented
    # on a touch screen nothing on the page can be selected; with a mouse, text can be
    rule = pg.evaluate("""() => [...document.styleSheets].flatMap(sheet => { try { return [...sheet.cssRules]; } catch { return []; } })
        .flatMap(r => r.cssRules && !r.media ? [...r.cssRules] : [r])      // the page's rules are in the layer "app"
        .filter(r => r.media && r.media.mediaText.includes('pointer: coarse') && r.cssText.includes('user-select: none')).length""")
    assert rule == 1, 'a (pointer: coarse) rule turns selection off'
    assert pg.evaluate("getComputedStyle(document.body).userSelect") != 'none', 'a mouse can still select text'


def check_selected_and_highlighted_combine(pg):
    """A selected card tilts and lifts; Show moves draws a ring; a card can be both."""
    start(pg, 'freecell')
    pg.click('#hints')
    label = [l for l in lit(pg) if l != FACE_DOWN][0]
    card = pg.locator(f'.card[data-name="{label}"]')
    box = card.bounding_box()
    pg.mouse.click(box['x'] + box['width'] / 2, box['y'] + box['height'] * 0.9)
    pg.wait_for_timeout(400)
    style = card.evaluate("""el => { const c = getComputedStyle(el); const m = new DOMMatrix(c.transform);
        return { angle: Math.atan2(m.b, m.a) * 180 / Math.PI, shadow: c.boxShadow, cls: el.className }; }""")
    assert 'selected' in style['cls'] and 'hint' in style['cls'], style
    assert abs(style['angle'] - 6) < 0.5, style
    after = card.bounding_box()
    centre = lambda b: (b['x'] + b['width'] / 2, b['y'] + b['height'] / 2)
    assert abs(centre(after)[0] - centre(box)[0]) < 1.5 and abs(centre(after)[1] - centre(box)[1]) < 1.5, \
        f'the card tilts about its own centre: {centre(box)} -> {centre(after)}'
    assert style['shadow'].count('rgb') >= 3, f'the ring and the lift both show: {style}'


def check_winnable_preference_is_shared(pg):
    start(pg, 'freecell')
    choose(pg, 'winnable', 1)
    wait_for_deal(pg)
    for name in ('klondike', 'golf', 'pyramid'):
        open_game(pg, name)
        pressed = pg.evaluate("document.querySelector('button[data-option=winnable][aria-pressed=true]')?.dataset.value")
        assert pressed == '1', f'{name} keeps Winnable'
    choose(pg, 'winnable', 0)
    wait_for_deal(pg)
    open_game(pg, 'freecell')
    assert pg.evaluate("document.querySelector('button[data-option=winnable][aria-pressed=true]').dataset.value") == '0'


def check_rules_text_stays_inside_the_frame(pg):
    """However far the rules are scrolled, the text (the credit line included) sits inside the gold frame."""
    pg.set_viewport_size({'width': 420, 'height': 560})
    pg.wait_for_timeout(300)
    via_menu(pg, '#rules-btn')
    for position in (0, 1):
        pg.evaluate("p => { const s = document.querySelector('.rules-scroll'); s.scrollTop = p * s.scrollHeight; }", position)
        pg.wait_for_timeout(100)
        box = pg.evaluate("""() => { const r = document.getElementById('rules').getBoundingClientRect();
            const inside = [...document.querySelectorAll('.rules-scroll > *')].map(e => e.getBoundingClientRect())
                .filter(b => b.bottom > r.top && b.top < r.bottom);              // what is on show
            const s = document.querySelector('.rules-scroll').getBoundingClientRect();
            return { frameTop: r.top + 7, frameBottom: r.bottom - 7, frameLeft: r.left + 7, frameRight: r.right - 7,
                     scroller: [s.top, s.bottom, s.left, s.right],
                     scrolls: document.querySelector('.rules-scroll').scrollHeight > document.querySelector('.rules-scroll').clientHeight }; }""")
        assert box['scrolls'], 'the rules are long enough to scroll on this screen'
        s_top, s_bottom, s_left, s_right = box['scroller']
        assert s_top >= box['frameTop'] and s_bottom <= box['frameBottom'] and s_left >= box['frameLeft'] and s_right <= box['frameRight'], \
            f'the scrolling text stays within the frame: {box}'
    assert pg.evaluate("document.getElementById('rules').scrollHeight <= document.getElementById('rules').clientHeight + 1"), 'the frame itself does not scroll'


def stats_rows(pg):
    if pg.locator('#stats').is_hidden():                # after a win the Cleared panel is this panel, already open
        via_menu(pg, '#stats-btn')
    rows = pg.evaluate("[...document.querySelectorAll('#stats-table tr')].map(r => [...r.children].map(c => c.textContent))")
    return {r[0]: r[1:] for r in rows}


def check_statistics_sort(pg):
    names = lambda: pg.evaluate("[...document.querySelectorAll('#stats-table th[scope=row]')].map(c => c.textContent)")
    via_menu(pg, '#stats-btn')
    assert names() == sorted(names()), 'the games are in alphabetical order to begin with'
    assert pg.locator('#stats-table th[aria-sort="ascending"]').inner_text().lower().startswith('game')
    pg.click('#stats-table th button.sort >> text=Game')
    assert names() == sorted(names(), reverse=True), 'a second click on Game reverses it'
    pg.click('#stats-table th button.sort >> text=Played')
    assert pg.locator('#stats-table th[aria-sort="descending"]').inner_text().lower().startswith('played')
    assert pg.evaluate("document.activeElement.textContent") == 'Played', 'the heading keeps the focus'
    pg.click('#stats-table th button.sort >> text=Best')
    assert names() == sorted(names()), 'with nothing played every game ties, so it falls back to the names'
    pg.keyboard.press('Escape')


def check_statistics(pg):
    assert stats_rows(pg)['Golf'] == ['–'] * 5, 'nothing played yet'
    pg.keyboard.press('Escape')
    assert pg.locator('#stats').is_hidden(), 'Escape closes the panel'
    assert pg.evaluate("document.activeElement.id") == 'settings-btn'
    # A saved, already-won Golf deal: load it and the win is counted, once.
    saved = pg.evaluate("""() => {
        const options = { wrap: 1, winnable: 0 }, rules = CardSim.golf;
        for (let seed = 0; seed < 200; seed++) {
            const actions = (f => f?.sure ? f.line : null)(CardSim.search(rules, options, rules.setup(options, CardSim.mulberry32(seed)), { nodes: 3000, winOnly: true }));
            if (actions) return { seed, options, actions };
        }
        return null; }""")
    assert saved
    pg.evaluate("""s => localStorage.setItem('baize.v2', JSON.stringify({ current: 'golf', games: { golf: s } }))""", saved)
    pg.reload()
    pg.wait_for_timeout(700)
    golf = stats_rows(pg)['Golf']
    moves = str(len(saved['actions']))
    assert golf == ['1', '1', '100%', moves, '1 (1)'], golf
    pg.keyboard.press('Escape')
    pg.reload()
    pg.wait_for_timeout(700)
    assert stats_rows(pg)['Golf'] == golf, 'reloading a won deal does not count it again'
    pg.keyboard.press('Escape')
    # undo and win again: still one
    pg.click('#undo')
    pg.wait_for_timeout(300)
    pg.click('#new')                                  # given up after a win that was undone: not counted either
    wait_for_deal(pg)
    assert stats_rows(pg)['Golf'] == golf, stats_rows(pg)['Golf']
    pg.keyboard.press('Escape')
    # a deal given up after a move counts as played and ends the streak
    box = pg.locator('.slot[data-pile="stock"]').bounding_box()
    pg.mouse.click(box['x'] + box['width'] / 2, box['y'] + box['height'] / 2)
    pg.wait_for_timeout(300)
    pg.click('#new')
    wait_for_deal(pg)
    assert stats_rows(pg)['Golf'] == ['2', '1', '50%', moves, '0 (1)'], stats_rows(pg)['Golf']
    # a deal with no moves, or a restart, is not counted
    pg.keyboard.press('Escape')
    pg.click('#new')
    wait_for_deal(pg)
    assert stats_rows(pg)['Golf'][0] == '2'
    # reset needs two presses
    pg.click('#stats-reset')
    assert stats_rows(pg)['Golf'][0] == '2', 'one press only arms the reset'
    pg.click('#stats-reset')
    pg.click('#stats-reset')
    assert pg.evaluate("[...document.querySelectorAll('#stats-table tr')].map(r => r.children[1].textContent).slice(1).every(t => t === '–')")


def check_hint(pg):
    """Hint lights the first move of a winning line, which really is playable and really wins."""
    saved = pg.evaluate("""() => {
        const options = { wrap: 1, winnable: 0 }, rules = CardSim.golf;
        for (let seed = 0; seed < 200; seed++) {
            const actions = (f => f?.sure ? f.line : null)(CardSim.search(rules, options, rules.setup(options, CardSim.mulberry32(seed)), { nodes: 3000, winOnly: true }));
            if (actions) return { seed, options, actions };
        }
        return null; }""")
    pg.evaluate("""s => localStorage.setItem('baize.v2', JSON.stringify({ current: 'golf', games: { golf: { seed: s.seed, options: s.options, actions: [] } } }))""", saved)
    pg.reload()
    pg.wait_for_timeout(700)
    assert pg.locator('.card.suggest').count() == 0
    pg.evaluate("() => { window.__workers = 0; const Native = Worker; window.Worker = class extends Native { constructor(...a) { window.__workers++; super(...a); } }; }")
    pg.click('#hint-btn')
    pg.wait_for_selector('.card.suggest, .slot.suggest-to', timeout=20000)
    stacking = pg.evaluate("[...document.querySelectorAll('.card.suggest')].every(el => getComputedStyle(el).zIndex === el.style.zIndex)")
    assert stacking, 'a lit card keeps its place in the stack: the hint does not lift it above its neighbours'
    said = pg.evaluate("[...document.querySelectorAll('.card.suggest, .card.suggest-to, .slot.suggest-to')].map(el => el.getAttribute('aria-label') || '')")
    assert any('suggested move' in text for text in said), 'the screen reader is told which stops the suggested move is on: ' + repr(said)
    assert pg.evaluate("window.__workers") == 1, 'the first hint searches'
    pg.click('#hint-btn')
    pg.wait_for_timeout(300)
    assert pg.evaluate("window.__workers") == 1, 'asking again for the same position does not search again'
    assert 'win is still possible' in pg.locator('#toast').inner_text(), pg.locator('#toast').inner_text()
    pg.wait_for_timeout(6500)
    assert pg.locator('#toast').is_visible(), 'the message stays until the player acts'
    first = saved['actions'][0]
    if first['type'] == 'play':
        lit_ids = pg.evaluate("[...document.querySelectorAll('.card.suggest')].map(c => c.dataset.id)")
        assert len(lit_ids) == 1, lit_ids
        b = pg.locator('.card.suggest').bounding_box()
        pg.mouse.click(b['x'] + b['width'] / 2, b['y'] + b['height'] * 0.2)
    else:
        assert pg.locator('.slot[data-pile="stock"].suggest-to, .card.suggest').count() >= 1
        box = pg.locator('.slot[data-pile="stock"]').bounding_box()
        pg.mouse.click(box['x'] + box['width'] / 2, box['y'] + box['height'] / 2)
    pg.wait_for_timeout(400)
    assert 'Moves 1' in status(pg), status(pg)
    assert pg.locator('.card.suggest').count() == 0 and pg.locator('.suggest-to').count() == 0, 'the hint goes once it is taken'
    assert pg.locator('#toast').is_hidden(), 'and so does its message'
    # the H key does the same; the message has a close button; a game with no solver has no Hint
    pg.keyboard.press('h')
    pg.wait_for_selector('.card.suggest, .slot.suggest-to', timeout=20000)
    assert pg.evaluate("window.__workers") == 1, 'the next hint along a line already found does not search either'
    assert pg.locator('#toast').is_visible()
    pg.click('#toast-close')
    assert pg.locator('#toast').is_hidden(), 'the close button dismisses the message'
    assert pg.locator('.card.suggest, .slot.suggest-to').count() >= 1, 'the lit move stays'
    start(pg, 'yukon')
    assert pg.locator('#hint-btn').is_visible(), 'Yukon can be searched'
    pg.keyboard.press('h')
    pg.wait_for_selector('.card.suggest, .slot.suggest-to', timeout=30000)
    # a position the solver cannot win still gets a plausible move, and says so
    start(pg, 'forty')
    pg.keyboard.press('h')
    pg.wait_for_selector('#toast:not([hidden])', timeout=30000)
    text = pg.locator('#toast').inner_text()
    assert 'win is still possible' in text or 'No win found' in text, text
    assert pg.locator('.card.suggest, .slot.suggest-to').count() >= 1


def setting(pg, name, value):
    pg.click(f'#settings button[data-setting="{name}"][data-value="{value}"]')


def root(pg, attribute):
    return pg.evaluate(f"document.documentElement.dataset.{attribute}")


def check_settings(pg):
    start(pg, 'klondike')
    assert (root(pg, 'felt'), root(pg, 'back'), root(pg, 'motion')) == ('green', 'red', 'normal')
    open_settings(pg)
    setting(pg, 'felt', 'blue')
    assert root(pg, 'felt') == 'blue'
    assert pg.evaluate("getComputedStyle(document.documentElement).getPropertyValue('--felt').trim()") == '#2b5a7a'
    assert pg.locator('#settings button[data-setting="felt"][data-value="blue"]').get_attribute('aria-pressed') == 'true'
    assert pg.locator('#settings button[data-setting="felt"][data-value="green"]').get_attribute('aria-pressed') == 'false'
    setting(pg, 'back', 'black')
    assert pg.evaluate("getComputedStyle(document.querySelector('.back-base')).fill") == 'rgb(29, 29, 34)'
    transition = lambda: pg.evaluate("getComputedStyle(document.querySelector('.card.ready')).transitionDuration.split(',')[0]")
    assert transition() == '0.22s'
    setting(pg, 'motion', 'fast')
    assert transition() == '0.11s'
    setting(pg, 'motion', 'off')
    assert transition() == '0s'
    setting(pg, 'motion', 'normal')
    pg.keyboard.press('Escape')
    assert pg.locator('#settings').is_hidden(), 'Escape closes the settings'
    assert pg.evaluate("document.activeElement.id") == 'settings-btn'
    pg.reload()
    pg.wait_for_timeout(700)
    assert (root(pg, 'felt'), root(pg, 'back'), root(pg, 'motion')) == ('blue', 'black', 'normal'), 'settings are kept'
    open_settings(pg)
    assert pg.locator('#settings button[data-setting="back"][data-value="black"]').get_attribute('aria-pressed') == 'true'
    assert pg.locator('#settings').is_visible()
    box = pg.locator('#settings').bounding_box()
    button = pg.locator('#settings-btn').bounding_box()
    assert box['y'] >= button['y'] + button['height'] and abs(box['x'] + box['width'] - button['x'] - button['width']) < 12, f'the menu hangs from its button {box} {button}'
    overflow = pg.evaluate("[...document.querySelectorAll('#settings button')].filter(b => { const p = document.getElementById('settings').getBoundingClientRect(), r = b.getBoundingClientRect(); return r.right > p.right || r.left < p.left; }).length")
    assert overflow == 0, 'no button sticks out of the panel'
    pg.click('#settings-close')
    assert pg.locator('#settings').is_hidden(), 'the close button closes the panel'
    pg.evaluate("localStorage.setItem('baize.settings', JSON.stringify({ felt: 'plaid', back: 'red' }))")
    pg.reload()
    pg.wait_for_timeout(700)
    assert (root(pg, 'felt'), root(pg, 'back')) == ('green', 'red'), 'a value that is not a choice falls back to the default'


def check_restart_lives_in_settings(pg):
    start(pg, 'klondike')
    deal = status(pg).split('Moves')[0]
    tap(pg, '.slot[data-pile="stock"]')
    assert 'Moves 1' in status(pg), status(pg)
    assert pg.locator('#restart').is_hidden(), 'Restart is not in the way until Settings is open'
    open_settings(pg)
    assert pg.locator('#restart').is_visible()
    pg.click('#restart')
    pg.wait_for_timeout(1200)
    assert pg.locator('#settings').is_hidden(), 'restarting puts the panel away'
    assert 'Moves 0' in status(pg) and status(pg).split('Moves')[0] == deal, ('the same deal again', status(pg))


def check_animation_setting_overrides_the_device(pg):
    context = pg.context.browser.new_context(viewport={'width': 1000, 'height': 900}, reduced_motion='reduce')
    context.route('**/fonts.googleapis.com/**', lambda route: route.abort())
    page = context.new_page()
    page.goto(URL)
    page.wait_for_timeout(700)
    assert root(page, 'motion') == 'reduced', 'Device follows the system'
    open_settings(page)
    setting(page, 'motion', 'normal')
    assert root(page, 'motion') == 'normal', 'Normal overrides the system'
    page.keyboard.press('Escape')
    check_tap_moves_are_animated(page)
    context.close()


def check_hint_dialogue_is_not_a_flash(pg):
    start(pg, 'klondike')
    pg.evaluate("""() => {
        window.Worker = class { postMessage() { setTimeout(() => this.onmessage({ data: { actions: null } }), 420); } terminate() {} };
        window.__busy = [];
        new MutationObserver(() => window.__busy.push([performance.now(), !document.getElementById('busy').hidden]))
            .observe(document.getElementById('busy'), { attributes: true, attributeFilter: ['hidden'] }); }""")
    pg.click('#hint-btn')
    pg.wait_for_selector('#toast:not([hidden])', timeout=10000)
    log = pg.evaluate("window.__busy")
    shown = [t for t, visible in log if visible]
    hidden = [t for t, visible in log if not visible]
    assert shown and hidden, log
    assert hidden[-1] - shown[0] >= 480, f'the dialogue stays up for half a second once it appears: {hidden[-1] - shown[0]:.0f} ms'


def check_hint_uses_what_the_winnable_search_found(pg):
    start(pg, 'freecell')
    choose(pg, 'winnable', 1)
    wait_for_deal(pg)
    pg.evaluate("() => { window.__workers = 0; const Native = Worker; window.Worker = class extends Native { constructor(...a) { window.__workers++; super(...a); } }; }")
    pg.click('#hint-btn')
    pg.wait_for_selector('.card.suggest, .slot.suggest-to', timeout=10000)
    assert 'win is still possible' in pg.locator('#toast').inner_text()
    assert pg.evaluate("window.__workers") == 0, 'the first hint of a winnable deal needs no search: the search that chose the deal found the line'


def won_golf(pg):
    """Load a Golf deal that is already won, which opens the Cleared panel."""
    saved = pg.evaluate("""() => {
        const options = { wrap: 1, winnable: 0 }, rules = CardSim.golf;
        for (let seed = 0; seed < 300; seed++) {
            const actions = (f => f?.sure ? f.line : null)(CardSim.search(rules, options, rules.setup(options, CardSim.mulberry32(seed)), { nodes: 3000, winOnly: true }));
            if (actions) return { seed, options, actions };
        } }""")
    pg.evaluate("s => localStorage.setItem('baize.v2', JSON.stringify({ current: 'golf', games: { golf: s } }))", saved)
    pg.reload()
    pg.wait_for_timeout(1000)


def check_panels_are_exclusive(pg):
    visible = lambda: pg.evaluate("['rules', 'stats', 'settings'].filter(id => !document.getElementById(id).hidden)")
    start(pg, 'klondike')
    via_menu(pg, '#stats-btn')
    assert visible() == ['stats']
    assert pg.evaluate("document.querySelector('.bar').inert"), 'while Statistics is up the menu button cannot be reached'
    pg.keyboard.press('Escape')
    pg.click('#settings-btn')
    pg.click('#stats-btn')
    assert visible() == ['stats'], 'the menu gives way to Statistics'
    pg.keyboard.press('Escape')
    pg.click('#settings-btn')
    pg.click('#settings-btn')
    assert visible() == [], 'the menu button closes the menu'
    via_menu(pg, '#rules-btn')
    assert visible() == ['rules']
    pg.click('#settings-btn')
    assert visible() == ['settings']
    pg.keyboard.press('Escape')
    assert visible() == [] and pg.evaluate("document.activeElement.id") == 'settings-btn'


def check_cleared_is_the_statistics_panel(pg):
    won_golf(pg)
    assert pg.locator('#stats').is_visible() and pg.locator('#stats-title').inner_text().lower() == 'cleared'
    assert 'Golf' in pg.locator('#stats-result').inner_text() and 'moves' in pg.locator('#stats-result').inner_text()
    assert pg.evaluate("[...document.querySelectorAll('#stats-table tr.current th, #stats-table tr.current td')].map(c => c.textContent)")[:3] == ['Golf', '1', '1'], 'the table has this win in it'
    assert pg.locator('#win-new').is_visible() and pg.locator('#stats-reset').is_hidden(), 'New deal in place of Reset'
    for button in ('#settings-btn', '#stats-btn', '#rules-btn'):
        assert pg.locator(button).is_disabled(), f'{button} cannot be pressed while Cleared shows'
    pg.keyboard.press('h')
    pg.click('#stats-close')
    assert pg.locator('#stats').is_hidden(), 'the close button puts it away'
    assert pg.locator('#settings-btn').is_enabled()
    via_menu(pg, '#stats-btn')
    assert pg.locator('#stats-title').inner_text().lower() == 'statistics' and pg.locator('#stats-result').is_hidden()
    assert pg.locator('#stats-reset').is_visible() and pg.locator('#win-new').is_hidden(), 'the same panel, now showing only the record'
    pg.keyboard.press('Escape')
    pg.click('#undo')
    pg.wait_for_timeout(300)
    assert pg.locator('#stats').is_hidden()
    won_golf(pg)
    assert pg.evaluate("document.getElementById('undo').closest('.bar').inert"), 'the buttons behind the Cleared panel cannot be pressed'
    pg.keyboard.press('Control+z')
    pg.wait_for_timeout(300)
    assert pg.locator('#stats').is_hidden(), 'undoing the win (Ctrl+Z still works) takes the panel away'


def check_panels_look_alike(pg):
    start(pg, 'klondike')
    pg.click('#settings-btn')
    size = lambda sel: pg.evaluate(f"getComputedStyle(document.querySelector('{sel}')).fontSize")
    settings_title = size('#settings-title')
    via_menu(pg, '#stats-btn')
    assert size('#stats-title') == settings_title, 'one title size for every panel'
    for close in ('#stats-close', '#settings-close', '#rules-close'):
        assert pg.evaluate(f"document.querySelector('{close}').parentElement.classList.contains('title-bar-controls') && !document.querySelector('{close}').classList.contains('default')"), f'{close} is a plain close mark'
    pad = lambda sel: pg.evaluate(f"(() => {{ const s = getComputedStyle(document.querySelector('{sel}')); return [s.paddingTop, s.paddingRight, s.paddingBottom, s.paddingLeft].join(' '); }})()")
    pg.keyboard.press('Escape')
    pg.click('#settings-btn')
    reference = pad('#undo')
    for sel in ('#new', '#rules-btn', '#restart', '#settings button[data-setting="motion"]', '#options button'):
        assert pad(sel) == reference, f'{sel} pads like every other button: {pad(sel)} against {reference}'
    via_menu(pg, '#stats-btn')
    assert pad('#stats-reset') == reference


def check_header_layout(pg):
    start(pg, 'golf')
    ids = lambda: pg.evaluate("[...document.querySelectorAll('.controls button')].filter(b => b.offsetParent).map(b => b.id)")
    assert ids() == ['hints', 'hint-btn', 'undo', 'finish', 'new', 'settings-btn'], ids()
    assert pg.locator('#finish').is_visible() and pg.locator('#finish').is_disabled(), 'Auto-finish is always there, faded when it cannot act'
    rows = lambda: pg.evaluate("[...document.querySelectorAll('h1, .controls button')].filter(b => b.offsetParent).map(b => Math.round(b.getBoundingClientRect().top + b.getBoundingClientRect().height / 2 + scrollY))")
    for width in (1280, 820, 600):
        pg.set_viewport_size({'width': width, 'height': 800})
        pg.wait_for_timeout(300)
        centres = rows()
        assert max(centres) - min(centres) < 30, f'the title and every button share a row at {width}px: {centres}'
    assert pg.evaluate("document.querySelector('#settings-btn').getBoundingClientRect().right") > 560 - 30, 'the menu is at the far right'
    assert pg.text_content('#game-name') == 'Golf'
    for width in range(380, 800, 20):          # no width leaves the buttons wrapped under a plate that is only part-width
        pg.set_viewport_size({'width': width, 'height': 800})
        pg.wait_for_timeout(120)
        geometry = pg.evaluate("(() => { const h = document.querySelector('h1').getBoundingClientRect(); const tops = [...document.querySelectorAll('.controls button')].filter(b => b.offsetParent).map(b => b.getBoundingClientRect().top); return [h.width, h.top, Math.max(...tops) - Math.min(...tops), Math.min(...tops) - h.top, innerWidth]; })()")
        plate, plate_top, spread, below, inner = geometry
        assert spread < 30, f'{width}px: the buttons are on one row'
        assert below < 30 or plate > inner - 40, f'{width}px: the buttons wrap under a plate that does not span the width {geometry}'
    pg.set_viewport_size({'width': 375, 'height': 800})
    pg.wait_for_timeout(300)
    h1 = pg.evaluate("(() => { const r = document.querySelector('h1').getBoundingClientRect(); const n = document.getElementById('game-name').getBoundingClientRect(); return [r.width, r.right - n.right, n.top - r.top]; })()")
    assert h1[0] > 340 and h1[1] < 30, f'on a very narrow screen the title plate spans the width with the game at its right: {h1}'
    assert pg.get_by_role('button', name='New deal').bounding_box()['width'] < 70, 'and New deal is only an icon'


def check_deals_default_to_winnable(pg):
    for name in ('klondike', 'freecell', 'golf', 'pyramid', 'spider', 'tripeaks', 'accordion', 'canfield', 'bakers', 'scorpion', 'castle'):
        start(pg, name)
        open_settings(pg)
        pressed = pg.inner_text('[data-option-group="winnable"] button[aria-pressed="true"]')
        pg.click('#settings-close')
        assert pressed == 'Winnable', f'{name} defaults to winnable deals, not {pressed}'


def check_styles(pg):
    root = lambda: pg.evaluate("document.documentElement.dataset.theme")
    start(pg, 'klondike')
    assert root() == 'steampunk', 'steampunk is the default style'
    for width in (1000, 390):
        pg.set_viewport_size({'width': width, 'height': 800})
        for value in ('cyberpunk', 'scifi', 'retro', 'steampunk'):
            open_settings(pg)
            pg.click(f'#settings button[data-setting="theme"][data-value="{value}"]')
            assert root() == value
            overflow = pg.evaluate("[...document.querySelectorAll('#settings button')].filter(b => { const p = document.getElementById('settings').getBoundingClientRect(), r = b.getBoundingClientRect(); return r.right > p.right + 1 || r.left < p.left - 1; }).length")
            assert overflow == 0, f'{value} at {width}px: no menu button sticks out'
            assert pg.evaluate("(() => { const s = document.getElementById('settings'); return s.scrollWidth <= s.clientWidth; })()"), f'{value} at {width}px: the menu does not scroll sideways'
            face = pg.evaluate("(() => { const s = getComputedStyle(document.querySelector('#undo')); return s.backgroundImage !== 'none' || s.backgroundColor !== 'rgba(0, 0, 0, 0)'; })()")
            assert face, f'{value}: buttons have a face'
    seen = set()
    for value in ('steampunk', 'cyberpunk', 'scifi', 'retro'):
        pg.click(f'#settings button[data-setting="theme"][data-value="{value}"]')
        colours = pg.evaluate("[document.documentElement, document.getElementById('settings'), document.getElementById('rules-scroll') || document.querySelector('.rules-scroll')].map(e => getComputedStyle(e).scrollbarColor)")
        assert all(c != 'auto' for c in colours) or value == 'retro', f'{value}: scrollbars are coloured {colours}'
        seen.add(colours[0])
    assert len(seen) >= 3, f'the styles colour their scrollbars differently: {seen}'
    pg.click('#settings button[data-setting="theme"][data-value="retro"]')
    close = pg.evaluate("(() => { const b = document.getElementById('settings-close').getBoundingClientRect(), h = document.querySelector('#settings .title-bar').getBoundingClientRect(); return [b.top - h.top, h.bottom - b.bottom, h.right - b.right]; })()")
    assert abs(close[0] - close[1]) <= 1.5 and close[2] >= 2, f'in the retro title bar the close button is centred and inside it {close}'
    size = lambda: pg.evaluate("(() => { const r = document.getElementById('settings-btn').getBoundingClientRect(); return [r.width, r.height]; })()")
    before = size()
    pg.hover('#settings-btn'); pg.mouse.down()
    assert size() == before, 'a pressed button keeps its size'
    pg.mouse.up()
    pg.reload()
    pg.wait_for_timeout(700)
    assert root() == 'retro', 'the style is kept'
    assert pg.evaluate("document.querySelector('meta[name=theme-color]').content") == '#008080'


def check_high_contrast_faces(pg):
    start(pg, 'klondike')
    faces = lambda: pg.evaluate("[...document.querySelectorAll('.card[data-up=\"true\"] svg')].map(s => s.innerHTML.length)")
    standard = faces()
    open_settings(pg)
    pg.click('#settings button[data-setting="faces"][data-value="contrast"]')
    assert pg.evaluate("document.documentElement.dataset.faces") == 'contrast'
    contrast = faces()
    assert contrast != standard and len(contrast) == len(standard), 'the face-up cards were redrawn in place'
    assert pg.evaluate("document.querySelectorAll('.card[data-up=\"true\"] rect[stroke-width=\"10\"]').length") >= 1, 'the faces have the thick border'
    ids = pg.evaluate("[...document.querySelectorAll('svg [id]')].map(e => e.id)")
    assert len(ids) == len(set(ids)), 'no two cards share an id (a shared gradient would draw from the wrong card)'
    pg.click('#new')
    pg.wait_for_timeout(1200)
    assert pg.evaluate("document.querySelectorAll('.card[data-up=\"true\"] rect[stroke-width=\"10\"]').length") >= 1, 'new cards use the chosen set'
    pg.reload()
    pg.wait_for_timeout(800)
    assert pg.evaluate("document.documentElement.dataset.faces") == 'contrast' and pg.evaluate("document.querySelectorAll('.card[data-up=\"true\"] rect[stroke-width=\"10\"]').length") >= 1, 'it is kept'


def announced(pg):
    pg.wait_for_timeout(200)
    return pg.evaluate("document.getElementById('announcer').textContent")


def check_keyboard_play(pg):
    start(pg, 'freecell')
    stops = lambda: pg.evaluate("[...document.querySelectorAll('#board [tabindex=\"0\"]')].length")
    focused = lambda: pg.evaluate("document.activeElement.getAttribute('aria-label')")
    assert stops() == 1, 'one place in the tab order for the whole table'
    pg.focus('#board [tabindex="0"]')
    assert 'Free cell 1, empty' == focused(), focused()
    pg.keyboard.press('ArrowRight')
    assert focused() == 'Free cell 2, empty'
    for _ in range(3):
        pg.keyboard.press('ArrowRight')
    assert focused() == 'Foundation 1, empty', 'the cells run on into the foundations'
    pg.keyboard.press('ArrowDown')
    assert focused().endswith('Column 4, card 7 of 7') or 'Column' in focused(), focused()
    pg.keyboard.press('ArrowUp')
    assert 'Column' in focused(), 'Up inside a column stays in it while there are cards above'
    pg.keyboard.press('Home')
    pg.keyboard.press('ArrowLeft')
    column = pg.evaluate("document.activeElement.getAttribute('aria-label')")
    pg.keyboard.press('End')
    top = focused()
    pg.keyboard.press('Enter')
    assert pg.evaluate("document.activeElement.getAttribute('aria-pressed')") == 'true' and announced(pg).startswith('Picked up'), announced(pg)
    pg.keyboard.press('Enter')
    assert pg.evaluate("document.activeElement.getAttribute('aria-pressed')") == 'false', 'Enter twice puts it back: a key is never a double tap'
    pg.keyboard.press('Space')
    assert pg.evaluate("document.activeElement.getAttribute('aria-pressed')") == 'true', 'Space does the same as Enter'
    pg.keyboard.press('Escape')
    assert pg.evaluate("document.activeElement.getAttribute('aria-pressed')") == 'false' and announced(pg) == 'Put it back'
    pg.keyboard.press('Enter')
    for _ in range(8):
        pg.keyboard.press('ArrowUp')           # out of the columns, to the cells above
        if 'Free cell' in focused() or 'Foundation' in focused():
            break
    while 'Free cell 1' not in focused():
        pg.keyboard.press('ArrowLeft')
    pg.keyboard.press('Enter')
    assert announced(pg).startswith('Moved') and 'to Free cell 1' in announced(pg), announced(pg)
    assert 'Free cell 1' in focused() and 'empty' not in focused(), 'the cursor stays where the card went: ' + focused()
    pg.click('#undo')
    assert announced(pg) == 'Undid the last move'
    pg.keyboard.press('Tab')
    assert not pg.evaluate("document.getElementById('board').contains(document.activeElement)"), 'Tab leaves the table'
    start(pg, 'klondike')
    pg.focus('#board [tabindex="0"]')
    assert 'Stock, 24 cards' == focused()
    pg.keyboard.press('f')
    assert 'Nothing to send home' in announced(pg)
    pg.keyboard.press('Enter')
    assert announced(pg) == 'Drew from the stock'
    pg.evaluate("document.querySelector('#board [tabindex=\"0\"]').click()")
    pg.wait_for_timeout(300)
    assert 'Moves 2' in status(pg), 'a screen reader\'s activate (a click with no pointer) acts like Enter: ' + status(pg)
    pg.keyboard.press('ArrowRight')
    ring = pg.evaluate("(() => { const r = document.querySelector('.cursor'); return r && !r.hidden; })()")
    assert ring, 'the cursor ring shows while the keyboard is in use'
    look = pg.evaluate("(() => { const s = getComputedStyle(document.querySelector('.cursor')); return { colour: s.borderTopColor, shadow: s.boxShadow }; })()")
    assert look['colour'] == 'rgb(255, 255, 255)' and '127, 220, 255' not in look['shadow'], 'the cursor is not the hint\'s cyan: ' + repr(look)
    pg.mouse.click(900, 700)
    assert pg.evaluate("document.querySelector('.cursor').hidden"), 'and goes when the pointer is used'


def check_screen_reader_semantics(pg):
    start(pg, 'klondike')
    assert pg.evaluate("document.documentElement.lang") == 'en'
    assert pg.evaluate("document.getElementById('announcer').getAttribute('aria-live')") == 'polite'
    assert pg.evaluate("document.getElementById('status').hasAttribute('aria-live')") is False, 'the status line is not read out after every move'
    nameless = pg.evaluate("""[...document.querySelectorAll('button, select')].filter(b => !b.closest('[hidden]')).filter(b => !(b.getAttribute('aria-label') || b.textContent.trim() || b.title)).map(b => b.id)""")
    assert not nameless, f'controls without a name: {nameless}'
    broken = pg.evaluate("""[...document.querySelectorAll('[aria-controls], [aria-labelledby], [aria-describedby]')].flatMap(e =>
        ['aria-controls', 'aria-labelledby', 'aria-describedby'].flatMap(a => (e.getAttribute(a) || '').split(' ').filter(Boolean).filter(id => !document.getElementById(id)))).length""")
    assert broken == 0, 'every aria reference points at something'
    tips = pg.evaluate("[...document.querySelectorAll('.title-bar-controls button, #settings-btn, #hint-btn, #undo')].filter(b => !b.title).map(b => b.id)")
    assert not tips, f'icon buttons with no tooltip: {tips}'
    unlabelled = pg.evaluate("[...document.querySelectorAll('#board [role=button]:not([aria-hidden])')].filter(e => !e.getAttribute('aria-label')).length")
    assert unlabelled == 0, 'every card a reader can reach has a label'
    hidden_ok = pg.evaluate("[...document.querySelectorAll('#board [aria-hidden=true]')].every(e => document.activeElement !== e)")
    assert hidden_ok
    # a modal dialogue shuts out the page behind it
    via_menu(pg, '#stats-btn')
    assert pg.evaluate("document.getElementById('board').inert && document.querySelector('.bar').inert"), 'the page behind a modal is inert'
    assert pg.evaluate("document.querySelector('#stats-table th[scope=row]') !== null and document.querySelector('#stats-table caption') !== null".replace(' and ', ' && '))
    pg.keyboard.press('Escape')
    assert not pg.evaluate("document.getElementById('board').inert"), 'and reachable again afterwards'
    # a win is announced
    won_golf(pg)
    assert 'cleared' in announced(pg).lower(), announced(pg)


def check_more_contrast_asked_for(pg):
    ctx = pg.context.browser.new_context(viewport={'width': 1000, 'height': 800}, contrast='more')
    page = ctx.new_page()
    page.goto(URL)
    page.wait_for_timeout(800)
    assert page.evaluate("document.documentElement.dataset.faces") == 'contrast', 'a system that asks for more contrast starts with the high-contrast faces'
    page.evaluate("localStorage.setItem('baize.settings', JSON.stringify({ faces: 'standard' }))")
    page.reload()
    page.wait_for_timeout(800)
    assert page.evaluate("document.documentElement.dataset.faces") == 'standard', 'a choice already made wins'
    ctx.close()


def check_titles_stay_put(pg):
    start(pg, 'klondike')
    pg.set_viewport_size({'width': 700, 'height': 360})        # short: every panel has to scroll
    pg.wait_for_timeout(300)
    top = lambda sel: pg.evaluate(f"document.querySelector('{sel}').getBoundingClientRect().top")
    for theme in ('steampunk', 'cyberpunk', 'scifi', 'retro'):
        open_settings(pg)
        pg.click(f'#settings button[data-setting="theme"][data-value="{theme}"]')
        before = (top('#settings-title'), top('#settings-close'))
        pg.evaluate("document.querySelector('#settings .window-body').scrollTop = 9999")
        assert pg.evaluate("document.querySelector('#settings .window-body').scrollTop") > 0, f'{theme}: the menu scrolls on a short screen'
        assert (top('#settings-title'), top('#settings-close')) == before, f'{theme}: the menu keeps its title and close button in view'
        via_menu(pg, '#stats-btn')
        before = (top('#stats-title'), top('#stats-close'))
        pg.evaluate("document.querySelector('#stats .window-body').scrollTop = 9999")
        assert (top('#stats-title'), top('#stats-close')) == before, f'{theme}: Statistics keeps its title and close button in view'
        assert pg.evaluate("(() => { const r = document.querySelector('#stats .window').getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; })()"), f'{theme}: Statistics fits a short screen'
        pg.keyboard.press('Escape')
        via_menu(pg, '#rules-btn')
        pg.wait_for_timeout(400)                                  # the card eases in
        before = (top('#rules-title'), top('#rules-close'))
        pg.evaluate("document.querySelector('.rules-scroll').scrollTop = 9999")
        assert (top('#rules-title'), top('#rules-close')) == before, f'{theme}: the rules card keeps its title and close button in view'
        pg.keyboard.press('Escape')


def check_scrollbars_sit_at_the_panel_edge(pg):
    """A panel's scrollbar is at the panel's own edge, not inset in its padding, and nothing makes the body scroll sideways."""
    measure = """panel => { const p = document.querySelector(panel), b = p.querySelector('.window-body'), pr = p.getBoundingClientRect(), r = b.getBoundingClientRect();
        const edge = r.right - (b.offsetWidth - b.clientWidth) - parseFloat(getComputedStyle(b).paddingRight);
        return { sideways: b.scrollWidth - b.clientWidth, gap: Math.round(pr.right - r.right),
                 wide: [...b.querySelectorAll('*')].filter(e => e.getBoundingClientRect().right > edge + 0.5).map(e => e.tagName + '#' + e.id) }; }"""
    start(pg, 'klondike')
    for width, height in ((1000, 620), (375, 600), (320, 360)):
        pg.set_viewport_size({'width': width, 'height': height})
        pg.wait_for_timeout(300)
        for theme in ('steampunk', 'cyberpunk', 'scifi', 'retro'):
            open_settings(pg)
            pg.click(f'#settings button[data-setting="theme"][data-value="{theme}"]')
            for name, panel, opener in (('menu', '#settings', None), ('Statistics', '#stats .window', '#stats-btn')):
                if opener:
                    via_menu(pg, opener)
                m = pg.evaluate(measure, panel)
                assert m['sideways'] <= 0 and not m['wide'], f'{theme} {width}px: the {name} does not scroll sideways {m}'
                assert m['gap'] <= 3, f'{theme} {width}px: the {name} scrollbar is at the panel edge {m}'
                if opener:
                    pg.keyboard.press('Escape')
            if theme == 'retro':           # the other styles frame the rules card with a margin on purpose
                via_menu(pg, '#rules-btn')
                gap = pg.evaluate("(() => { const w = document.querySelector('#rules'), s = w.querySelector('.rules-scroll'); return Math.round(w.getBoundingClientRect().right - s.getBoundingClientRect().right); })()")
                assert gap <= 3, f'{width}px: the rules scrollbar is at the window edge, as in the menu ({gap}px in)'
                pg.keyboard.press('Escape')


def check_retro_widgets_share_one_size(pg):
    """Retro's widgets are 98.css's size: the game picker is no taller than a button (not a 44px touch target), and the busy
    dialogue shows 98.css's block progress bar below its title bar instead of the other styles' turning ring."""
    start(pg, 'klondike')
    pg.set_viewport_size({'width': 390, 'height': 780})
    open_settings(pg)
    pg.click('#settings button[data-setting="theme"][data-value="retro"]')
    pg.wait_for_timeout(300)
    m = pg.evaluate("""(() => { const h = e => e.getBoundingClientRect().height;
        return { select: h(document.querySelector('#settings select')), button: h(document.querySelector('#rules-btn')) }; })()""")
    assert m['select'] <= m['button'] + 4, f'the game picker is the size of the other widgets {m}'
    pg.keyboard.press('Escape')
    pg.evaluate("(() => { const b = document.getElementById('busy'); b.dataset.state = 'searching'; b.hidden = false; })()")
    pg.wait_for_timeout(300)
    m = pg.evaluate("""(() => { const r = e => e.getBoundingClientRect(), bar = document.querySelector('#busy-spinner > .progress-indicator-bar'),
        sp = document.querySelector('#busy-spinner'), t = document.querySelector('#busy .title-bar');
        return { barShown: getComputedStyle(bar).display, ring: getComputedStyle(sp).borderTopWidth, below: r(sp).top >= r(t).bottom - 0.5 }; })()""")
    assert m['barShown'] == 'block' and m['ring'] == '0px', f'a progress bar, not a ring {m}'
    assert m['below'], f'the bar is under the title bar {m}'
    pg.evaluate("document.getElementById('busy').hidden = true")
    open_settings(pg)
    pg.click('#settings button[data-setting="theme"][data-value="steampunk"]')
    pg.evaluate("(() => { const b = document.getElementById('busy'); b.dataset.state = 'searching'; b.hidden = false; })()")
    pg.wait_for_timeout(200)
    shown = pg.evaluate("getComputedStyle(document.querySelector('#busy-spinner > .progress-indicator-bar')).display")
    assert shown == 'none', 'the other styles keep their ring'
    pg.evaluate("document.getElementById('busy').hidden = true")


def check_modals_cover_the_window(pg):
    """Statistics and the busy dialogue belong to the window, not to the table, so a small screen does not squeeze them."""
    start(pg, 'pyramid')
    for width, height in ((375, 667), (320, 568)):
        pg.set_viewport_size({'width': width, 'height': height})
        pg.wait_for_timeout(300)
        via_menu(pg, '#stats-btn')
        m = pg.evaluate("""(() => { const r = document.querySelector('#stats').getBoundingClientRect(), p = document.querySelector('#stats .window').getBoundingClientRect(), t = document.querySelector('#table').getBoundingClientRect();
          return { modal: [r.left, r.top, r.right, r.bottom], plaque: [p.left, p.top, p.right, p.bottom], table: t.height, w: innerWidth, h: innerHeight }; })()""")
        assert m['modal'] == [0, 0, m['w'], m['h']], f'{width}px: the modal covers the window {m}'
        assert m['plaque'][1] >= 0 and m['plaque'][3] <= m['h'] and m['plaque'][0] >= 0 and m['plaque'][2] <= m['w'], f'{width}px: Statistics fits the window {m}'
        pg.keyboard.press('Escape')


def check_popups_fit_the_window(pg):
    """Nothing that opens over the table may reach past the window, in any style, on a small phone upright or on its side;
    and the rules can be scrolled to their last line (not 'past the end')."""
    start(pg, 'freecell')
    inside = """(sel) => { const e = document.querySelector(sel); if (!e || e.hidden) return null; const r = e.getBoundingClientRect();
        return [Math.round(r.top), Math.round(r.right), Math.round(r.bottom), Math.round(r.left), innerWidth, innerHeight]; }"""
    for theme in ('steampunk', 'cyberpunk', 'scifi', 'retro'):
        pg.evaluate(f"document.documentElement.dataset.theme = '{theme}'")
        for width, height in ((375, 667), (320, 568), (667, 375), (568, 320)):
            pg.set_viewport_size({'width': width, 'height': height})
            pg.wait_for_timeout(250)
            for name, opener, selector in (('rules', ('#settings-btn', '#rules-btn'), '#rules'), ('statistics', ('#settings-btn', '#stats-btn'), '#stats .window'), ('menu', ('#settings-btn',), '#settings')):
                for button in opener:
                    pg.click(button)
                    pg.wait_for_timeout(250)
                top, right, bottom, left, w, h = pg.evaluate(inside, selector)
                assert top >= 0 and left >= 0 and right <= w and bottom <= h, f'{theme} {width}x{height}: {name} fits the window {[top, right, bottom, left, w, h]}'
                if name == 'rules':
                    pg.evaluate("document.querySelector('.rules-scroll').scrollTop = 1e6")
                    last = pg.evaluate("""() => { const s = document.querySelector('.rules-scroll').getBoundingClientRect(), c = document.querySelector('.rules .credit').getBoundingClientRect();
                        return [Math.round(c.bottom), Math.round(s.bottom), innerHeight]; }""")
                    assert last[0] <= last[1] + 1 and last[1] <= last[2], f'{theme} {width}x{height}: the last line of the rules can be reached {last}'
                pg.keyboard.press('Escape')
                pg.wait_for_timeout(150)
                pg.keyboard.press('Escape')
            pg.keyboard.press('h')                                   # the hint's message is a popup too
            pg.wait_for_selector('#toast:not([hidden])', timeout=30000)
            top, right, bottom, left, w, h = pg.evaluate(inside, '#toast')
            assert top >= 0 and left >= 0 and right <= w and bottom <= h, f'{theme} {width}x{height}: the hint message fits the window {[top, right, bottom, left, w, h]}'
            pg.keyboard.press('Escape')
    pg.evaluate("document.documentElement.dataset.theme = 'steampunk'")
    pg.set_viewport_size({'width': 1000, 'height': 800})


def check_drop_near_foundation_goes_home(pg):
    """Seed 1 of FreeCell shows three aces. One let go close to the foundations goes there; one let go far away does not."""
    start(pg, 'freecell')
    box = lambda sel: pg.locator(sel).bounding_box()
    def drag_to(card_id, dx, dy):
        c = box(f'.card[data-id="{card_id}"]')
        x, y = c['x'] + c['width'] / 2, c['y'] + c['height'] / 2
        pg.mouse.move(x, y)
        pg.mouse.down()
        pg.mouse.move(x + dx, y + dy, steps=8)
        pg.mouse.up()
        pg.wait_for_timeout(300)
    slot, card = box('.slot[data-pile=f0]'), box('.card[data-id="d1"]')
    cw = slot['width']
    drag_to('d1', slot['x'] - card['x'], slot['y'] + 1.25 * cw - card['y'])        # just under the foundations, overlapping nothing that takes it
    assert 'Moves 1' in status(pg) and 'Home 1 / 52' in status(pg), status(pg)
    start(pg, 'freecell')
    card = box('.card[data-id="d1"]')
    drag_to('d1', 0, -2.2 * cw)                                                    # two card widths away from any foundation, over nothing
    assert 'Moves 0' in status(pg), status(pg)


def check_menu_key_message_size_and_fullscreen(pg):
    start(pg, 'klondike')
    pg.keyboard.press('m')
    assert pg.locator('#settings').is_visible(), 'M opens the menu'
    pg.keyboard.press('m')
    assert pg.locator('#settings').is_hidden(), 'and closes it again'
    pg.keyboard.press('m')
    pg.keyboard.press('Escape')
    assert pg.locator('#settings').is_hidden(), 'Escape closes it too'
    pg.keyboard.press('h')
    pg.wait_for_selector('#toast:not([hidden])', timeout=30000)
    pg.keyboard.press('Escape')
    assert pg.locator('#toast').is_hidden(), 'Escape dismisses a message'

    # the message keeps to a comfortable width, and to a 16px margin on a small screen
    pg.keyboard.press('h')
    pg.wait_for_selector('#toast:not([hidden])', timeout=30000)
    box = pg.locator('#toast').bounding_box()
    assert box['width'] <= 520, box
    pg.set_viewport_size({'width': 360, 'height': 700})
    pg.wait_for_timeout(300)
    box = pg.locator('#toast').bounding_box()
    assert box['x'] >= 15 and box['x'] + box['width'] <= 345 and box['width'] > 250, f'small screen: {box}'
    pg.set_viewport_size({'width': 1000, 'height': 900})

    # bad news carries an icon in every style; Retro shows the red cross, Sci-fi a Red alert label
    for theme, icon in (('steampunk', 'alert'), ('cyberpunk', 'alert'), ('scifi', 'alert'), ('retro', 'error')):
        open_settings(pg)
        pg.click(f'#settings button[data-setting="theme"][data-value="{theme}"]')
        pg.keyboard.press('Escape')
        pg.evaluate("document.getElementById('toast').classList.add('failed')")
        shown = pg.evaluate("[...document.querySelectorAll('#toast .toast-icon')].filter(el => getComputedStyle(el).display !== 'none').map(el => el.classList.contains('alert') ? 'alert' : 'error')")
        assert shown == [icon], f'{theme}: {shown}'
        label = pg.evaluate("getComputedStyle(document.getElementById('toast'), '::before').content")
        assert ('Red alert' in label) == (theme == 'scifi'), f'{theme}: {label}'
    open_settings(pg)
    pg.click('#settings button[data-setting="theme"][data-value="steampunk"]')

    pg.evaluate("document.getElementById('toast').hidden = true")
    # full screen is offered on a desktop browser
    assert pg.locator('#settings button[data-fullscreen]').count() == 2, 'Window and Full screen'
    pg.click('#settings button[data-fullscreen="full"]')
    pg.wait_for_timeout(500)
    assert pg.evaluate("Boolean(document.fullscreenElement)"), 'the button enters full screen'
    assert pg.locator('#settings').is_hidden(), 'the menu closes with the change, as the browser takes its popover away'
    pg.keyboard.press('m')
    assert pg.locator('#settings').is_visible() and pg.locator('#settings button[data-fullscreen="full"]').get_attribute('aria-pressed') == 'true', 'M still opens it, showing where things stand'
    pg.click('#settings button[data-fullscreen="window"]')
    pg.wait_for_timeout(500)
    assert not pg.evaluate("Boolean(document.fullscreenElement)"), 'and the other leaves it'
    pg.keyboard.press('Escape')
    pg.keyboard.press('v')
    pg.wait_for_timeout(500)
    assert pg.evaluate("Boolean(document.fullscreenElement)"), 'V enters full screen'
    pg.keyboard.press('v')
    pg.wait_for_timeout(500)
    assert not pg.evaluate("Boolean(document.fullscreenElement)"), 'and leaves it'
    touch = pg.context.browser.new_context(viewport={'width': 800, 'height': 600}, has_touch=True, is_mobile=True)
    tp = touch.new_page()
    tp.goto(pg.url)
    tp.wait_for_timeout(1500)
    tp.click('#settings-btn')
    assert tp.locator('#settings button[data-fullscreen]').count() == 0, 'no full screen button on a touch screen'
    touch.close()


def check_safe_cards_play_themselves(pg):
    start(pg, 'freecell')
    open_settings(pg)
    assert pg.locator('#settings [data-setting-group="autoplay"]').count() == 1, 'FreeCell offers Safe cards'
    pg.keyboard.press('Escape')
    pg.keyboard.press('Escape')
    pg.dblclick('.card[data-id="d1"]')                                             # one ace home by hand: Stay (the default) leaves the others
    pg.wait_for_timeout(900)
    assert 'Moves 1' in status(pg), status(pg)
    start(pg, 'freecell')
    open_settings(pg)
    pg.click('#settings button[data-setting="autoplay"][data-value="safe"]')
    pg.keyboard.press('Escape')
    pg.dblclick('.card[data-id="d1"]')
    pg.wait_for_timeout(1200)
    assert 'Moves 3' in status(pg) and 'Home 3 / 52' in status(pg), f'the other two aces follow by themselves: {status(pg)}'
    assert 'safe card' in announced(pg), announced(pg)
    pg.keyboard.press('Control+z')
    pg.wait_for_timeout(300)
    assert 'Moves 0' in status(pg), f'Undo takes the whole run back: {status(pg)}'
    for name in ('yukon', 'bakers', 'castle'):
        open_game(pg, name)
        open_settings(pg)
        assert pg.locator('#settings [data-setting-group="autoplay"]').count() == 1, f'{name} offers Safe cards'
        pg.keyboard.press('Escape')
    open_game(pg, 'spider')
    open_settings(pg)
    assert pg.locator('#settings [data-setting-group="autoplay"]').count() == 0, 'a game without safe cards does not show the setting'
    pg.keyboard.press('Escape')


def check_forty_winnable_is_quick(pg):
    """The Forty Thieves search runs in WebAssembly in the worker, so a winnable deal takes about a second, not ten."""
    start(pg, 'forty')
    assert pg.evaluate("typeof CardSim.fast.forty") == 'function'
    slowest = 0
    for _ in range(3):
        t = pg.evaluate("performance.now()")
        pg.click('#new')
        wait_for_deal(pg)
        slowest = max(slowest, pg.evaluate("performance.now()") - t)
        assert 'No winnable' not in status(pg) and pg.locator('#busy').is_hidden(), status(pg)
    assert slowest < 4000, f'a winnable Forty Thieves deal took {slowest:.0f} ms'


def check_deal_label_is_the_truth(pg):
    """'Deals Winnable' says the deal was found winnable, not that Winnable is preferred; and a hint never disagrees with it."""
    start(pg, 'klondike')
    assert 'Deals Random' in status(pg), f'a deal nobody searched is not called winnable: {status(pg)}'
    pg.click('#new')
    wait_for_deal(pg)
    assert 'Deals Winnable' in status(pg), status(pg)
    pg.reload()
    pg.wait_for_timeout(800)
    assert 'Deals Winnable' in status(pg), f'a reloaded deal is still winnable: {status(pg)}'
    pg.keyboard.press('h')                                        # nothing is remembered after a reload: the hint must find the win again
    pg.wait_for_selector('#toast:not([hidden])', timeout=30000)
    assert 'A win is still possible' in pg.inner_text('#toast-text'), pg.inner_text('#toast-text')


def check_saved_deal_without_a_record_is_checked(pg):
    """A game saved before the app recorded winnability is checked once when Winnable is preferred: marked if it is
    winnable, replaced if it is not and nothing was moved, kept (and called random) if the player had begun."""
    seeds = pg.evaluate("""() => {
        const options = { wrap: 0, winnable: 1 }, found = {};
        for (let seed = 0; seed < 400 && !(found.lost !== undefined && found.won !== undefined); seed++) {
            const hint = CardSim.search(CardSim.golf, options, CardSim.golf.setup(options, CardSim.mulberry32(seed)), { nodes: 12000 });
            if (hint?.sure) found.won ??= seed; else found.lost ??= seed;
        }
        return found; }""")
    def load(seed, actions=(), wait=2500):          # the check runs in a worker, after the page is up
        pg.evaluate("""([seed, actions]) => localStorage.setItem('baize.v2', JSON.stringify(
            { current: 'golf', games: { golf: { options: { wrap: 0 }, seed, actions } } }))""", [seed, list(actions)])
        pg.reload()
        pg.wait_for_function("document.querySelectorAll('.card').length > 0", timeout=60000)
        pg.wait_for_timeout(wait)
        pg.wait_for_function("document.getElementById('busy').hidden && !document.querySelector('[data-dealing]')", timeout=60000)
    def saved():
        return pg.evaluate("JSON.parse(localStorage.getItem('baize.v2')).games.golf")
    load(seeds['won'])
    assert 'Deals Winnable' in status(pg) and saved()['seed'] == seeds['won'] and saved()['proved'] is True, (status(pg), saved())
    load(seeds['lost'])
    assert 'Deals Winnable' in status(pg) and saved()['seed'] != seeds['lost'] and saved()['proved'] is True, f'an unplayed deal that is not winnable is replaced: {status(pg)}'
    first = pg.evaluate("""seed => { const o = { wrap: 0, winnable: 1 };
        const session = new CardSim.Session(CardSim.golf, o, seed);
        return session.apply(CardSim.golf.moves(session.state, o)[0]) ? session.actions : []; }""", seeds['lost'])
    assert first, 'the lost deal has a move'
    load(seeds['lost'], first)
    assert 'Deals Random' in status(pg) and saved()['seed'] == seeds['lost'] and saved()['proved'] is False, f'a deal in progress is kept, and called random: {status(pg)}'
    pg.reload()
    pg.wait_for_timeout(600)
    assert pg.locator('#busy').is_hidden() and saved()['seed'] == seeds['lost'] and 'Deals Random' in status(pg), 'and not checked again'


def check_buttons_lose_their_words_when_narrow(pg):
    pg.set_viewport_size({'width': 390, 'height': 800})
    pg.wait_for_timeout(300)
    for label in ('Undo', 'Show moves'):
        button = pg.get_by_role('button', name=label)
        assert button.is_visible(), f'{label} is still a button with its name'
        assert button.bounding_box()['width'] < 60, f'{label} shows only its icon'
    assert pg.locator('#new').bounding_box()['width'] > 70, 'the main button keeps its words'
    top = pg.evaluate("[...document.querySelectorAll('.controls > *')].filter(e => e.offsetParent).map(e => Math.round(e.getBoundingClientRect().top))")
    assert max(top) - min(top) < 6, f'the header controls fit on one row {top}'
    pg.set_viewport_size({'width': 1000, 'height': 800})
    pg.wait_for_timeout(300)
    assert pg.locator('#undo').bounding_box()['width'] > 70, 'wide screens keep the words'


def check_hover_never_hides_a_button(pg):
    start(pg, 'klondike')
    pg.click('#settings-btn')
    chosen = pg.locator('#settings button[data-setting="felt"][aria-pressed="true"]')
    before = chosen.evaluate("b => getComputedStyle(b).backgroundImage")
    chosen.hover()
    pg.wait_for_timeout(200)
    after = chosen.evaluate("b => getComputedStyle(b).backgroundImage")
    assert 'gradient' in after and 'rgb(251, 233, 168)' in after, f'the chosen button brightens on hover: {after}'
    other = pg.locator('#settings button[data-setting="felt"][aria-pressed="false"]').first
    resting = other.evaluate("b => getComputedStyle(b).backgroundColor")
    other.hover()
    pg.wait_for_timeout(200)
    assert other.evaluate("b => getComputedStyle(b).backgroundColor") != resting, 'an unchosen one shows hover too'


def check_game_menu_gives_up_focus(pg):
    open_settings(pg)
    pg.focus('#game')
    pg.select_option('#game', GAMES['golf'])
    pg.wait_for_timeout(900)
    assert pg.locator('#settings').is_visible(), 'choosing a game leaves the menu open'
    assert pg.evaluate("document.activeElement.id") != 'game', 'rank keys would be typed into the menu'
    pg.keyboard.press('Shift')                       # and the keys reach the game
    pg.keyboard.up('Shift')


def check_win_panel_is_on_top(pg):
    """The plaque that announces a win must not be painted over by cards."""
    for name in ('klondike', 'freecell', 'spider'):
        start(pg, name)
        pg.evaluate("() => { document.getElementById('stats').hidden = false; }")
        covered = pg.evaluate("""() => {
            const r = document.querySelector('#stats .window').getBoundingClientRect();
            const points = [[.1, .1], [.5, .5], [.9, .9], [.1, .9], [.9, .1]];
            return points.filter(([x, y]) => !document.elementFromPoint(r.left + r.width * x, r.top + r.height * y)?.closest('.modal')).length;
        }""")
        assert covered == 0, f'{name}: cards paint over the win plaque at {covered} of 5 points'


CHECKS = [check_menu_and_saves, check_shift_highlight, check_rank_keys, check_toggle_persists,
          check_golf_tap_and_undo, check_tap_moves_are_animated, check_animation_survives_a_small_resize, check_diagnostics_panel, check_tap_moves_are_animated_even_with_reduced_motion, check_freecell_drag_and_double_tap, check_rules_card, check_pyramid, check_pyramid_stacking, check_stacking_every_game, check_spider, check_forty_thieves, check_yukon, check_tripeaks, check_accordion, check_canfield, check_bakers, check_scorpion, check_castle, check_redeal_order, check_winnable_deals, check_responsive, check_search_can_be_cancelled, check_page_cannot_zoom, check_statistics, check_statistics_sort, check_settings, check_restart_lives_in_settings, check_panels_are_exclusive, check_cleared_is_the_statistics_panel, check_panels_look_alike, check_styles, check_high_contrast_faces, check_keyboard_play, check_screen_reader_semantics, check_more_contrast_asked_for, check_titles_stay_put, check_scrollbars_sit_at_the_panel_edge, check_retro_widgets_share_one_size, check_modals_cover_the_window, check_popups_fit_the_window, check_drop_near_foundation_goes_home, check_safe_cards_play_themselves, check_menu_key_message_size_and_fullscreen, check_forty_winnable_is_quick, check_deal_label_is_the_truth, check_saved_deal_without_a_record_is_checked, check_first_deal_honours_winnable, check_header_layout, check_deals_default_to_winnable, check_buttons_lose_their_words_when_narrow, check_hover_never_hides_a_button, check_hint_dialogue_is_not_a_flash, check_hint_uses_what_the_winnable_search_found, check_animation_setting_overrides_the_device, check_hint, check_rules_text_stays_inside_the_frame, check_selected_and_highlighted_combine, check_winnable_preference_is_shared, check_game_menu_gives_up_focus, check_win_panel_is_on_top]

if sys.argv[1:]:                       # run only the checks named on the command line
    CHECKS = [c for c in CHECKS if c.__name__ in sys.argv[1:]]

with sync_playwright() as p:
    browser = p.chromium.launch(args=['--disable-features=OverlayScrollbar,FluentOverlayScrollbar,FluentScrollbar'])   # classic scrollbars, which take room, as most desktops draw them
    failures = 0
    for check in CHECKS:
        context = browser.new_context(viewport={'width': 1000, 'height': 900})
        context.route('**/fonts.googleapis.com/**', lambda route: route.abort())
        page = context.new_page()
        errors = []
        page.on('pageerror', lambda e: errors.append(e.stack or str(e)))
        page.goto(URL)
        page.wait_for_timeout(700)
        try:
            check(page)
            assert not errors, errors
            print('ok  ', check.__name__)
        except AssertionError as e:
            failures += 1
            print('FAIL', check.__name__, '-', e)
            traceback.print_exc()
        page.context.close()
    browser.close()
    raise SystemExit(1 if failures else 0)

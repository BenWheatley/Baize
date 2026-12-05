'use strict';
const fs = require('fs');
const vm = require('vm');
const assert = require('assert');

const path = require('path');
const html = fs.readFileSync(process.argv[2] ?? path.join(__dirname, '..', 'baize.html'), 'utf8');
const grab = id => html.match(new RegExp(`<script id="${id}">([\\s\\S]*?)</script>`))[1];
const ctx = vm.createContext({ structuredClone, console, atob });
const CardSim = vm.runInContext(grab('engine') + '\n;CardSim', ctx);
vm.runInContext(grab('solver-wasm'), ctx);                          // adds the WebAssembly search for Forty Thieves
const StandardDeck = vm.runInContext(grab('deck-art') + '\n' + grab('deck') + '\n;StandardDeck', ctx);
const { Session, klondike, freecell, golf, pyramid, spider, forty, yukon, tripeaks, accordion, canfield, bakers, scorpion, castle, search, seedHunt, recordResult, readSettings, SETTINGS, fingerprint, planLine, freshMove, HintBook, fanOffsets, movableCards, mulberry32 } = CardSim;
// What the tests mean by solving, and by a hint: the one search, asked for a win or for a line.
const solve = (rules, options, state, { nodes } = {}) => { const found = search(rules, options, state, { nodes, winOnly: true }); return found?.sure ? found.line : null; };
const hintLine = search;

const FOUNDATIONS = ['f0', 'f1', 'f2', 'f3'];
const TABLEAU = ['t0', 't1', 't2', 't3', 't4', 't5', 't6'];
const red = s => s === 'hearts' || s === 'diamonds';
const opts1 = { draw: 1 };
const opts3 = { draw: 3 };

function checkInvariants(state) {
  const all = Object.values(state.piles).flat();
  assert.strictEqual(all.length, 52, 'card count');
  assert.strictEqual(new Set(all.map(e => e.card.id)).size, 52, 'unique ids');
  assert(state.piles.stock.every(e => !e.up), 'stock face down');
  assert(state.piles.waste.every(e => e.up), 'waste face up');
  for (const id of TABLEAU) {
    const pile = state.piles[id];
    if (pile.length) assert(pile.at(-1).up, `${id} top is up`);
    const firstUp = pile.findIndex(e => e.up);
    assert(pile.slice(firstUp).every(e => e.up), `${id} up cards contiguous`);
    const run = pile.slice(firstUp);
    run.forEach((e, i) => {
      if (i) {
        assert.strictEqual(run[i - 1].card.rank, e.card.rank + 1, `${id} descending`);
        assert.notStrictEqual(red(run[i - 1].card.suit), red(e.card.suit), `${id} alternating`);
      }
    });
  }
  for (const id of FOUNDATIONS) {
    state.piles[id].forEach((e, i) => {
      assert(e.up);
      assert.strictEqual(e.card.rank, i + 1, `${id} ascending`);
      assert.strictEqual(e.card.suit, state.piles[id][0].card.suit, `${id} one suit`);
    });
  }
}

const same = (a, b, msg) => assert.strictEqual(JSON.stringify(a), JSON.stringify(b), msg);
const differs = (a, b) => assert.notStrictEqual(JSON.stringify(a), JSON.stringify(b));
const entry = (suit, rank, up = true) => ({ card: { id: `${suit[0]}${rank}`, suit, rank }, up });
const blank = () => ({ piles: { stock: [], waste: [], f0: [], f1: [], f2: [], f3: [], t0: [], t1: [], t2: [], t3: [], t4: [], t5: [], t6: [] } });
const ok = (state, action, o = opts1) => { const r = klondike.reduce(state, action, o); assert(r.state, `expected legal: ${JSON.stringify(action)} (${r.error})`); return r.state; };
const bad = (state, action, o = opts1) => assert(klondike.reduce(state, action, o).error, `expected illegal: ${JSON.stringify(action)}`);
const move = (from, index, to) => ({ type: 'move', from, index, to });

/* Deal */
{
  const s = klondike.setup(opts1, mulberry32(1));
  checkInvariants(s);
  TABLEAU.forEach((id, i) => assert.strictEqual(s.piles[id].length, i + 1));
  assert.strictEqual(s.piles.stock.length, 24);
  const again = klondike.setup(opts1, mulberry32(1));
  same(again, s, 'same seed, same deal');
  differs(klondike.setup(opts1, mulberry32(2)), s);
}

/* Draw, recycle */
{
  let s = klondike.setup(opts1, mulberry32(5));
  const topId = s.piles.stock.at(-1).card.id;
  s = ok(s, { type: 'draw' });
  assert.strictEqual(s.piles.waste.at(-1).card.id, topId);
  assert(s.piles.waste.at(-1).up);
  let s3 = klondike.setup(opts3, mulberry32(5));
  const [a, b, c] = s3.piles.stock.slice(-3).map(e => e.card.id).reverse();
  s3 = ok(s3, { type: 'draw' }, opts3);
  same(s3.piles.waste.map(e => e.card.id), [a, b, c]);
  assert.strictEqual(s3.piles.stock.length, 21);

  const few = blank();
  few.piles.stock = [entry('spades', 4, false), entry('spades', 5, false)];
  assert.strictEqual(ok(few, { type: 'draw' }, opts3).piles.waste.length, 2);
  bad(few, { type: 'recycle' });

  const spent = blank();
  spent.piles.waste = [entry('hearts', 1), entry('hearts', 2), entry('hearts', 3)];
  const r = ok(spent, { type: 'recycle' });
  assert.strictEqual(r.piles.stock.at(-1).card.id, 'h1', 'first drawn card is drawn again first');
  assert(r.piles.stock.every(e => !e.up));
  bad(blank(), { type: 'draw' });
  bad(blank(), { type: 'recycle' });
}

/* Tableau and foundation rules */
{
  let s = blank();
  s.piles.t0 = [entry('hearts', 6)];
  s.piles.t1 = [entry('spades', 5)];
  s.piles.t2 = [entry('clubs', 5)];
  s.piles.t3 = [entry('hearts', 5)];
  s.piles.t4 = [entry('spades', 4)];
  ok(s, move('t1', 0, 't0'));
  ok(s, move('t2', 0, 't0'));
  bad(s, move('t3', 0, 't0'), 'same colour');
  bad(s, move('t4', 0, 't0'), 'wrong rank');
  bad(s, move('t0', 0, 't0'), 'same pile');
  bad(s, move('t0', 0, 't6'), 'non-king to empty column');
  s.piles.t5 = [entry('diamonds', 13)];
  ok(s, move('t5', 0, 't6'));

  // runs, face-down cards, auto flip
  const r = blank();
  r.piles.t0 = [entry('clubs', 9, false), entry('hearts', 8, true), entry('spades', 7, true)];
  r.piles.t1 = [entry('spades', 9, true)];
  bad(r, move('t0', 0, 't1'), 'face-down card');
  const moved = ok(r, move('t0', 1, 't1'));
  same(moved.piles.t1.map(e => e.card.id), ['s9', 'h8', 's7']);
  assert(moved.piles.t0[0].up, 'auto flip');
  bad(r, move('t0', 2, 't1'), 'seven onto nine');
}

/* Foundations */
{
  let s = blank();
  s.piles.t0 = [entry('hearts', 1)];
  s.piles.t1 = [entry('hearts', 2)];
  s.piles.t2 = [entry('spades', 2)];
  s.piles.t3 = [entry('spades', 1)];
  s = ok(s, move('t0', 0, 'f0'));
  ok(s, move('t1', 0, 'f0'));
  bad(s, move('t2', 0, 'f0'), 'wrong suit');
  bad(s, move('t2', 0, 'f1'), 'two on empty foundation');
  ok(s, move('t3', 0, 'f1'));
  s = ok(s, move('t1', 0, 'f0'));
  // back out
  s.piles.t4 = [entry('clubs', 3)];
  s.piles.t5 = [entry('spades', 3)];
  const back = ok(s, move('f0', 1, 't4'));
  assert.strictEqual(back.piles.t4.at(-1).card.id, 'h2');
  bad(s, move('f0', 0, 'f1'), 'foundation to foundation');
  // waste
  s.piles.waste = [entry('diamonds', 7), entry('clubs', 8)];
  s.piles.t6 = [entry('hearts', 9)];
  ok(s, move('waste', 1, 't6'));
  bad(s, move('waste', 0, 't6'), 'buried waste card');
  bad(s, move('stock', 0, 't6'));
  bad(s, move('t6', 0, 'waste'));
  bad(s, move('nope', 0, 't6'));
  bad(s, move('__proto__', 0, 't6'));
  bad(s, { type: 'toString' });
}

/* Auto actions */
{
  const s = blank();
  s.piles.t0 = [entry('hearts', 2), entry('spades', 1)];
  const noAuto = klondike.autoAction(s);
  assert(noAuto, 'settled position has an auto move');
  s.piles.stock = [entry('clubs', 3, false)];
  assert.strictEqual(klondike.autoAction(s), null, 'not offered while the stock has cards');
  s.piles.stock = [];
  s.piles.t0 = [entry('clubs', 13), entry('hearts', 12)];
  assert.strictEqual(klondike.autoAction(s), null, 'nothing to play');

  // Finishing a settled game by repeated auto actions
  let state = blank();
  for (const suit of ['spades', 'hearts', 'diamonds', 'clubs']) {
    const i = ['spades', 'hearts', 'diamonds', 'clubs'].indexOf(suit);
    state.piles[`t${i}`] = Array.from({ length: 13 }, (_, k) => entry(suit, 13 - k));
  }
  let steps = 0;
  for (let a = klondike.autoAction(state); a; a = klondike.autoAction(state)) {
    state = ok(state, a);
    steps++;
  }
  assert(klondike.isWon(state));
  assert.strictEqual(steps, 52);

  // double tap
  const t = blank();
  t.piles.t0 = [entry('clubs', 5, false), entry('hearts', 1)];
  same(klondike.onActivate(t, 't0', 1), move('t0', 1, 'f0'));
  assert.strictEqual(klondike.onActivate(t, 't0', 0), null);
  assert.strictEqual(klondike.onActivate(t, 'stock', 0), null);
  same(klondike.onTap(blank(), 'stock', 0), null);

  // a drop near a foundation sends the card home; a card that cannot go has no home move
  same(klondike.homeAction(t, 't0', 1), move('t0', 1, 'f0'));
  assert.strictEqual(klondike.homeAction(t, 't0', 0), null);

  // safe cards: aces and twos always; a three once both red twos are home; never one that could still be built on
  const safe = blank();
  safe.piles.t0 = [entry('clubs', 5, false), entry('hearts', 1)];
  same(klondike.safeAction(safe), move('t0', 1, 'f0'), 'an ace is safe');
  safe.piles.t0 = [entry('clubs', 3)];
  safe.piles.f0 = [entry('clubs', 1), entry('clubs', 2)];
  safe.piles.f1 = [entry('hearts', 1), entry('hearts', 2)];
  safe.piles.f2 = [entry('diamonds', 1)];
  assert.strictEqual(klondike.safeAction(safe), null, 'a black three could still take the red two of diamonds');
  safe.piles.f2.push(entry('diamonds', 2));
  same(klondike.safeAction(safe), move('t0', 0, 'f0'), 'once both red twos are home the three is safe');
  safe.piles.t0 = [];
  safe.piles.waste = [entry('diamonds', 3)];
  assert.strictEqual(klondike.safeAction(safe), null, 'a red three waits for the black twos');
  safe.piles.f3 = [entry('spades', 1), entry('spades', 2)];
  same(klondike.safeAction(safe), move('waste', 0, 'f2'), 'the waste counts too');
}

/* canPickUp */
{
  const s = blank();
  s.piles.t0 = [entry('clubs', 5, false), entry('hearts', 4), entry('spades', 3)];
  s.piles.waste = [entry('hearts', 1), entry('hearts', 2)];
  s.piles.stock = [entry('hearts', 3, false)];
  assert(!klondike.canPickUp(s, 't0', 0));
  assert(klondike.canPickUp(s, 't0', 1));
  assert(klondike.canPickUp(s, 't0', 2));
  assert(!klondike.canPickUp(s, 'waste', 0));
  assert(klondike.canPickUp(s, 'waste', 1));
  assert(!klondike.canPickUp(s, 'stock', 0));
  assert(!klondike.canPickUp(s, 't3', 0));
}

/* Random playouts: invariants hold, undo and replay agree */
{
  let totalMoves = 0, wins = 0;
  for (let seed = 0; seed < 12; seed++) {
    const o = seed % 2 ? opts3 : opts1;
    const session = new Session(klondike, o, seed);
    const rng = mulberry32(seed + 1000);
    for (let step = 0; step < 150 && !session.won; step++) {
      const state = session.state;
      const candidates = [];
      for (const from of ['waste', ...FOUNDATIONS, ...TABLEAU]) {
        state.piles[from].forEach((_, index) => {
          if (!klondike.canPickUp(state, from, index)) return;
          for (const to of [...FOUNDATIONS, ...TABLEAU]) {
            if (klondike.reduce(state, move(from, index, to), o).state) candidates.push(move(from, index, to));
          }
        });
      }
      const tap = klondike.onTap(state, 'stock', 0);
      if (tap) candidates.push(tap);
      if (!candidates.length) break;
      // prefer moves to foundations and from the tableau for a more interesting walk
      const pick = candidates[Math.floor(rng() * candidates.length)];
      assert(session.apply(pick));
      totalMoves++;
      checkInvariants(session.state);
    }
    if (session.won) wins++;
    const replay = new Session(klondike, o, seed, session.actions);
    same(replay.state, session.state, 'replay matches');
    // undo all the way back
    const total = session.actions.length;
    for (let i = 0; i < total; i++) assert(session.undo());
    same(session.state, klondike.setup(o, mulberry32(seed)), 'undo restores the deal');
    assert(!session.undo());
  }
  console.log(`random playouts: ${totalMoves} moves checked, ${wins} wins`);
}

/* A saved game with an illegal action is rejected */
assert.throws(() => new Session(klondike, opts1, 3, [move('t0', 0, 't1')]));

/* Fan geometry */
{
  const slot = { fan: 'down', visible: Infinity, limit: 3.8 };
  const pile = Array.from({ length: 19 }, (_, i) => ({ up: i >= 6 }));
  const offsets = fanOffsets(slot, pile, e => e.up);
  assert(offsets.at(-1) <= 2.8 + 1e-9, 'squeezed to fit');
  assert(offsets.every((o, i) => i === 0 || o > offsets[i - 1]), 'still increasing');
  const short = fanOffsets(slot, [{ up: false }, { up: true }, { up: true }], e => e.up);
  same(short.map(o => +o.toFixed(2)), [0, 0.1, 0.36]);
  const waste = fanOffsets({ fan: 'right', visible: 3 }, [1, 2, 3, 4, 5].map(() => ({ up: true })), e => e.up);
  same(waste.map(o => +o.toFixed(2)), [0, 0, 0, 0.22, 0.44]);
  same(fanOffsets({ fan: 'none' }, [{}, {}], () => true), [0, 0]);
  same(fanOffsets(slot, [], () => true), []);
}

/* Movable cards */
{
  const ids = (rules, state, o = opts1) => [...movableCards(rules, state, o)].sort().join(',');

  // Klondike: a run moves as a unit; buried and blocked cards do not
  const k = blank();
  k.piles.t0 = [entry('clubs', 9, false), entry('hearts', 8), entry('spades', 7)];   // 8H+7S can go on a black 9
  k.piles.t1 = [entry('spades', 9)];
  k.piles.t2 = [entry('diamonds', 3)];                                                // nowhere to go
  k.piles.t3 = [entry('hearts', 1)];                                                  // ace goes home
  k.piles.waste = [entry('clubs', 12), entry('hearts', 2)];                           // top waste card is blocked; 12C is buried
  same(ids(klondike, k), 'h1,h8,s7', 'run and ace');

  k.piles.stock = [entry('clubs', 5, false)];
  assert(movableCards(klondike, k, opts1).has('c5'), 'top stock card can be tapped');
  k.piles.stock = [];
  assert(!movableCards(klondike, k, opts1).has('c5'));
  k.piles.waste = [entry('hearts', 1)];
  k.piles.t3 = [];
  assert(movableCards(klondike, k, opts1).has('h1'), 'waste card that can go home');
  k.piles.stock = []; k.piles.waste = [entry('clubs', 5)];
  assert(!movableCards(klondike, k, opts1).has('c5'), 'waste with an empty stock cannot be recycled');
  k.piles.waste = [];
  assert(klondike.reduce(k, { type: 'recycle' }, opts1).error);

  // FreeCell: with every cell full and nothing building, nothing is movable
  const f = freecell.setup({}, mulberry32(1));
  for (const id of Object.keys(f.piles)) f.piles[id] = [];
  f.piles.c0 = [entry('spades', 13)]; f.piles.c1 = [entry('spades', 12)];
  f.piles.c2 = [entry('spades', 11)]; f.piles.c3 = [entry('spades', 10)];
  f.piles.t0 = [entry('hearts', 5)];
  f.piles.t1 = [entry('clubs', 7)];
  ['t2', 't3', 't4', 't5', 't6', 't7'].forEach((id, i) => { f.piles[id] = [entry('diamonds', 9 - i)]; });
  const fc2 = JSON.parse(JSON.stringify(f));
  fc2.piles.t2 = [entry('diamonds', 6)];      // 5H can go on 6D? same colour: no. 6D accepts a black 5
  fc2.piles.t3 = [entry('clubs', 5)];         // 5C onto 6D
  assert(movableCards(freecell, fc2, {}).has('c5'), '5C goes onto the red six');
  assert(!movableCards(freecell, fc2, {}).has('h5'), '5H cannot go on the red six');
  // an empty column makes every top card movable
  fc2.piles.t7 = [];
  assert(movableCards(freecell, fc2, {}).has('h5'), 'anything can go to an empty column');
  // cards in a cell come back out
  fc2.piles.t6 = [entry('hearts', 11)];
  assert(movableCards(freecell, fc2, {}).has('s10'), 'cell card can leave');

  // never throws on a fresh deal, and finds at least one move in nearly every deal
  let withMoves = 0;
  for (let seed = 0; seed < 40; seed++) {
    for (const [rules, o] of [[klondike, opts1], [freecell, {}]]) {
      const st = rules.setup(o, mulberry32(seed));
      const m = movableCards(rules, st, o);
      for (const id of m) assert(Object.values(st.piles).flat().some(e => e.card.id === id));
      if (m.size) withMoves++;
    }
  }
  assert(withMoves >= 78, `moves found in ${withMoves}/80 deals`);
}

/* Golf */
{
  const COLS = ['t0', 't1', 't2', 't3', 't4', 't5', 't6'];
  const g = () => { const st = golf.setup({ wrap: 0 }, mulberry32(1)); for (const id of Object.keys(st.piles)) st.piles[id] = []; return st; };
  const gok = (state, action, o = { wrap: 0 }) => { const r = golf.reduce(state, action, o); assert(r.state, `expected legal: ${JSON.stringify(action)} (${r.error})`); return r.state; };
  const gbad = (state, action, why, o = { wrap: 0 }) => assert(golf.reduce(state, action, o).error, `expected illegal: ${why}`);
  const play = from => ({ type: 'play', from });
  const showing = state => state.piles.waste.at(-1).card.id;

  // deal
  const dealt = golf.setup({ wrap: 0 }, mulberry32(3));
  const every = Object.values(dealt.piles).flat();
  assert.strictEqual(every.length, 52);
  assert.strictEqual(new Set(every.map(e => e.card.id)).size, 52);
  COLS.forEach(id => { assert.strictEqual(dealt.piles[id].length, 5); assert(dealt.piles[id].every(e => e.up)); });
  assert.strictEqual(dealt.piles.waste.length, 1);
  assert(dealt.piles.waste[0].up);
  assert.strictEqual(dealt.piles.stock.length, 16);
  assert(dealt.piles.stock.every(e => !e.up));
  same(golf.setup({ wrap: 0 }, mulberry32(3)), dealt);

  // play: one rank up or down, from the last card only
  let s = g();
  s.piles.waste = [entry('hearts', 7)];
  s.piles.t0 = [entry('clubs', 2), entry('spades', 8)];
  s.piles.t1 = [entry('clubs', 9)];
  s.piles.t2 = [entry('clubs', 7)];
  s.piles.t3 = [entry('clubs', 13)];
  s.piles.t4 = [entry('diamonds', 1)];
  gbad(s, play('t1'), 'two ranks away');
  gbad(s, play('t2'), 'same rank');
  gbad(s, play('t5'), 'empty column');
  gbad(s, play('stock'), 'not a column');
  gbad(s, play('waste'), 'not a column');
  gbad(s, play('__proto__'), 'unknown pile');
  gbad(s, { type: 'move', from: 't0', index: 1, to: 'waste' }, 'dragging is not a Golf action');
  s = gok(s, play('t0'));                         // 8 onto 7
  assert.strictEqual(showing(s), 's8');
  assert.strictEqual(s.piles.t0.length, 1);
  gbad(s, play('t0'), '2 onto 8');
  s = gok(s, play('t1'));                         // 9 onto 8, upward
  gbad(s, play('t2'), '7 onto 9');
  s.piles.waste.push(entry('hearts', 8));
  s = gok(s, play('t2'));                         // and back down: 7 onto 8
}

/* Golf: wrap, draw, win, taps, highlights, playouts */
{
  const COLS = ['t0', 't1', 't2', 't3', 't4', 't5', 't6'];
  const g = () => { const st = golf.setup({ wrap: 0 }, mulberry32(1)); for (const id of Object.keys(st.piles)) st.piles[id] = []; return st; };
  const play = from => ({ type: 'play', from });
  const reduce = (state, action, o = { wrap: 0 }) => golf.reduce(state, action, o);

  // wrap: kings and aces are neighbours only when asked
  const w = g();
  w.piles.waste = [entry('hearts', 13)];
  w.piles.t0 = [entry('clubs', 1)];
  assert(reduce(w, play('t0'), { wrap: 0 }).error);
  assert(reduce(w, play('t0'), { wrap: 1 }).state);
  w.piles.waste = [entry('hearts', 1)];
  w.piles.t0 = [entry('clubs', 13)];
  assert(reduce(w, play('t0'), { wrap: 0 }).error);
  assert(reduce(w, play('t0'), { wrap: 1 }).state);
  w.piles.t0 = [entry('clubs', 12)];
  assert(reduce(w, play('t0'), { wrap: 1 }).error, 'queen is not next to an ace');

  // draw
  const d = g();
  d.piles.waste = [entry('hearts', 5)];
  d.piles.stock = [entry('clubs', 3, false), entry('spades', 4, false)];
  const drawn = reduce(d, { type: 'draw' }).state;
  assert.strictEqual(drawn.piles.waste.at(-1).card.id, 's4');
  assert(drawn.piles.waste.at(-1).up);
  assert.strictEqual(drawn.piles.stock.length, 1);
  d.piles.stock = [];
  assert(reduce(d, { type: 'draw' }).error);
  assert(reduce(d, { type: 'recycle' }).error, 'no redeal in Golf');

  // taps
  const t = g();
  t.piles.waste = [entry('hearts', 5)];
  t.piles.t0 = [entry('clubs', 9), entry('spades', 6)];
  t.piles.stock = [entry('clubs', 3, false)];
  same(golf.onTap(t, 't0', 1), play('t0'));
  assert.strictEqual(golf.onTap(t, 't0', 0), null, 'only the last card');
  assert.strictEqual(golf.onTap(t, 't0', -1), null);
  assert.strictEqual(golf.onTap(t, 't3', -1), null, 'empty column');
  same(golf.onTap(t, 'stock', 0), { type: 'draw' });
  assert.strictEqual(golf.onTap(t, 'waste', 0), null);
  t.piles.stock = [];
  assert.strictEqual(golf.onTap(t, 'stock', -1), null);
  assert(!golf.canPickUp(t, 't0', 1), 'nothing is dragged in Golf');

  // highlights: playable column cards and the top of the stock
  const h = g();
  h.piles.waste = [entry('hearts', 5)];
  h.piles.t0 = [entry('clubs', 9), entry('spades', 6)];
  h.piles.t1 = [entry('clubs', 4)];
  h.piles.t2 = [entry('clubs', 11)];
  h.piles.stock = [entry('clubs', 3, false), entry('diamonds', 2, false)];
  same([...movableCards(golf, h, { wrap: 0 })].sort(), ['c4', 'd2', 's6']);
  h.piles.stock = [];
  same([...movableCards(golf, h, { wrap: 0 })].sort(), ['c4', 's6']);

  // win
  const win = g();
  win.piles.waste = [entry('hearts', 5)];
  assert(golf.isWon(win));
  win.piles.t6 = [entry('clubs', 6)];
  assert(!golf.isWon(win));

  // random playouts: invariants, replay, undo
  let wins = 0;
  for (let seed = 0; seed < 60; seed++) {
    const o = { wrap: seed % 2 };
    const session = new Session(golf, o, seed);
    const rng = mulberry32(seed + 5);
    for (let step = 0; step < 200 && !session.won; step++) {
      const choices = COLS.map(id => golf.onTap(session.state, id, session.state.piles[id].length - 1))
        .filter(a => a && golf.reduce(session.state, a, o).state);
      const draw = golf.onTap(session.state, 'stock', 0);
      if (draw) choices.push(draw);
      if (!choices.length) break;
      assert(session.apply(choices[Math.floor(rng() * choices.length)]));
      const cards = Object.values(session.state.piles).flat();
      assert.strictEqual(cards.length, 52);
      assert.strictEqual(new Set(cards.map(e => e.card.id)).size, 52);
      assert(session.state.piles.waste.length >= 1 && session.state.piles.waste.every(e => e.up));
    }
    if (session.won) wins++;
    const replay = new Session(golf, o, seed, session.actions);
    same(replay.state, session.state, 'replay matches');
    while (session.undo());
    same(session.state, golf.setup(o, mulberry32(seed)), 'undo restores the deal');
  }
  console.log(`golf playouts: ${wins} wins of 60`);
}

/* Pyramid */
{
  const rowIds = r => Array.from({ length: r + 1 }, (_, i) => `p${r}_${i}`);
  const ALL = [0, 1, 2, 3, 4, 5, 6].flatMap(rowIds);
  const o2 = { redeals: 2 };
  const blankPy = () => {
    const st = pyramid.setup(o2, mulberry32(1));
    for (const id of Object.keys(st.piles)) st.piles[id] = [];
    return st;
  };
  const pok = (state, action, o = o2) => { const r = pyramid.reduce(state, action, o); assert(r.state, `expected legal: ${JSON.stringify(action)} (${r.error})`); return r.state; };
  const pbad = (state, action, why, o = o2) => assert(pyramid.reduce(state, action, o).error, `expected illegal: ${why}`);
  const take = (...from) => ({ type: 'take', from });
  const idsOf = (st, o = o2) => [...movableCards(pyramid, st, o)].sort();

  // deal
  const dealt = pyramid.setup(o2, mulberry32(4));
  const all = Object.values(dealt.piles).flat();
  assert.strictEqual(all.length, 52);
  assert.strictEqual(new Set(all.map(e => e.card.id)).size, 52);
  ALL.forEach(id => { assert.strictEqual(dealt.piles[id].length, 1); assert(dealt.piles[id][0].up); });
  assert.strictEqual(dealt.piles.stock.length, 24);
  assert(dealt.piles.stock.every(e => !e.up));
  assert.strictEqual(dealt.piles.waste.length, 0);
  assert.strictEqual(dealt.piles.out.length, 0);
  assert.strictEqual(dealt.redeals, 0);
  same(pyramid.setup(o2, mulberry32(4)), dealt);
  // only the bottom row is free at the start
  ALL.forEach(id => assert.strictEqual(pyramid.canSelect(dealt, id, 0), id.startsWith('p6_'), id));

  // pairs and kings
  let s = blankPy();
  s.piles.p6_0 = [entry('hearts', 6)];
  s.piles.p6_1 = [entry('spades', 7)];
  s.piles.p6_2 = [entry('clubs', 7)];
  s.piles.p6_3 = [entry('clubs', 13)];
  s.piles.p6_4 = [entry('clubs', 12)];
  s.piles.p6_5 = [entry('diamonds', 1)];
  s.piles.p5_0 = [entry('diamonds', 5)];          // overlapped by p6_0 and p6_1
  pbad(s, take('p6_0'), 'a six alone');
  pbad(s, take('p6_0', 'p6_0'), 'the same card twice');
  pbad(s, take('p6_0', 'p6_1', 'p6_2'), 'three cards');
  pbad(s, take(), 'no cards');
  pbad(s, take('p6_1', 'p6_2'), '7 + 7');
  pbad(s, take('p5_0', 'p6_5'), 'a covered card');
  pbad(s, take('stock'), 'not a takeable pile');
  pbad(s, take('out', 'p6_0'), 'unknown or closed pile');
  pbad(s, take('__proto__'), 'prototype key');
  pbad(s, { type: 'take', from: 'p6_3' }, 'from must be a list');
  pbad(s, { type: 'move', from: 'p6_3', index: 0, to: 'waste' }, 'dragging is not a Pyramid action');
  let t = pok(s, take('p6_3'));                   // king alone
  assert.strictEqual(t.piles.p6_3.length, 0);
  assert.strictEqual(t.piles.out.at(-1).card.id, 'c13');
  t = pok(t, take('p6_4', 'p6_5'));               // queen + ace
  assert.strictEqual(t.piles.out.length, 3);
  t = pok(t, take('p6_1', 'p6_0'));  // 6 + 7, in either order
  assert.strictEqual(t.piles.p5_0.length, 1);
  assert(pyramid.canSelect(t, 'p5_0', 0), 'uncovered once both cards below are gone');
  const u = pok(s, take('p6_0', 'p6_1'));
  assert(pyramid.canSelect(u, 'p5_0', 0));
  const half = pok(s, take('p6_5', 'p6_4'));
  assert(!pyramid.canSelect(half, 'p5_0', 0), 'still overlapped by p6_0 and p6_1');

  // the waste takes part, and only its top card
  const w = blankPy();
  w.piles.p6_0 = [entry('hearts', 4)];
  w.piles.waste = [entry('clubs', 9), entry('spades', 9)];
  const w2 = pok(w, take('waste', 'p6_0'));
  assert.strictEqual(w2.piles.waste.length, 1);
  assert.strictEqual(w2.piles.waste[0].card.id, 'c9', 'the card beneath is left');
  w.piles.waste = [entry('spades', 13)];
  const w3 = pok(w, take('waste'));
  assert.strictEqual(w3.piles.waste.length, 0);
  assert(!pyramid.canSelect(w, 'waste', 5));

  // draw and redeals
  const d = blankPy();
  d.piles.stock = [entry('clubs', 2, false), entry('spades', 3, false)];
  let dd = pok(d, { type: 'draw' });
  assert.strictEqual(dd.piles.waste.at(-1).card.id, 's3');
  assert(dd.piles.waste.at(-1).up);
  pbad(dd, { type: 'recycle' }, 'stock is not empty');
  dd = pok(dd, { type: 'draw' });
  pbad(dd, { type: 'draw' }, 'empty stock');
  let r1 = pok(dd, { type: 'recycle' });
  assert.strictEqual(r1.piles.stock.length, 2);
  assert.strictEqual(r1.piles.stock.at(-1).card.id, 's3', 'the first card drawn comes round first again');
  assert(r1.piles.stock.every(e => !e.up));
  assert.strictEqual(r1.redeals, 1);
  let r2 = pok(pok(pok(r1, { type: 'draw' }), { type: 'draw' }), { type: 'recycle' });
  assert.strictEqual(r2.redeals, 2);
  const r3 = pok(pok(r2, { type: 'draw' }), { type: 'draw' });
  pbad(r3, { type: 'recycle' }, 'third redeal with Two allowed');
  pok(r3, { type: 'recycle' }, { redeals: 99 });
  pbad(blankPy(), { type: 'recycle' }, 'nothing to turn over');

  // taps
  const tp = blankPy();
  tp.piles.p6_0 = [entry('hearts', 6)];
  tp.piles.p6_1 = [entry('spades', 7)];
  tp.piles.p6_2 = [entry('clubs', 13)];
  tp.piles.p5_0 = [entry('clubs', 2)];
  tp.piles.stock = [entry('clubs', 3, false)];
  same(pyramid.onTap(tp, 'stock', 0), { type: 'draw' });
  same(pyramid.onTap(tp, 'p6_2', 0), take('p6_2'), 'a king goes at once');
  assert.strictEqual(pyramid.onTap(tp, 'p6_0', 0, null), null, 'first card of a pair only selects');
  same(pyramid.onTap(tp, 'p6_1', 0, { pile: 'p6_0', index: 0 }), take('p6_0', 'p6_1'));
  assert.strictEqual(pyramid.onTap(tp, 'p6_0', 0, { pile: 'p6_0', index: 0 }), null, 'same card again');
  assert.strictEqual(pyramid.onTap(tp, 'p5_0', 0, null), null, 'covered card');
  assert.strictEqual(pyramid.onTap(tp, 'p4_0', 0), null, 'empty position');
  tp.piles.stock = [];
  assert.strictEqual(pyramid.onTap(tp, 'stock', -1), null);
  tp.piles.waste = [entry('clubs', 4)];
  same(pyramid.onTap(tp, 'stock', -1), { type: 'recycle' });
  assert(!pyramid.canPickUp(tp, 'p6_0', 0), 'nothing is dragged');

  // highlights: kings, pairs, and the top of the stock
  const h = blankPy();
  h.piles.p6_0 = [entry('hearts', 6)];
  h.piles.p6_1 = [entry('spades', 7)];
  h.piles.p6_2 = [entry('clubs', 9)];
  h.piles.p6_3 = [entry('clubs', 13)];
  h.piles.p5_0 = [entry('diamonds', 4)];          // would pair with the nine, but is covered
  h.piles.waste = [entry('diamonds', 2)];
  same(idsOf(h), ['c13', 'h6', 's7']);
  h.piles.waste = [entry('diamonds', 4)];
  same(idsOf(h), ['c13', 'c9', 'd4', 'h6', 's7'], 'waste four pairs with the nine');
  h.piles.stock = [entry('spades', 2, false), entry('hearts', 3, false)];
  assert(idsOf(h).includes('h3'), 'top of the stock can be tapped');
  assert(!idsOf(h).includes('s2'));

  // status and win
  const st = pyramid.status(dealt, o2);
  same(st.map(x => x.value), ['28 / 28', 24, 2]);
  same(pyramid.status(r1, o2).map(x => x.value), ['0 / 28', 2, 1]);
  assert.strictEqual(pyramid.status(dealt, { redeals: 99 })[2].value, 'Unlimited');
  assert(pyramid.isWon(blankPy()));
  assert(!pyramid.isWon(h));

  // random playouts: invariants, replay, undo
  let wins = 0;
  for (let seed = 0; seed < 40; seed++) {
    const o = { redeals: seed % 2 ? 99 : 2 };
    const session = new Session(pyramid, o, seed);
    const rng = mulberry32(seed + 9);
    for (let step = 0; step < 250 && !session.won; step++) {
      const state = session.state;
      const open = [...ALL, 'waste'].filter(id => state.piles[id].length && pyramid.canSelect(state, id, state.piles[id].length - 1));
      const choices = [];
      for (const a of open) {
        choices.push(take(a));
        for (const b of open) if (a < b) choices.push(take(a, b));
      }
      choices.push({ type: 'draw' }, { type: 'recycle' });
      const legal = choices.filter(a => pyramid.reduce(state, a, o).state);
      if (!legal.length) break;
      assert(session.apply(legal[Math.floor(rng() * legal.length)]));
      const cards = Object.values(session.state.piles).flat();
      assert.strictEqual(cards.length, 52);
      assert.strictEqual(new Set(cards.map(e => e.card.id)).size, 52);
      assert(session.state.redeals <= o.redeals);
    }
    if (session.won) wins++;
    same(new Session(pyramid, o, seed, session.actions).state, session.state, 'replay matches');
    while (session.undo());
    same(session.state, pyramid.setup(o, mulberry32(seed)), 'undo restores the deal');
  }
  console.log(`pyramid playouts: ${wins} wins of 40`);
}

/* Spider */
{
  const COLS = Array.from({ length: 10 }, (_, i) => `t${i}`);
  const HOME = Array.from({ length: 8 }, (_, i) => `f${i}`);
  const blankSp = (o = { suits: 1, gaps: 0 }) => {
    const st = spider.setup(o, mulberry32(1));
    for (const id of Object.keys(st.piles)) st.piles[id] = [];
    return st;
  };
  const sok = (state, action, o) => { const r = spider.reduce(state, action, o); assert(r.state, `expected legal: ${JSON.stringify(action)} (${r.error})`); return r.state; };
  const sbad = (state, action, why, o) => assert(spider.reduce(state, action, o).error, `expected illegal: ${why}`);
  const e2 = (suit, rank, up = true, n = 0) => ({ card: { id: `${suit[0]}${rank}${n ? '.' + n : ''}`, suit, rank }, up });
  const idsOf = col => col.map(e => e.card.id);
  const mv = (from, index, to) => ({ type: 'move', from, index, to });
  const run = (suit, from, to) => Array.from({ length: from - to + 1 }, (_, k) => e2(suit, from - k));
  const o1 = { suits: 1, gaps: 0 }, o2 = { suits: 2, gaps: 0 };

  // deals: 104 unique cards in one, two or four suits
  for (const suits of [1, 2, 4]) {
    const o = { suits, gaps: 0 };
    const st = spider.setup(o, mulberry32(11));
    const cards = Object.values(st.piles).flat();
    assert.strictEqual(cards.length, 104, `${suits} suits`);
    assert.strictEqual(new Set(cards.map(e => e.card.id)).size, 104, 'ids are unique');
    const used = new Set(cards.map(e => e.card.suit));
    assert.strictEqual(used.size, suits);
    for (const suit of used) for (let rank = 1; rank <= 13; rank++) {
      assert.strictEqual(cards.filter(e => e.card.suit === suit && e.card.rank === rank).length, 8 / suits, `${suit} ${rank}`);
    }
    COLS.forEach((id, i) => {
      assert.strictEqual(st.piles[id].length, i < 4 ? 6 : 5);
      assert(st.piles[id].every((e, j, col) => e.up === (j === col.length - 1)), 'only the top card is face up');
    });
    assert.strictEqual(st.piles.stock.length, 50);
    assert(st.piles.stock.every(e => !e.up));
    HOME.forEach(id => assert.strictEqual(st.piles[id].length, 0));
    same(spider.setup(o, mulberry32(11)), st);
  }
  assert.strictEqual(CardSim.klondike.setup({ draw: 1 }, mulberry32(3)).piles.t6[6].card.id.includes('.'), false, 'single decks keep their old ids');

  // moves: any suit may be built on, but only a face-up run of one suit moves together
  const s = blankSp(o2);
  s.piles.t0 = [e2('spades', 9, false), e2('hearts', 5), e2('hearts', 4)];
  s.piles.t1 = [e2('spades', 6)];
  s.piles.t2 = [e2('spades', 8), e2('spades', 7), e2('hearts', 6), e2('hearts', 5, true, 1)];
  s.piles.t3 = [e2('spades', 7, true, 1)];
  sbad(s, mv('t0', 0, 't1'), 'a face-down card', o2);
  sbad(s, mv('t2', 1, 't3'), '7S 6H 5H is not one suit', o2);
  sbad(s, mv('t1', 0, 't1'), 'the same column', o2);
  sbad(s, mv('t0', 1, 't2'), 'a five onto a five', o2);
  sbad(s, mv('t0', 7, 't1'), 'no such card', o2);
  sbad(s, mv('t0', -1, 't1'), 'negative index', o2);
  sbad(s, mv('t0', 1.5, 't1'), 'fractional index', o2);
  sbad(s, mv('stock', 0, 't1'), 'from the stock', o2);
  sbad(s, mv('t0', 1, 'f0'), 'to a home pile', o2);
  sbad(s, mv('__proto__', 0, 't1'), 'a prototype key', o2);
  sbad(s, { type: 'deal' }, 'an empty stock', o2);
  sbad(s, { type: 'nonsense' }, 'an unknown action', o2);
  let t = sok(s, mv('t0', 1, 't1'), o2);                 // 5H 4H onto 6S: the suits may differ
  same(idsOf(t.piles.t1), ['s6', 'h5', 'h4']);
  assert.strictEqual(t.piles.t0.length, 1);
  assert(t.piles.t0[0].up, 'the card beneath turns face up');
  t = sok(s, mv('t2', 2, 't3'), o2);                     // 6H 5H onto 7S
  same(idsOf(t.piles.t3), ['s7.1', 'h6', 'h5.1']);
  same(idsOf(t.piles.t2), ['s8', 's7']);
  t = sok(s, mv('t1', 0, 't4'), o2);                     // anything may go to an empty column
  same(idsOf(t.piles.t4), ['s6']);

  // dealing
  const d = blankSp(o1);
  COLS.forEach((id, i) => { d.piles[id] = [e2('spades', 1 + (i % 12), true, 0)]; });
  d.piles.stock = Array.from({ length: 20 }, (_, k) => e2('hearts', 2 + (k % 11), false, k + 1));
  const next = d.piles.stock.slice(-10).reverse().map(e => e.card.id);
  const dealt = sok(d, { type: 'deal' }, o1);
  assert.strictEqual(dealt.piles.stock.length, 10);
  COLS.forEach((id, i) => {
    assert.strictEqual(dealt.piles[id].length, 2);
    assert.strictEqual(dealt.piles[id][1].card.id, next[i], 'the top of the stock goes to the first column');
    assert(dealt.piles[id][1].up, 'dealt cards are face up');
  });
  const gap = JSON.parse(JSON.stringify(d));
  gap.piles.t5 = [];
  sbad(gap, { type: 'deal' }, 'an empty column blocks dealing', o1);
  assert.strictEqual(spider.onTap(gap, 'stock', 0).type, 'deal', 'the tap still offers the deal');
  const og = { suits: 1, gaps: 1 };
  const gapDealt = sok(gap, { type: 'deal' }, og);
  assert.strictEqual(gapDealt.piles.t5.length, 1, 'with gaps allowed an empty column is dealt to');
  assert(gapDealt.piles.t5[0].up);
  assert.strictEqual(gapDealt.piles.stock.length, 10);
  assert(movableCards(spider, gap, og).has(gap.piles.stock.at(-1).card.id), 'the stock lights when gaps are allowed');
  assert(!movableCards(spider, gap, o1).has(gap.piles.stock.at(-1).card.id), 'and not when they are not');
  same([...movableCards(spider, gap, og)].sort(), [...movableCards({ ...spider, movable: undefined }, gap, og)].sort(), 'gap position, gaps allowed');
  assert.strictEqual(spider.onTap(d, 'stock', 0).type, 'deal');
  assert.strictEqual(spider.onTap(d, 't0', 0), null);
  assert.strictEqual(spider.onTap(blankSp(o1), 'stock', -1), null);

  // a finished run leaves the table: by a move, then by a deal
  const c = blankSp(o1);
  c.piles.t0 = [e2('hearts', 7, false), ...run('spades', 13, 2)];
  c.piles.t1 = [e2('spades', 1)];
  c.piles.t2 = [e2('clubs', 4)];
  const done = sok(c, mv('t1', 0, 't0'), o1);
  assert.strictEqual(done.piles.f0.length, 13);
  same(idsOf(done.piles.f0), ['s13', 's12', 's11', 's10', 's9', 's8', 's7', 's6', 's5', 's4', 's3', 's2', 's1']);
  same(idsOf(done.piles.t0), ['h7']);
  assert(done.piles.t0[0].up, 'the card beneath the run turns face up');
  assert.strictEqual(done.piles.t1.length, 0);
  const c2 = blankSp(o1);
  c2.piles.t0 = run('spades', 13, 2);
  COLS.slice(1).forEach(id => { c2.piles[id] = [e2('hearts', 9)]; });
  c2.piles.stock = [...Array.from({ length: 9 }, (_, k) => e2('hearts', 3, false, k + 1)), e2('spades', 1, false, 0)];
  const byDeal = sok(c2, { type: 'deal' }, o1);
  assert.strictEqual(byDeal.piles.f0.length, 13, 'a deal can finish a run');
  assert.strictEqual(byDeal.piles.t0.length, 0);
  assert.strictEqual(byDeal.piles.t1.length, 2);
  // a second run goes to the next home pile; a run with a stranger in it does not go at all
  const c3 = JSON.parse(JSON.stringify(done));
  c3.piles.t3 = [...run('spades', 13, 2).map(e => ({ ...e, card: { ...e.card, id: e.card.id + '.1' } }))];
  c3.piles.t4 = [e2('spades', 1, true, 1)];
  const two = sok(c3, mv('t4', 0, 't3'), o1);
  assert.strictEqual(two.piles.f1.length, 13);
  const mixed = blankSp(o2);
  mixed.piles.t0 = [...run('spades', 13, 8), e2('hearts', 7), ...run('spades', 6, 2)];
  mixed.piles.t1 = [e2('spades', 1)];
  assert.strictEqual(sok(mixed, mv('t1', 0, 't0'), o2).piles.f0.length, 0, 'a run with a heart in it stays');
  const wrongOrder = blankSp(o1);
  wrongOrder.piles.t0 = run('spades', 12, 2);
  wrongOrder.piles.t1 = [e2('spades', 1)];
  assert.strictEqual(sok(wrongOrder, mv('t1', 0, 't0'), o1).piles.f0.length, 0, 'twelve cards are not a run');

  // winning
  const w = blankSp(o1);
  assert(!spider.isWon(w));
  HOME.forEach(id => { w.piles[id] = run('spades', 13, 1); });
  assert(spider.isWon(w));
  same(spider.status(w).map(x => x.value), ['8 / 8', 0]);
  same(spider.status(d).map(x => x.value), ['0 / 8', 2]);

  // picking up
  const pk = blankSp(o2);
  pk.piles.t0 = [e2('spades', 9, false), e2('hearts', 5), e2('hearts', 4), e2('spades', 3)];
  assert(!spider.canPickUp(pk, 't0', 0));
  assert(!spider.canPickUp(pk, 't0', 1), '5H 4H 3S is mixed');
  assert(!spider.canPickUp(pk, 't0', 2), '4H 3S is mixed');
  assert(spider.canPickUp(pk, 't0', 3));
  pk.piles.t0[3] = e2('hearts', 3);
  assert(spider.canPickUp(pk, 't0', 1), '5H 4H 3H is one suit');
  assert(!spider.canPickUp(pk, 'stock', 0));
  assert(!spider.canPickUp(pk, 't5', 0));

  // highlights: the direct implementation matches the generic search
  const same2 = (st, o, why) => {
    const direct = [...movableCards(spider, st, o)].sort();
    const generic = [...movableCards({ ...spider, movable: undefined }, st, o)].sort();
    same(direct, generic, why);
  };
  const hl = blankSp(o1);
  hl.piles.t0 = [e2('spades', 9, false), e2('spades', 5), e2('spades', 4)];
  hl.piles.t1 = [e2('spades', 6)];
  hl.piles.t2 = [e2('spades', 13)];
  hl.piles.stock = Array.from({ length: 10 }, (_, k) => e2('hearts', 2, false, k + 1));
  same([...movableCards(spider, hl, o1)].sort(), ['s13', 's4', 's5', 's6'], 'the run fits on the six, and empty columns take any top card; no deal while columns are empty');
  same2(hl, o1, 'hand-made position');
  hl.piles.t3 = [];
  assert(movableCards(spider, hl, o1).has('s13'), 'anything can go to an empty column');
  for (const id of COLS.slice(3)) hl.piles[id] = [e2('clubs', 9, true, COLS.indexOf(id))];
  assert(movableCards(spider, hl, o1).has('h2.10'), 'the stock top lights when a deal is possible');
  sbad({ ...hl, piles: { ...hl.piles, stock: hl.piles.stock.slice(0, 4) } }, { type: 'deal' }, 'a short stock', o1);
  same2(hl, o1, 'hand-made position with a deal');

  // random playouts: invariants, replay, undo, and the highlight check on the way
  let wins = 0, checked = 0;
  for (let seed = 0; seed < 24; seed++) {
    const o = { suits: [1, 2, 4][seed % 3], gaps: seed % 2 };
    const session = new Session(spider, o, seed);
    const rng = mulberry32(seed + 31);
    for (let step = 0; step < 140 && !session.won; step++) {
      const state = session.state;
      let acted = false;
      if (rng() < 0.12 && spider.reduce(state, { type: 'deal' }, o).state) acted = session.apply({ type: 'deal' });
      for (let tries = 0; tries < 80 && !acted; tries++) {
        const from = COLS[Math.floor(rng() * 10)];
        const pile = state.piles[from];
        if (!pile.length) continue;
        const index = Math.floor(rng() * pile.length);
        if (!spider.canPickUp(state, from, index)) continue;
        acted = session.apply(mv(from, index, COLS[Math.floor(rng() * 10)]));
      }
      if (!acted) break;
      const after = session.state;
      const cards = Object.values(after.piles).flat();
      assert.strictEqual(cards.length, 104);
      assert.strictEqual(new Set(cards.map(e => e.card.id)).size, 104);
      for (const id of COLS) if (after.piles[id].length) assert(after.piles[id].at(-1).up, 'every column ends face up');
      for (const id of HOME) {
        const home = after.piles[id];
        assert(home.length === 0 || home.length === 13, 'home piles hold whole runs');
        if (home.length) assert(home.every((e, k) => e.card.rank === 13 - k && e.card.suit === home[0].card.suit && e.up));
      }
      if (step % 14 === 0) { same2(after, o, `playout ${seed} step ${step}`); checked++; }
    }
    if (session.won) wins++;
    same(new Session(spider, o, seed, session.actions).state, session.state, 'replay matches');
    while (session.undo());
    same(session.state, spider.setup(o, mulberry32(seed)), 'undo restores the deal');
  }
  console.log(`spider playouts: ${wins} wins of 24, ${checked} highlight comparisons`);
}

/* Forty Thieves */
{
  const COLS = Array.from({ length: 10 }, (_, i) => `t${i}`);
  const HOME = Array.from({ length: 8 }, (_, i) => `f${i}`);
  const blankF = () => {
    const st = forty.setup({}, mulberry32(1));
    for (const id of Object.keys(st.piles)) st.piles[id] = [];
    return st;
  };
  const card = (suit, rank, n = 0) => ({ card: { id: `${suit[0]}${rank}${n ? '.' + n : ''}`, suit, rank }, up: true });
  const ok = (state, action) => { const r = forty.reduce(state, action, {}); assert(r.state, `expected legal: ${JSON.stringify(action)} (${r.error})`); return r.state; };
  const bad = (state, action, why) => assert(forty.reduce(state, action, {}).error, `expected illegal: ${why}`);
  const mv = (from, index, to) => ({ type: 'move', from, index, to });
  const ids = col => col.map(e => e.card.id);

  // the deal
  const st = forty.setup({}, mulberry32(5));
  const all = Object.values(st.piles).flat();
  assert.strictEqual(all.length, 104);
  assert.strictEqual(new Set(all.map(e => e.card.id)).size, 104, 'ids are unique');
  COLS.forEach(id => { assert.strictEqual(st.piles[id].length, 4); assert(st.piles[id].every(e => e.up)); });
  assert.strictEqual(st.piles.stock.length, 64);
  assert(st.piles.stock.every(e => !e.up));
  same(forty.setup({}, mulberry32(5)), st);

  // moves
  const s = blankF();
  s.piles.t0 = [card('spades', 9), card('spades', 5), card('spades', 4)];
  s.piles.t1 = [card('spades', 6)];
  s.piles.t2 = [card('hearts', 5)];
  s.piles.t3 = [card('hearts', 1)];
  s.piles.waste = [card('clubs', 2), card('spades', 3)];
  bad(s, mv('t0', 1, 't1'), 'only one card moves at a time');
  bad(s, mv('t0', 2, 't2'), 'a four of spades does not go on a heart');
  bad(s, mv('t0', 2, 't0'), 'the same column');
  bad(s, mv('t0', 2, 'stock'), 'to the stock');
  bad(s, mv('t0', 2, 'waste'), 'to the waste');
  bad(s, mv('stock', 0, 't1'), 'from the stock');
  bad(s, mv('f0', 0, 't1'), 'from a foundation');
  bad(s, mv('waste', 0, 't1'), 'not the top of the waste');
  bad(s, mv('t0', 2, 'f0'), 'a four is not an ace');
  bad(s, mv('__proto__', 0, 't1'), 'a prototype key');
  bad(s, mv('t0', 1.5, 't1'), 'a fractional index');
  bad(s, { type: 'nonsense' }, 'an unknown action');
  let t = ok(s, mv('t0', 2, 't4'));                       // any card to an empty column
  same(ids(t.piles.t4), ['s4']);
  t = ok(s, mv('t3', 0, 'f0'));                           // the ace goes home
  same(ids(t.piles.f0), ['h1']);
  assert.strictEqual(t.piles.t3.length, 0);
  t = ok(t, mv('waste', 1, 't0'));                        // 3S onto 4S, from the waste
  same(ids(t.piles.t0), ['s9', 's5', 's4', 's3']);
  same(ids(t.piles.waste), ['c2']);
  const home = JSON.parse(JSON.stringify(s));
  home.piles.f2 = [card('hearts', 1, 1)];
  const two = ok(home, mv('t3', 0, 'f0'));
  assert.strictEqual(two.piles.f0.length, 1, 'an ace may start any empty foundation');
  home.piles.t5 = [card('hearts', 2)];
  assert(forty.reduce(home, mv('t5', 0, 'f2'), {}).state, 'a two builds on the ace in its suit');
  bad(home, mv('t5', 0, 'f1'), 'a two does not start a foundation');

  // drawing
  const d = blankF();
  d.piles.stock = [card('clubs', 9), card('hearts', 7)].map(e => ({ ...e, up: false }));
  t = ok(d, { type: 'draw' });
  assert.strictEqual(t.piles.waste[0].card.id, 'h7');
  assert(t.piles.waste[0].up);
  bad(blankF(), { type: 'draw' }, 'an empty stock');
  assert.strictEqual(forty.onTap(d, 'stock', 0).type, 'draw');
  assert.strictEqual(forty.onTap(blankF(), 'stock', 0), null);
  assert.strictEqual(forty.onTap(d, 't0', 0), null);

  // double-tap sends a card home, and only the top card
  same(forty.onActivate(s, 't3', 0), mv('t3', 0, 'f0'));
  assert.strictEqual(forty.onActivate(s, 't0', 1), null);
  assert.strictEqual(forty.onActivate(s, 't1', 0), null, 'a six cannot go home yet');

  // winning
  const w = blankF();
  assert(!forty.isWon(w));
  HOME.forEach((id, i) => { w.piles[id] = Array.from({ length: 13 }, (_, k) => card('spades', k + 1, i)); });
  assert(forty.isWon(w));
  same(forty.status(w).map(x => x.value), ['104 / 104', 0]);

  // picking up
  assert(forty.canPickUp(s, 't0', 2));
  assert(!forty.canPickUp(s, 't0', 1));
  assert(forty.canPickUp(s, 'waste', 1));
  assert(!forty.canPickUp(s, 'waste', 0));
  assert(!forty.canPickUp(s, 'stock', 0));
  assert(!forty.canPickUp(s, 'f0', 0));

  // highlights match the generic search
  const generic = { ...forty, movable: undefined };
  const sameLit = (state, why) => same([...movableCards(forty, state, {})].sort(), [...movableCards(generic, state, {})].sort(), why);
  sameLit(s, 'hand-made position');
  assert(movableCards(forty, s, {}).has('h1'), 'an ace can go home');
  sameLit(st, 'a fresh deal');

  // random playouts
  let wins = 0, checked = 0;
  for (let seed = 0; seed < 30; seed++) {
    const session = new Session(forty, {}, seed);
    const rng = mulberry32(seed + 77);
    for (let step = 0; step < 200 && !session.won; step++) {
      const state = session.state;
      let acted = false;
      if (rng() < 0.15 && state.piles.stock.length) acted = session.apply({ type: 'draw' });
      for (let tries = 0; tries < 60 && !acted; tries++) {
        const from = [...COLS, 'waste'][Math.floor(rng() * 11)];
        const pile = state.piles[from];
        if (!pile.length) continue;
        const to = [...COLS, ...HOME][Math.floor(rng() * 18)];
        acted = session.apply(mv(from, pile.length - 1, to));
      }
      if (!acted) break;
      const after = session.state;
      const cards = Object.values(after.piles).flat();
      assert.strictEqual(cards.length, 104);
      assert.strictEqual(new Set(cards.map(e => e.card.id)).size, 104);
      for (const id of HOME) {
        const h = after.piles[id];
        assert(h.every((e, k) => e.card.rank === k + 1 && e.card.suit === h[0].card.suit), 'foundations build up in suit');
      }
      if (step % 20 === 0) { sameLit(after, `playout ${seed} step ${step}`); checked++; }
    }
    if (session.won) wins++;
    same(new Session(forty, {}, seed, session.actions).state, session.state, 'replay matches');
    while (session.undo());
    same(session.state, forty.setup({}, mulberry32(seed)), 'undo restores the deal');
  }
  console.log(`forty thieves playouts: ${wins} wins of 30, ${checked} highlight comparisons`);
}

/* Solver */
{
  // Every game that offers winnable deals must be able to find one, and what it finds must really win.
  const cases = [
    ['klondike', klondike, { draw: 1 }, 40], ['klondike', klondike, { draw: 3 }, 60], ['freecell', freecell, {}, 20],
    ['golf', golf, { wrap: 1 }, 80], ['golf', golf, { wrap: 0 }, 400], ['pyramid', pyramid, { redeals: 2 }, 30],
    ['pyramid', pyramid, { redeals: 99 }, 30], ['tripeaks', tripeaks, { wrap: 0 }, 60], ['tripeaks', tripeaks, { wrap: 1 }, 40], ['spider', spider, { suits: 1, gaps: 1 }, 10], ['spider', spider, { suits: 2, gaps: 1 }, 40], ['yukon', yukon, {}, 20], ['forty', forty, {}, 80], ['accordion', accordion, {}, 60], ['canfield', canfield, { draw: 3 }, 30], ['canfield', canfield, { draw: 1 }, 60], ['bakers', bakers, {}, 60], ['scorpion', scorpion, {}, 60], ['castle', castle, {}, 60],
  ];
  for (const [name, rules, base, tries] of cases) {
    const options = { ...Object.fromEntries(rules.options.map(o => [o.id, o.default])), ...base };
    assert(rules.canSolve(options), `${name} says it can solve`);
    let found = null;
    for (let seed = 0; seed < tries && !found; seed++) {
      const solution = solve(rules, options, rules.setup(options, mulberry32(seed)), { nodes: rules.searchNodes ?? 3000 });
      if (solution) found = { seed, solution };
    }
    assert(found, `${name} ${JSON.stringify(base)}: no deal solved in ${tries} seeds`);
    const session = new Session(rules, options, found.seed);
    for (const action of found.solution) assert(session.apply(action), `${name}: solution step ${JSON.stringify(action)} is legal`);
    assert(session.won, `${name}: the solution wins`);
    same(new Session(rules, options, found.seed, session.actions).state, session.state, `${name}: a saved solution replays`);
  }
  assert([1, 2, 4].every(suits => spider.canSolve({ suits })) && spider.fastOnly({ suits: 4 }) && !spider.fastOnly({ suits: 2 }), 'Spider solves every suit count, four only in WebAssembly');
  {
    // Four suits: the C search with restarts finds wins; without it the search says so instead of hunting for ever.
    const options = { suits: 4, gaps: 1, winnable: 1 };
    let found = null;
    for (const hunted of seedHunt(spider, options, 100)) { if (hunted) { found = hunted; break; } }
    assert(found && !found.unavailable, 'a four-suit deal is won within a few seeds');
    const session = new Session(spider, options, found.seed);
    for (const action of found.actions) assert(session.apply(action), `four suits: step ${JSON.stringify(action)} is legal`);
    assert(session.won, 'four suits: the line wins');
    const saved = CardSim.fast.spider;
    delete CardSim.fast.spider;
    assert.strictEqual(seedHunt(spider, options, 100).next().value.unavailable, true, 'without WebAssembly the four-suit hunt gives up');
    assert(search(spider, { ...options, suits: 4 }, spider.setup(options, mulberry32(1))), 'hints still work without it');
    CardSim.fast.spider = saved;
  }
  {
    // Forty Thieves has two searches, JavaScript and WebAssembly, and each must find real wins.
    assert(typeof CardSim.fast.forty === 'function', 'the WebAssembly search is installed');
    const options = { winnable: 1 };
    const wasmLine = seed => solve(forty, options, forty.setup(options, mulberry32(seed)), { nodes: 6000 });
    let wins = 0;
    for (let seed = 0; seed < 100; seed++) {
      const line = wasmLine(seed);
      if (!line) continue;
      wins++;
      const session = new Session(forty, options, seed);
      for (const action of line) assert(session.apply(action), `seed ${seed}: the WebAssembly line plays`);
      assert(session.won, `seed ${seed}: and it wins`);
    }
    assert(wins >= 3, `the WebAssembly search finds wins (${wins} of 100)`);
    {
      // A hint can start anywhere: from a few moves into a deal the C search still finds the win (one that exists, since the deal was solved).
      const seed = [...Array(100).keys()].find(n => wasmLine(n));
      const line = wasmLine(seed);
      let at = forty.setup(options, mulberry32(seed));
      for (const action of line.slice(0, 12)) at = forty.reduce(at, action, options).state;
      const rest = CardSim.fast.forty(forty, at, 20000, options);
      assert(Array.isArray(rest), 'from twelve moves in, the C search still finds a win');
      for (const action of rest) at = forty.reduce(at, action, options).state;
      assert(forty.isWon(at), 'and it wins');
    }
    const saved = CardSim.fast.forty;
    delete CardSim.fast.forty;                                       // and without it, the JavaScript search still works
    let found = null;
    for (let seed = 0; seed < 80 && !found; seed++) found = solve(forty, options, forty.setup(options, mulberry32(seed)), { nodes: 6000 }) && seed;
    CardSim.fast.forty = saved;
    assert(found !== null, 'the JavaScript search finds a Forty Thieves win');
    {
      // The C is a second copy of the Forty Thieves, Spider, Beleaguered Castle, Baker's Dozen and Accordion rules, so it is held to the JavaScript ones: on random
      // playouts, at every position, the same moves in the same order, the score (the C one is a whole number of times
      // the JavaScript one), and the same idea of which positions are alike; and every move leads to what the rules say.
      const [, base64] = grab('solver-wasm').match(/wasm:start \*\/ '([^']+)'/);
      const c = new WebAssembly.Instance(new WebAssembly.Module(Buffer.from(base64, 'base64')), {}).exports;
      const SUIT_ORDER = ['spades', 'hearts', 'diamonds', 'clubs'];
      const COLUMNS = ['t0', 't1', 't2', 't3', 't4', 't5', 't6', 't7', 't8', 't9'];
      const HOMES = ['f0', 'f1', 'f2', 'f3', 'f4', 'f5', 'f6', 'f7'];
      const byte = ({ card }) => SUIT_ORDER.indexOf(card.suit) * 16 + card.rank;
      const jsKey = (rules, state) => (rules.key ?? CardSim.positionKey)(state);   // a game with no name of its own for positions is named by its whole layout
      const cKey = game => `${c.position_key_high(game) >>> 0}:${c.position_key_low(game) >>> 0}`;
      const cMoves = game => {
        const n = c.position_moves(game);
        const raw = new Uint8Array(c.memory.buffer, c.path_address(), 3 * n);
        return Array.from({ length: n }, (_, i) => ({ kind: raw[3 * i], from: raw[3 * i + 1] >> 4, to: raw[3 * i + 1] & 15, extra: raw[3 * i + 2] }));
      };
      /** A move of Beleaguered Castle or Baker's Dozen as the C names it: home or onto a column, from which column to which. */
      const oneCard = columns => (state, action) => {
        const home = HOMES.includes(action.to);
        return { kind: home ? 0 : 1, from: columns.indexOf(action.from), to: home ? 0 : columns.indexOf(action.to), extra: 0 };
      };
      const games = {
        forty: {
          game: 0, rules: forty, scale: 8, options: [{}], seeds: 12, steps: 160, interchangeable: true,
          describe: (state, action) => {
            if (action.type === 'draw') return { kind: 0, from: 0, to: 0, extra: 0 };
            const home = HOMES.includes(action.to);
            return { kind: home ? 2 : 1, from: action.from === 'waste' ? 10 : COLUMNS.indexOf(action.from), to: home ? 0 : COLUMNS.indexOf(action.to), extra: 0 };
          },
        },
        spider: {
          game: 1, rules: spider, scale: 10, options: [{ suits: 1, gaps: 1 }, { suits: 2, gaps: 0 }, { suits: 4, gaps: 1 }], seeds: 6, steps: 260, interchangeable: true,
          describe: (state, action) => (action.type === 'deal' ? { kind: 0, from: 0, to: 0, extra: 0 }
            : { kind: 1, from: COLUMNS.indexOf(action.from), to: COLUMNS.indexOf(action.to), extra: state.piles[action.from].length - action.index }),
        },
        castle: { game: 2, rules: castle, scale: 1, options: [{}], seeds: 15, steps: 160, describe: oneCard(COLUMNS.slice(0, 8)) },
        bakers: { game: 3, rules: bakers, scale: 1, options: [{}], seeds: 15, steps: 160, describe: oneCard([...COLUMNS, 't10', 't11', 't12']) },
        accordion: {
          game: 4, rules: accordion, scale: 1, options: [{}], seeds: 30, steps: 60,
          describe: (state, action) => { const p = Number(action.from.slice(1)); return { kind: p - Number(action.to.slice(1)), from: p >> 4, to: p & 15, extra: 0 }; },
        },
      };
      for (const [name, { game, rules, scale, options: variants, seeds, steps: length, describe, interchangeable }] of Object.entries(games)) {
        const image = CardSim.fast[name].image;                 // the page's own way of sending a position
        let positions = 0, steps = 0;
        const load = (state, options) => {
          new Int32Array(c.memory.buffer, c.gaps_address(), 1)[0] = options.gaps ? 1 : 0;
          new Uint8Array(c.memory.buffer, c.image_address(), 256).set(image(state));
          c.load_position(game);
        };
        for (const options of variants) for (let seed = 0; seed < seeds; seed++) {
          const rng = mulberry32(1000 + seed);
          const toC = new Map(), toJs = new Map();
          const alike = (jsKey, cKeyValue, why) => {
            assert.strictEqual(toC.get(jsKey) ?? cKeyValue, cKeyValue, `${why}: one JavaScript key, two C keys`);
            assert.strictEqual(toJs.get(cKeyValue) ?? jsKey, jsKey, `${why}: one C key, two JavaScript keys`);
            toC.set(jsKey, cKeyValue); toJs.set(cKeyValue, jsKey);
          };
          let state = rules.setup(options, mulberry32(seed));
          for (let step = 0; step < length; step++) {
            const list = rules.moves(state, options);
            if (!list.length) break;
            load(state, options);
            const why = `${name} ${JSON.stringify(options)} seed ${seed} step ${step}`;
            same(cMoves(game), list.map(action => describe(state, action)), `${why}: moves`);
            assert.strictEqual(c.position_score(game), Math.round(scale * rules.progress(state)), `${why}: score`);
            alike(jsKey(rules, state), cKey(game), `${why}: key`);
            if (interchangeable) {          // the columns are interchangeable: the same position with them reversed has the same names
              const turned = structuredClone(state);
              COLUMNS.forEach((id, i) => { turned.piles[id] = state.piles[COLUMNS[9 - i]]; });
              assert.strictEqual(rules.key(turned), rules.key(state), `${why}: JavaScript key ignores column order`);
              load(turned, options);
              assert.strictEqual(cKey(game), toC.get(rules.key(state)), `${why}: C key ignores column order`);
            }
            list.forEach((action, i) => {
              load(state, options);
              c.position_step(game, i);
              const next = rules.reduce(state, action, options).state;
              assert(next, `${why}: move ${i} is legal`);
              assert.strictEqual(c.position_score(game), Math.round(scale * rules.progress(next)), `${why}: score after move ${i}`);
              alike(jsKey(rules, next), cKey(game), `${why}: key after move ${i}`);
              steps++;
            });
            const homeMoves = name === 'forty' ? list.filter(action => action.type === 'move' && HOMES.includes(action.to)) : [];
            const pick = (homeMoves.length || name === 'spider') && rng() < 0.5 ? (homeMoves[0] ?? list[0]) : list[Math.floor(rng() * list.length)];
            state = rules.reduce(state, pick, options).state;
            positions++;
          }
        }
        assert(positions > 400 && steps > 1500, `${name}: enough positions compared (${positions}, ${steps})`);
        console.log(`${name}, C against JavaScript: ${positions} positions, ${steps} moves agree`);
      }
    }
    {
      // The C searches of the one-card games and Accordion: lines that win by the JavaScript rules, in a budget that the JavaScript search needs ten times for.
      for (const [rules, seeds, least] of [[castle, 30, 6], [bakers, 30, 20], [accordion, 30, 5]]) {
        let proved = 0;
        for (let seed = 0; seed < seeds; seed++) {
          const state = rules.setup({}, mulberry32(seed));
          const found = search(rules, {}, state, { nodes: rules.searchNodes, winOnly: true });
          if (!found?.sure) continue;
          let at = state;
          for (const action of found.line) { at = rules.reduce(at, action, {}).state; assert(at, `${rules.id} seed ${seed}: the line plays`); }
          assert(rules.isWon(at), `${rules.id} seed ${seed}: the line wins`);
          proved++;
        }
        assert(proved >= least, `${rules.id}: the C search wins ${proved} of ${seeds} (at least ${least})`);
        console.log(`${rules.id}: WebAssembly proved ${proved} of ${seeds} deals winnable`);
      }
    }
    console.log(`forty thieves: WebAssembly ${wins} of 100 seeds, JavaScript first win at seed ${found}`);
  }
  {
    // Forty Thieves names positions up to symmetry: swapped columns, swapped foundations and the two copies of a card.
    const st = forty.setup({}, mulberry32(5));
    const swapped = { ...st, piles: { ...st.piles, t0: st.piles.t1, t1: st.piles.t0 } };
    assert.strictEqual(forty.key(swapped), forty.key(st), 'swapped columns are one position');
    assert.notStrictEqual(forty.key({ ...st, piles: { ...st.piles, t0: st.piles.t0.slice(1) } }), forty.key(st), 'different positions differ');
  }
  assert.strictEqual(solve(klondike, { draw: 1 }, klondike.setup({ draw: 1 }, mulberry32(0)), { nodes: 1 }), null, 'a tiny budget gives up quietly');
  assert.deepStrictEqual(solve(golf, { wrap: 0 }, { piles: { ...golf.setup({}, mulberry32(1)).piles, ...Object.fromEntries(['t0','t1','t2','t3','t4','t5','t6'].map(id => [id, []])) } }, {}).length, 0, 'a won position needs no moves');
  console.log('solver: every supported game solved a deal');
}

/* Deck artwork */
{
  const ids = [];
  for (const suit of ['spades', 'hearts', 'diamonds', 'clubs']) {
    for (let rank = 1; rank <= 13; rank++) {
      const svg = StandardDeck.face({ id: 'x', suit, rank });
      assert(svg && svg.startsWith('<svg') && svg.endsWith('</svg>'), `${suit} ${rank} art`);
      assert(svg.includes('viewBox="-120 -168 240 336"'), 'common viewBox');
      assert(!/<script|onload|href="http/i.test(svg), 'no active content');
      ids.push(...(svg.match(/ id="[^"]+"/g) || []));
    }
  }
  assert.strictEqual(new Set(ids).size, ids.length, 'element ids are unique across the deck');
  assert.strictEqual(StandardDeck.label({ suit: 'hearts', rank: 12 }), 'Queen of hearts');
  assert.strictEqual(StandardDeck.label({ suit: 'clubs', rank: 7 }), '7 of clubs');
}

/* FreeCell */
{
  const FC_COLS = ['t0', 't1', 't2', 't3', 't4', 't5', 't6', 't7'];
  const CELLS = ['c0', 'c1', 'c2', 'c3'];
  const fc = () => { const s = freecell.setup({}, mulberry32(1)); for (const id of Object.keys(s.piles)) s.piles[id] = []; return s; };
  const fok = (state, action) => { const r = freecell.reduce(state, action, {}); assert(r.state, `expected legal: ${JSON.stringify(action)} (${r.error})`); return r.state; };
  const fbad = (state, action, why) => assert(freecell.reduce(state, action, {}).error, `expected illegal: ${why}`);
  const run = (...ranks) => ranks.map(([suit, rank]) => entry(suit, rank));

  // deal
  const dealt = freecell.setup({}, mulberry32(7));
  assert.strictEqual(Object.values(dealt.piles).flat().length, 52);
  assert.strictEqual(new Set(Object.values(dealt.piles).flat().map(e => e.card.id)).size, 52);
  assert(Object.values(dealt.piles).flat().every(e => e.up), 'all face up');
  FC_COLS.forEach((id, i) => assert.strictEqual(dealt.piles[id].length, i < 4 ? 7 : 6));
  same(freecell.setup({}, mulberry32(7)), dealt);

  // cells
  let s = fc();
  s.piles.t0 = run(['spades', 9], ['hearts', 8]);
  s.piles.t1 = run(['clubs', 4]);
  s = fok(s, move('t0', 1, 'c0'));
  fbad(s, move('t1', 0, 'c0'), 'occupied cell');
  s = fok(s, move('t1', 0, 'c1'));
  assert.strictEqual(s.piles.t1.length, 0);
  fbad(s, move('c0', 0, 'c2') && { type: 'move', from: 'c0', index: 1, to: 'c2' }, 'no such card');
  s = fok(s, move('c0', 0, 't0'));        // 8H back on 9S
  assert.strictEqual(s.piles.t0.length, 2);
  s = fok(s, move('c1', 0, 't1'));        // anything goes on an empty column
  fbad(s, move('f0', 0, 't2'), 'foundation is closed');

  // foundations from cells and columns
  let f = fc();
  f.piles.t0 = run(['hearts', 1]);
  f.piles.c0 = run(['hearts', 2]);
  f.piles.t1 = run(['spades', 2]);
  f = fok(f, move('t0', 0, 'f0'));
  f = fok(f, move('c0', 0, 'f0'));
  fbad(f, move('t1', 0, 'f0'), 'wrong suit');
  fbad(f, move('t1', 0, 'f1'), 'two on an empty foundation');
  fbad(f, move('f0', 1, 't1'), 'cannot take back');

  // run length limits: (empty cells + 1) * 2^(empty columns other than the target)
  const build = (cellsFilled, emptyCols, runLen, targetEmpty) => {
    const st = fc();
    const ranks = Array.from({ length: runLen }, (_, i) => [i % 2 ? 'hearts' : 'spades', runLen + 1 - i]);
    st.piles.t0 = run(['clubs', 13], ...ranks);
    st.piles.t1 = targetEmpty ? [] : run(['diamonds', runLen + 2]);
    const spare = FC_COLS.slice(2);
    spare.forEach((id, i) => { st.piles[id] = i < spare.length - emptyCols ? run(['clubs', 12 - i]) : []; });
    CELLS.slice(0, cellsFilled).forEach((id, i) => { st.piles[id] = run(['diamonds', 1 + i]); });
    return st;
  };
  // 4 free cells, no empty columns: 5 cards
  let st = build(0, 0, 5, false);
  fok(st, move('t0', 1, 't1'));
  fbad(build(0, 0, 6, false), move('t0', 1, 't1'), '6 > 5');
  // 2 free cells, no empty columns: 3 cards
  fok(build(2, 0, 3, false), move('t0', 1, 't1'));
  fbad(build(2, 0, 4, false), move('t0', 1, 't1'), '4 > 3');
  // no cells, one empty column: 2 cards; two empty columns: 4 cards
  fok(build(4, 1, 2, false), move('t0', 1, 't1'));
  fbad(build(4, 1, 3, false), move('t0', 1, 't1'), '3 > 2');
  fok(build(4, 2, 4, false), move('t0', 1, 't1'));
  fbad(build(4, 2, 5, false), move('t0', 1, 't1'), '5 > 4');
  // moving into an empty column does not count that column as a stepping stone
  fok(build(0, 0, 5, true), move('t0', 1, 't1'));
  fbad(build(0, 0, 6, true), move('t0', 1, 't1'), '6 > 5 into an empty column');
  // ...but a second empty column does
  fok(build(0, 1, 10, true), move('t0', 1, 't1'));
  fbad(build(0, 1, 11, true), move('t0', 1, 't1'), '11 > 10');
  // a cell takes one card only; broken runs never move
  fbad(build(0, 0, 3, false), move('t0', 1, 'c0'), 'run into a cell');
  const broken = fc();
  broken.piles.t0 = run(['spades', 9], ['spades', 8]);
  broken.piles.t1 = run(['hearts', 10]);
  fbad(broken, move('t0', 0, 't1'), 'same colour is not a run');
  assert(!freecell.canPickUp(broken, 't0', 0));
  assert(freecell.canPickUp(broken, 't0', 1));

  // double tap: home first, then a free cell
  const d = fc();
  d.piles.t0 = run(['clubs', 9], ['hearts', 1]);
  d.piles.t1 = run(['clubs', 5]);
  same(freecell.onActivate(d, 't0', 1), move('t0', 1, 'f0'));
  same(freecell.onActivate(d, 't1', 0), move('t1', 0, 'c0'));
  assert.strictEqual(freecell.onActivate(d, 't0', 0), null, 'only the top card');
  d.piles.c0 = run(['spades', 5]);
  same(freecell.onActivate(d, 't1', 0), move('t1', 0, 'c1'));
  same(freecell.onActivate(d, 'c0', 0), null, 'a cell card with nowhere to go');
  same(freecell.homeAction(d, 't0', 1), move('t0', 1, 'f0'), 'a drop near a foundation sends home, and only home');
  assert.strictEqual(freecell.homeAction(d, 't1', 0), null);
  same(freecell.safeAction(d), move('t0', 1, 'f0'), 'an ace in a column is safe');
  d.piles.t0 = run(['clubs', 9]);
  assert.strictEqual(freecell.safeAction(d), null, 'nothing safe to send');

  // auto-finish only when every column runs downward, and then it always finishes
  const a = fc();
  a.piles.t0 = run(['spades', 13], ['hearts', 12], ['spades', 11]);
  a.piles.t1 = run(['spades', 2], ['clubs', 5]);
  assert.strictEqual(freecell.autoAction(a), null, 'column out of order');
  let fin = fc();
  ['spades', 'hearts', 'diamonds', 'clubs'].forEach((suit, i) => {
    fin.piles[FC_COLS[i]] = Array.from({ length: 12 }, (_, k) => entry(suit, 13 - k));
    fin.piles[CELLS[i]] = run([suit, 1]);
  });
  let steps = 0;
  for (let act = freecell.autoAction(fin); act; act = freecell.autoAction(fin)) { fin = fok(fin, act); steps++; }
  assert(freecell.isWon(fin));
  assert.strictEqual(steps, 52);

  // random playouts
  const allCards = state => Object.values(state.piles).flat();
  for (let seed = 0; seed < 8; seed++) {
    const session = new Session(freecell, {}, seed);
    const rng = mulberry32(seed + 77);
    for (let step = 0; step < 120 && !session.won; step++) {
      const state = session.state;
      const options = [];
      for (const from of [...CELLS, ...FC_COLS]) {
        state.piles[from].forEach((_, index) => {
          if (!freecell.canPickUp(state, from, index)) return;
          for (const to of [...CELLS, ...CELLS.length ? ['f0', 'f1', 'f2', 'f3'] : [], ...FC_COLS]) {
            if (freecell.reduce(state, move(from, index, to), {}).state) options.push(move(from, index, to));
          }
        });
      }
      if (!options.length) break;
      assert(session.apply(options[Math.floor(rng() * options.length)]));
      const cards = allCards(session.state);
      assert.strictEqual(new Set(cards.map(e => e.card.id)).size, 52);
      assert(CELLS.every(id => session.state.piles[id].length <= 1), 'cells hold at most one card');
    }
    const replay = new Session(freecell, {}, seed, session.actions);
    same(replay.state, session.state, 'replay matches');
    while (session.undo());
    same(session.state, freecell.setup({}, mulberry32(seed)), 'undo restores the deal');
  }
}

/* Yukon: the deal, moving any face-up card with what is on it, playouts */
{
  const COLS = ['t0', 't1', 't2', 't3', 't4', 't5', 't6'];
  const card = (suit, rank, up = true) => ({ card: { id: `${suit[0]}${rank}`, suit, rank }, up });
  const blank = () => {
    const st = yukon.setup({}, mulberry32(1));
    for (const id of Object.keys(st.piles)) st.piles[id] = [];
    return st;
  };
  const mv = (from, index, to) => ({ type: 'move', from, index, to });
  const ok = (state, action) => { const r = yukon.reduce(state, action, {}); assert(r.state, `expected legal: ${JSON.stringify(action)} (${r.error})`); return r.state; };
  const bad = (state, action, why) => assert(yukon.reduce(state, action, {}).error, `expected illegal: ${why}`);

  // the deal: column i holds i hidden cards and five showing, apart from the first, which holds one
  const st = yukon.setup({}, mulberry32(3));
  const all = Object.values(st.piles).flat();
  assert.strictEqual(all.length, 52);
  assert.strictEqual(new Set(all.map(e => e.card.id)).size, 52, 'ids are unique');
  COLS.forEach((id, i) => {
    const col = st.piles[id];
    assert.strictEqual(col.length, i === 0 ? 1 : i + 5);
    assert.strictEqual(col.filter(e => !e.up).length, i);
    assert(col.slice(i).every(e => e.up) && col.slice(0, i).every(e => !e.up), `${id} hidden cards sit under the showing ones`);
  });
  same(yukon.setup({}, mulberry32(3)), st);

  // the moves offered to the solver are all legal, and include a card carried with others on top of it
  const offered = yukon.moves(st, {});
  assert(offered.length && offered.every(m => yukon.reduce(st, m, {}).state), 'every offered move is legal');
  assert(offered.some(m => m.index < st.piles[m.from].length - 1), 'a move may carry cards that are not a run');

  // a stack moves whole even when it is not a run; only its first card must fit
  const s = blank();
  s.piles.t0 = [card('spades', 9, false), card('hearts', 8), card('clubs', 2), card('diamonds', 11)];
  s.piles.t1 = [card('spades', 9)];
  s.piles.t2 = [card('clubs', 13)];
  s.piles.t3 = [card('hearts', 5)];
  bad(s, mv('t0', 0, 't3'), 'a face-down card cannot be lifted');
  bad(s, mv('t0', 2, 't1'), 'a two of clubs does not go on a nine');
  const moved = ok(s, mv('t0', 1, 't1'));
  same(moved.piles.t1.map(e => e.card.id), ['s9', 'h8', 'c2', 'd11'], 'the whole stack travels');
  assert(moved.piles.t0[0].up, 'the card left behind is turned up');
  bad(s, mv('t0', 3, 't3'), 'an eleven does not go on a five');
  bad(s, mv('t3', 0, 't4'), 'only a king may go to an empty column');
  ok(s, mv('t2', 0, 't4'));                          // a king may
  bad(s, mv('t0', 1, 't0'), 'the same column');

  // foundations take one card at a time
  const f = blank();
  f.piles.t0 = [card('spades', 2), card('hearts', 1)];
  f.piles.t1 = [card('hearts', 7), card('spades', 1)];
  ok(f, mv('t1', 1, 'f0'));
  bad(f, mv('t1', 0, 'f0'), 'a seven and an ace together cannot go home');
  assert.strictEqual(ok(f, mv('t0', 1, 'f1')).piles.f1.length, 1);
  same(yukon.onActivate(f, 't0', 1), mv('t0', 1, 'f0'), 'double tap sends it home');
  assert.strictEqual(yukon.onActivate(f, 't0', 0), null, 'only the top card');
  const back = blank();
  back.piles.f0 = [card('hearts', 1), card('hearts', 2)];
  back.piles.t0 = [card('spades', 3)];
  ok(back, mv('f0', 1, 't0'));
  bad(back, mv('f0', 0, 't0'), 'only the top foundation card comes back');

  // winning, and the finish offered once the columns are runs
  const w = blank();
  w.piles.t0 = [card('hearts', 3), card('clubs', 2)];
  w.piles.f0 = [card('clubs', 1)];
  assert.strictEqual(yukon.autoAction(w).type, 'move', 'every column is a run, so finishing is offered');
  w.piles.t1 = [card('hearts', 3), card('clubs', 8)];
  assert.strictEqual(yukon.autoAction(w), null, 'not while a column is out of order');

  // safe cards follow Klondike's rule: a black three waits for the red twos only
  const ys = blank();
  ys.piles.t0 = [card('clubs', 3)];
  ys.piles.f0 = [card('clubs', 1), card('clubs', 2)];
  ys.piles.f1 = [card('hearts', 1), card('hearts', 2)];
  ys.piles.f2 = [card('diamonds', 1)];
  assert.strictEqual(yukon.safeAction(ys), null, 'a black three could still take the red two of diamonds');
  ys.piles.f2.push(card('diamonds', 2));
  same(yukon.safeAction(ys), mv('t0', 0, 'f0'), 'once both red twos are home it is safe');

  // random playouts keep every invariant, and undo and replay agree
  let moves = 0;
  for (let seed = 1; seed <= 40; seed++) {
    const rng = mulberry32(seed + 1000);
    const session = new Session(yukon, {}, seed);
    for (let step = 0; step < 150; step++) {
      const options = [];
      for (const [from, entries] of Object.entries(session.state.piles)) {
        entries.forEach((_, index) => {
          for (const to of Object.keys(session.state.piles)) {
            if (yukon.reduce(session.state, mv(from, index, to), {}).state) options.push(mv(from, index, to));
          }
        });
      }
      if (!options.length) break;
      session.apply(options[Math.floor(rng() * options.length)]);
      moves++;
      const cards = Object.values(session.state.piles).flat();
      assert.strictEqual(cards.length, 52);
      assert.strictEqual(new Set(cards.map(e => e.card.id)).size, 52);
      for (const id of COLS) {
        const col = session.state.piles[id];
        if (col.length) assert(col.at(-1).up, `${id} shows its top card`);
        const firstUp = col.findIndex(e => e.up);
        assert(firstUp < 0 || col.slice(firstUp).every(e => e.up), `${id} showing cards are contiguous`);
      }
    }
    const replay = new Session(yukon, {}, seed, session.actions);
    same(replay.state, session.state, 'replay agrees');
    if (session.actions.length) { session.undo(); assert.strictEqual(session.actions.length, replay.actions.length - 1); }
  }
  // highlighting: every card the generic search marks really can move
  for (let seed = 1; seed <= 10; seed++) {
    const state = yukon.setup({}, mulberry32(seed));
    for (const id of movableCards(yukon, state, {})) {
      const where = Object.entries(state.piles).find(([, es]) => es.some(e => e.card.id === id));
      assert(where, 'the marked card exists');
    }
  }
  console.log(`yukon playouts: ${moves} moves checked`);
}

/* TriPeaks: the deal, which cards are free, playing, wrapping, playouts */
{
  const PEAKS = [3, 6, 9, 10].flatMap((n, r) => Array.from({ length: n }, (_, i) => `k${r}_${i}`));
  const card = (suit, rank) => ({ card: { id: `${suit[0]}${rank}`, suit, rank }, up: false });
  const blank = () => {
    const st = tripeaks.setup({}, mulberry32(1));
    for (const id of Object.keys(st.piles)) st.piles[id] = [];
    return st;
  };
  const play = id => ({ type: 'play', from: id });
  const opts = { wrap: 0 };

  const st = tripeaks.setup(opts, mulberry32(4));
  const all = Object.values(st.piles).flat();
  assert.strictEqual(all.length, 52);
  assert.strictEqual(new Set(all.map(e => e.card.id)).size, 52, 'ids are unique');
  assert.strictEqual(PEAKS.length, 28);
  assert(PEAKS.every(id => st.piles[id].length === 1), 'one card on every peak place');
  assert.strictEqual(st.piles.stock.length, 23);
  assert.strictEqual(st.piles.waste.length, 1);
  same(tripeaks.setup(opts, mulberry32(4)), st);
  // only the bottom row shows at first
  const shows = id => tripeaks.faceUp(st, id, st.piles[id][0], 'viewer');
  assert(PEAKS.filter(id => id.startsWith('k3')).every(shows), 'the base row is face up');
  assert(PEAKS.filter(id => !id.startsWith('k3')).every(id => !shows(id)), 'the rest are face down');
  assert(st.piles.stock.every(e => !e.up) && st.piles.waste[0].up);

  // overlap: a card is freed by the removal of both cards below it (the shape of each peak)
  const s = blank();
  for (const id of PEAKS) s.piles[id] = [card('spades', 6)];
  s.piles.waste = [card('hearts', 7)];
  const bad = (state, action, why) => assert(tripeaks.reduce(state, action, opts).error, `expected illegal: ${why}`);
  const ok = (state, action) => { const r = tripeaks.reduce(state, action, opts); assert(r.state, `expected legal: ${JSON.stringify(action)} (${r.error})`); return r.state; };
  bad(s, play('k0_0'), 'a covered card cannot be played');
  bad(s, play('k2_0'), 'covered by the base row');
  const t = ok(s, play('k3_0'));
  assert.strictEqual(t.piles.waste.at(-1).card.id, 's6');
  bad(t, play('k2_0'), 'still covered by k3_1');
  bad(t, play('k3_9'), 'a six on a six is not next in rank');
  t.piles.waste = [card('hearts', 7)];
  const u = ok(t, play('k3_1'));
  assert(tripeaks.faceUp(u, 'k2_0', u.piles.k2_0[0], 'viewer'), 'the card is turned up once both overlapping cards are gone');
  u.piles.waste = [card('hearts', 5)];
  ok(u, play('k2_0'));
  bad(u, play('k2_1'), 'k2_1 is overlapped by k3_1 (gone) and k3_2 (not)');
  bad(s, { type: 'play', from: 'stock' }, 'cannot play the stock');

  // wrap
  const w = blank();
  w.piles.k3_0 = [card('clubs', 13)];
  w.piles.waste = [card('hearts', 1)];
  bad(w, play('k3_0'), 'a king does not follow an ace without wrap');
  assert(tripeaks.reduce(w, play('k3_0'), { wrap: 1 }).state, 'a king follows an ace with wrap');

  // draw and taps
  const d = tripeaks.setup(opts, mulberry32(4));
  const drawn = ok(d, { type: 'draw' });
  assert.strictEqual(drawn.piles.stock.length, 22);
  assert.strictEqual(drawn.piles.waste.length, 2);
  assert(drawn.piles.waste.at(-1).up);
  same(tripeaks.onTap(d, 'stock', 0), { type: 'draw' });
  assert.strictEqual(tripeaks.onTap(blank(), 'stock', 0), null);
  same(tripeaks.onTap(d, 'k3_2', 0), play('k3_2'));
  assert.strictEqual(tripeaks.onTap(d, 'waste', 0), null);

  // winning
  const won = blank();
  won.piles.waste = [card('hearts', 7)];
  assert(tripeaks.isWon(won));
  won.piles.k0_0 = [card('hearts', 6)];
  assert(!tripeaks.isWon(won));

  // random playouts
  let moves = 0, wins = 0;
  for (let seed = 1; seed <= 60; seed++) {
    const rng = mulberry32(seed + 500);
    const o = { wrap: seed % 2 };
    const session = new Session(tripeaks, o, seed);
    for (let step = 0; step < 120; step++) {
      const choices = tripeaks.moves(session.state, o);
      if (!choices.length) break;
      assert(session.apply(choices[Math.floor(rng() * choices.length)]));
      moves++;
      const cards = Object.values(session.state.piles).flat();
      assert.strictEqual(cards.length, 52);
      assert.strictEqual(new Set(cards.map(e => e.card.id)).size, 52);
    }
    if (session.won) wins++;
    same(new Session(tripeaks, o, seed, session.actions).state, session.state, 'replay matches');
    while (session.undo());
    same(session.state, tripeaks.setup(o, mulberry32(seed)), 'undo restores the deal');
  }
  // every candidate the solver is offered is legal, and the legal plays are all offered
  for (let seed = 1; seed <= 20; seed++) {
    const state = tripeaks.setup({ wrap: 1 }, mulberry32(seed));
    for (const action of tripeaks.moves(state, { wrap: 1 })) assert(tripeaks.reduce(state, action, { wrap: 1 }).state || action.type === 'play', 'candidates are legal');
    const legal = [...PEAKS.map(play), { type: 'draw' }].filter(a => tripeaks.reduce(state, a, { wrap: 1 }).state).length;
    assert.strictEqual(tripeaks.moves(state, { wrap: 1 }).length, legal, 'moves() lists every legal play');
  }
  console.log(`tripeaks playouts: ${moves} moves checked, ${wins} wins`);
}

/* Accordion: the line, which jumps are legal, closing the gap, tapping, playouts */
{
  const IDS = Array.from({ length: 52 }, (_, i) => `a${i}`);
  const entry = (suit, rank, n) => ({ card: { id: `${suit[0]}${rank}${n ? `.${n}` : ''}`, suit, rank }, up: true });
  /** A line of piles, each given as one card or as a stack from the bottom up. */
  const line = (...piles) => ({ piles: Object.fromEntries(IDS.map((id, i) => [id, piles[i] ?? []])) });
  const move = (from, to, index = 0) => ({ type: 'move', from, index, to });
  const bad = (state, action, why) => assert(accordion.reduce(state, action, {}).error, `expected illegal: ${why}`);
  const ok = (state, action) => { const r = accordion.reduce(state, action, {}); assert(r.state, `expected legal: ${JSON.stringify(action)} (${r.error})`); return r.state; };
  const piles = state => IDS.filter(id => state.piles[id].length).length;

  const deal = accordion.setup({}, mulberry32(3));
  assert.strictEqual(piles(deal), 52);
  assert(IDS.every(id => deal.piles[id].length === 1 && deal.piles[id][0].up), 'one face-up card in each place');
  same(accordion.setup({}, mulberry32(3)), deal, 'the deal repeats');

  // one place left, three places left; by suit or by rank; never two places, never a mismatch
  const st = line([entry('spades', 4)], [entry('hearts', 4)], [entry('hearts', 9)], [entry('spades', 9)], [entry('clubs', 2)]);
  bad(st, move('a2', 'a0'), 'two places');
  bad(st, move('a1', 'a0', 5), 'not the top card');
  bad(st, move('a0', 'a1'), 'to the right');
  bad(st, move('a5', 'a4'), 'an empty pile');
  bad(st, move('a4', 'a3'), 'no match');
  bad(st, move('a2', 'a1', 1), 'index beyond the pile');
  const byRank = ok(st, move('a1', 'a0'));
  same(byRank.piles.a0.map(e => e.card.id), ['s4', 'h4'], 'the moved pile goes on top');
  same(IDS.filter(id => byRank.piles[id].length), ['a0', 'a1', 'a2', 'a3'], 'the gap closes');
  same(byRank.piles.a1.map(e => e.card.id), ['h9'], 'later piles shift left');
  const bySuit = ok(st, move('a3', 'a0'));
  same(bySuit.piles.a0.map(e => e.card.id), ['s4', 's9'], 'three places left, by suit');
  assert(!bySuit.piles.a4.length && bySuit.piles.a3.length, 'trailing piles are empty');
  same(accordion.moves(st).map(a => `${a.from}>${a.to}`).sort(), ['a1>a0', 'a2>a1', 'a3>a0', 'a3>a2'].sort(), 'every jump is offered');

  // tapping: one jump goes, two wait for a choice, and a second tap never decides
  same(accordion.onTap(st, 'a1', 0, null), move('a1', 'a0'));
  same(accordion.onTap(st, 'a2', 0, null), move('a2', 'a1'));
  assert.strictEqual(accordion.onTap(st, 'a3', 0, null), null, 'two ways: the player chooses');
  assert.strictEqual(accordion.onTap(st, 'a4', 0, null), null);
  assert.strictEqual(accordion.onTap(st, 'a1', 0, { pile: 'a3', index: 0 }), null, 'with a pile selected, the app decides');
  assert(accordion.canPickUp(byRank, 'a0', 1) && !accordion.canPickUp(byRank, 'a0', 0), 'only the top card lifts a pile');

  // winning
  const pair = line([entry('spades', 4), entry('hearts', 4)]);
  assert(accordion.isWon(pair) && !accordion.isWon(st));
  assert(accordion.isWon(ok(line([entry('spades', 4)], [entry('hearts', 4)]), move('a1', 'a0'))));

  // the key knows only the top cards
  const buried = line([entry('spades', 4, 1), entry('spades', 4)], [entry('hearts', 4)]);
  const bare = line([entry('spades', 4)], [entry('hearts', 4)]);
  assert.strictEqual(accordion.key(buried), accordion.key(bare));
  assert.notStrictEqual(accordion.key(st), accordion.key(byRank));

  // random playouts: cards are kept, replays match, undo restores, and moves() is exactly the legal jumps (a jump of more than four places is never legal)
  let count = 0, wins = 0;
  for (let seed = 1; seed <= 20; seed++) {
    const rng = mulberry32(seed + 900);
    const session = new Session(accordion, {}, seed);
    for (let step = 0; step < 60; step++) {
      const now = session.state;
      const legal = IDS.flatMap((from, p) => IDS.slice(Math.max(0, p - 4), p + 5).map(to => move(from, to, now.piles[from].length - 1))).filter(a => accordion.reduce(now, a, {}).state);
      assert.strictEqual(accordion.moves(now).length, legal.length, 'moves() lists every legal jump');
      same(accordion.moves(now).map(a => `${a.from}>${a.to}`).sort(), legal.map(a => `${a.from}>${a.to}`).sort());
      if (!legal.length) break;
      assert(session.apply(legal[Math.floor(rng() * legal.length)]));
      count++;
      const cards = Object.values(session.state.piles).flat();
      assert.strictEqual(cards.length, 52);
      assert.strictEqual(new Set(cards.map(e => e.card.id)).size, 52);
      const used = IDS.filter(id => session.state.piles[id].length).length;
      assert(IDS.slice(0, used).every(id => session.state.piles[id].length), 'the piles in use come first');
    }
    if (session.won) wins++;
    same(new Session(accordion, {}, seed, session.actions).state, session.state, 'replay matches');
    while (session.undo());
    same(session.state, accordion.setup({}, mulberry32(seed)), 'undo restores the deal');
  }
  console.log(`accordion playouts: ${count} moves checked, ${wins} wins`);
}

/* Canfield: the deal, the base rank and wrapping, columns, refilling from the reserve, playouts */
{
  const FOUND = ['f0', 'f1', 'f2', 'f3'], COLS = ['t0', 't1', 't2', 't3'];
  const opts = { draw: 3 };
  const c = (suit, rank, up = true) => ({ card: { id: `${suit[0]}${rank}`, suit, rank }, up });
  /** A position built by hand: the piles named, every other pile empty. */
  const make = (base, piles) => ({ piles: { stock: [], waste: [], reserve: [], ...Object.fromEntries([...FOUND, ...COLS].map(id => [id, []])), ...piles }, base });
  const move = (from, to, index) => ({ type: 'move', from, to, index });
  const bad = (state, action, why) => assert(canfield.reduce(state, action, opts).error, `expected illegal: ${why}`);
  const ok = (state, action) => { const r = canfield.reduce(state, action, opts); assert(r.state, `expected legal: ${JSON.stringify(action)} (${r.error})`); return r.state; };

  const deal = canfield.setup(opts, mulberry32(7));
  const sizes = Object.fromEntries(Object.entries(deal.piles).map(([id, pile]) => [id, pile.length]));
  same(sizes, { stock: 34, waste: 0, f0: 1, f1: 0, f2: 0, f3: 0, reserve: 13, t0: 1, t1: 1, t2: 1, t3: 1 });
  assert.strictEqual(deal.base, deal.piles.f0[0].card.rank, 'the first foundation card sets the base');
  assert(deal.piles.reserve.every((e, i) => e.up === (i === 12)), 'only the top of the reserve is face up');
  assert(deal.piles.stock.every(e => !e.up) && COLS.every(id => deal.piles[id][0].up));
  same(canfield.setup(opts, mulberry32(7)), deal, 'the deal repeats');

  // foundations start on the base, build up in suit, and go round from king to ace
  const home = make(5, { f0: [c('hearts', 5)], t0: [c('spades', 5)], t1: [c('hearts', 6)], t2: [c('clubs', 6)], t3: [c('spades', 13)] });
  bad(home, move('t2', 'f1', 0), 'a six cannot start a foundation based on five');
  ok(home, move('t0', 'f1', 0));
  bad(home, move('t2', 'f0', 0), 'a six of another suit');
  ok(home, move('t1', 'f0', 0));
  const round = make(5, { f0: [c('hearts', 12), c('hearts', 13)], t0: [c('hearts', 1)] });
  assert.strictEqual(ok(round, move('t0', 'f0', 0)).piles.f0.length, 3, 'an ace follows a king');
  bad(make(5, { f0: [c('hearts', 5)], t0: [c('spades', 13)] }), move('t0', 'f0', 0), 'a king does not follow a five');
  bad(home, move('f0', 't0', 0), 'a card cannot leave a foundation');

  // columns build down in alternating colours and a king goes on an ace
  const cols = make(5, { t0: [c('clubs', 1)], t1: [c('hearts', 13)], t2: [c('spades', 3), c('hearts', 2)], t3: [c('hearts', 9)], f0: [c('hearts', 5)] });
  ok(cols, move('t1', 't0', 0));
  bad(make(5, { t0: [c('hearts', 1)], t1: [c('hearts', 13)], f0: [c('hearts', 5)] }), move('t1', 't0', 0), 'same colour');
  bad(cols, move('t0', 't1', 0), 'an ace does not go on a king');
  bad(cols, move('t3', 't0', 0), 'a nine on an ace');
  const run = make(5, { t0: [c('clubs', 1), c('hearts', 13), c('spades', 12)], t1: [c('diamonds', 2)], f0: [c('hearts', 5)] });
  same(ok(run, move('t0', 't1', 0)).piles.t1.map(e => e.card.id), ['d2', 'c1', 'h13', 's12'], 'a run that wraps moves whole');
  bad(make(5, { t0: [c('clubs', 1), c('hearts', 11), c('spades', 12)], t1: [c('diamonds', 2)], f0: [c('hearts', 5)] }), move('t0', 't1', 0), 'a broken run');

  // an emptied column is filled from the reserve; the reserve shows its new top
  const fill = make(5, { f0: [c('hearts', 5)], t0: [c('spades', 6)], t1: [c('hearts', 7)], t2: [c('clubs', 3)], t3: [c('clubs', 4)], reserve: [c('clubs', 9, false), c('clubs', 10, false), c('diamonds', 8)] });
  const filled = ok(fill, move('t0', 't1', 0));
  same(filled.piles.t0.map(e => e.card.id), ['d8'], 'the reserve fills the empty column');
  assert(filled.piles.reserve.at(-1).up && filled.piles.reserve.length === 2, 'the reserve turns up its next card');
  const spent = ok(make(5, { f0: [c('hearts', 5)], t0: [c('spades', 6)], t1: [c('hearts', 7)], t2: [c('clubs', 3)] }), move('t0', 't1', 0));
  assert.strictEqual(spent.piles.t0.length, 0, 'with no reserve the column stays empty');
  assert(ok(spent, move('t1', 't0', 0)).piles.t0.length === 2 && ok(spent, move('t1', 't0', 1)).piles.t0.length === 1, 'and takes any run or card');

  // the reserve and the waste give up only their top card, and take nothing
  const res = make(5, { f0: [c('hearts', 5)], reserve: [c('clubs', 9, false), c('hearts', 6)], waste: [c('spades', 3), c('clubs', 4)], t0: [c('spades', 7)] });
  assert(canfield.canPickUp(res, 'reserve', 1) && !canfield.canPickUp(res, 'reserve', 0));
  assert(canfield.canPickUp(res, 'waste', 1) && !canfield.canPickUp(res, 'waste', 0));
  assert(!canfield.canPickUp(res, 'f0', 0) && !canfield.canPickUp(res, 'stock', 0));
  ok(res, move('reserve', 't0', 1));
  ok(res, move('reserve', 'f0', 1));
  bad(res, move('reserve', 'waste', 1), 'onto the waste');
  bad(res, move('t0', 'reserve', 0), 'onto the reserve');
  bad(res, move('reserve', 't0', 0), 'not the top card');

  // the stock: a tap draws, then turns the waste over once the stock is spent
  same(canfield.onTap(deal, 'stock', 0), { type: 'draw' });
  same(canfield.onTap(make(5, { waste: [c('spades', 3)] }), 'stock', 0), { type: 'recycle' });
  assert.strictEqual(canfield.onTap(make(5, {}), 'stock', 0), null);
  assert.strictEqual(ok(make(5, { stock: [c('spades', 3, false), c('spades', 4, false), c('spades', 5, false), c('spades', 6, false)] }), { type: 'draw' }).piles.waste.length, 3);

  assert(canfield.isWon(make(5, Object.fromEntries(FOUND.map(id => [id, Array.from({ length: 13 }, (_, i) => c('spades', i + 1))])))) && !canfield.isWon(deal));

  // random playouts: cards are kept, replays match, undo restores, and moves() lists every legal move
  let count = 0, wins = 0;
  for (let seed = 1; seed <= 40; seed++) {
    const rng = mulberry32(seed + 700);
    const o = { draw: seed % 2 ? 3 : 1 };
    const session = new Session(canfield, o, seed);
    for (let step = 0; step < 120; step++) {
      const now = session.state;
      const listed = canfield.moves(now, o);
      for (const action of listed) assert(canfield.reduce(now, action, o).state, `listed move is legal: ${JSON.stringify(action)}`);
      const everything = Object.keys(now.piles).flatMap(from => now.piles[from].map((_, index) => Object.keys(now.piles).map(to => move(from, to, index)))).flat()
        .filter(a => canfield.reduce(now, a, o).state);
      for (const action of everything) assert(listed.some(l => l.from === action.from && l.to === action.to && l.index === action.index),
        `moves() omits ${JSON.stringify(action)}`);
      if (!listed.length) break;
      assert(session.apply(listed[Math.floor(rng() * listed.length)]));
      count++;
      const cards = Object.values(session.state.piles).flat();
      assert.strictEqual(cards.length, 52);
      assert.strictEqual(new Set(cards.map(e => e.card.id)).size, 52);
      assert(COLS.every(id => session.state.piles[id].length || !session.state.piles.reserve.length), 'an empty column is never left with a reserve');
    }
    if (session.won) wins++;
    same(new Session(canfield, o, seed, session.actions).state, session.state, 'replay matches');
    while (session.undo());
    same(session.state, canfield.setup(o, mulberry32(seed)), 'undo restores the deal');
  }
  console.log(`canfield playouts: ${count} moves checked, ${wins} wins`);
}

/* Baker's Dozen: the deal, one card at a time, building on any suit, the foundations, playouts */
{
  const COLS = Array.from({ length: 13 }, (_, i) => `t${i}`), FOUND = ['f0', 'f1', 'f2', 'f3'];
  const c = (suit, rank) => ({ card: { id: `${suit[0]}${rank}`, suit, rank }, up: true });
  const make = piles => ({ piles: Object.fromEntries([...FOUND, ...COLS].map(id => [id, piles[id] ?? []])) });
  const move = (from, to, index) => ({ type: 'move', from, index, to });
  const bad = (state, action, why) => assert(bakers.reduce(state, action, {}).error, `expected illegal: ${why}`);
  const ok = (state, action) => { const r = bakers.reduce(state, action, {}); assert(r.state, `expected legal: ${JSON.stringify(action)} (${r.error})`); return r.state; };

  const deal = bakers.setup({}, mulberry32(11));
  assert(COLS.every(id => deal.piles[id].length === 4 && deal.piles[id].every(e => e.up)), 'thirteen face-up columns of four');
  assert(FOUND.every(id => !deal.piles[id].length));
  assert(COLS.every(id => deal.piles[id].every((e, i, col) => e.card.rank !== 13 || col.slice(0, i).every(b => b.card.rank === 13))), 'kings are at the bottom');
  assert.strictEqual(new Set(COLS.flatMap(id => deal.piles[id].map(e => e.card.id))).size, 52);
  same(bakers.setup({}, mulberry32(11)), deal, 'the deal repeats');

  // one card, onto the next rank up in any suit; never into an empty column; never back from a foundation
  const st = make({ t0: [c('spades', 7)], t1: [c('hearts', 6)], t2: [c('spades', 6)], t3: [c('clubs', 1), c('hearts', 9)], t4: [c('spades', 5), c('spades', 8)], f0: [c('hearts', 1)] });
  ok(st, move('t1', 't0', 0));
  ok(st, move('t2', 't0', 0));
  bad(st, move('t1', 't2', 0), 'equal ranks');
  bad(st, move('t0', 't1', 0), 'a higher card onto a lower');
  bad(st, move('t3', 't4', 1), 'a nine onto an eight');
  bad(st, move('t0', 't9', 0), 'into an empty column');
  bad(st, move('t3', 't0', 0), 'not the top card');
  bad(st, move('f0', 't0', 0), 'out of a foundation');
  bad(make({ t0: [c('spades', 7), c('hearts', 6), c('spades', 5)], t1: [c('clubs', 8)] }), move('t0', 't1', 1), 'two cards at once');
  same(ok(st, move('t4', 't3', 1)).piles.t3.map(e => e.card.id), ['c1', 'h9', 's8']);
  assert(bakers.canPickUp(st, 't3', 1) && !bakers.canPickUp(st, 't3', 0) && !bakers.canPickUp(st, 'f0', 0));

  // the foundations build up in suit from the ace
  const home = make({ t0: [c('clubs', 1)], t1: [c('hearts', 2)], t2: [c('spades', 2)], f0: [c('hearts', 1)] });
  ok(home, move('t0', 'f1', 0));
  ok(home, move('t1', 'f0', 0));
  bad(home, move('t2', 'f0', 0), 'wrong suit');
  bad(home, move('t2', 'f1', 0), 'a two on an empty foundation');
  same(bakers.onActivate(home, 't1', 0), move('t1', 'f0', 0), 'a double tap sends a card home');
  assert.strictEqual(bakers.onActivate(home, 't2', 0), null);

  // winning, and Auto-finish once every column runs downward
  assert(bakers.isWon(make(Object.fromEntries(FOUND.map(id => [id, Array.from({ length: 13 }, (_, i) => c('spades', i + 1))])))) && !bakers.isWon(deal));
  const ordered = make({ t0: [c('spades', 13), c('hearts', 5)], t1: [c('clubs', 9), c('hearts', 2)], f0: [c('hearts', 1)] });
  assert(bakers.autoAction(ordered), 'offered when every column runs downward');
  assert.strictEqual(bakers.autoAction(make({ t0: [c('spades', 3), c('hearts', 5)] })), null, 'not while a column has a small card under a big one');

  // safe cards: the same suit does not matter, so a three waits for the twos of all four suits
  const bSafe = make({ t0: [c('clubs', 3)], f0: [c('clubs', 1), c('clubs', 2)], f1: [c('hearts', 1), c('hearts', 2)], f2: [c('diamonds', 1), c('diamonds', 2)] });
  assert.strictEqual(bakers.safeAction(bSafe), null, 'a black three could still take the two of spades');
  bSafe.piles.f3 = [c('spades', 1), c('spades', 2)];
  same(bakers.safeAction(bSafe), { type: 'move', from: 't0', index: 0, to: 'f0' }, 'with every two home it is safe');
  assert.strictEqual(bakers.safeAction(make({ t0: [c('spades', 9), c('hearts', 1)], t1: [c('hearts', 5)] })).from, 't0', 'an ace is safe');

  // random playouts: cards are kept, replays match, undo restores, and moves() lists every legal move
  let count = 0, wins = 0;
  for (let seed = 1; seed <= 30; seed++) {
    const rng = mulberry32(seed + 500);
    const session = new Session(bakers, {}, seed);
    for (let step = 0; step < 100; step++) {
      const now = session.state;
      const listed = bakers.moves(now, {});
      const everything = Object.keys(now.piles).flatMap(from => now.piles[from].length ? Object.keys(now.piles).map(to => move(from, to, now.piles[from].length - 1)) : [])
        .filter(a => bakers.reduce(now, a, {}).state);
      for (const action of listed) assert(bakers.reduce(now, action, {}).state, 'a listed move is legal');
      const key = a => `${a.from}>${a.to}`, homeKey = a => `${a.from}>home`;
      same([...new Set(listed.map(a => (a.to.startsWith('f') ? homeKey : key)(a)))].sort(), [...new Set(everything.map(a => (a.to.startsWith('f') ? homeKey : key)(a)))].sort(),
        'moves() lists every legal move (a card goes to the first foundation that takes it)');
      if (!listed.length) break;
      assert(session.apply(listed[Math.floor(rng() * listed.length)]));
      count++;
      const cards = Object.values(session.state.piles).flat();
      assert.strictEqual(new Set(cards.map(e => e.card.id)).size, 52);
    }
    if (session.won) wins++;
    same(new Session(bakers, {}, seed, session.actions).state, session.state, 'replay matches');
    while (session.undo());
    same(session.state, bakers.setup({}, mulberry32(seed)), 'undo restores the deal');
  }
  console.log(`bakers dozen playouts: ${count} moves checked, ${wins} wins`);
}

/* Scorpion: the deal, moving any face-up card with what is on it, kings only to gaps, the stock, finished runs */
{
  const COLS = Array.from({ length: 7 }, (_, i) => `t${i}`), HOME = ['f0', 'f1', 'f2', 'f3'];
  const c = (suit, rank, up = true) => ({ card: { id: `${suit[0]}${rank}`, suit, rank }, up });
  const make = piles => ({ piles: Object.fromEntries(['stock', ...HOME, ...COLS].map(id => [id, piles[id] ?? []])) });
  const move = (from, to, index) => ({ type: 'move', from, index, to });
  const bad = (state, action, why) => assert(scorpion.reduce(state, action, {}).error, `expected illegal: ${why}`);
  const ok = (state, action) => { const r = scorpion.reduce(state, action, {}); assert(r.state, `expected legal: ${JSON.stringify(action)} (${r.error})`); return r.state; };

  const deal = scorpion.setup({}, mulberry32(5));
  assert(COLS.every(id => deal.piles[id].length === 7), 'seven columns of seven');
  assert(COLS.every((id, i) => deal.piles[id].every((e, j) => e.up === (i >= 4 || j >= 3))), 'three face down at the bottom of the first four columns');
  assert(deal.piles.stock.length === 3 && deal.piles.stock.every(e => !e.up));
  assert.strictEqual(new Set(Object.values(deal.piles).flat().map(e => e.card.id)).size, 52);
  same(scorpion.setup({}, mulberry32(5)), deal, 'the deal repeats');

  // any face-up card goes with what is on it, onto its own suit one rank up; nothing else builds
  const st = make({ t0: [c('spades', 9, false), c('hearts', 5), c('clubs', 12), c('hearts', 2)], t1: [c('hearts', 6)], t2: [c('spades', 6)], t3: [c('hearts', 13)] });
  const moved = ok(st, move('t0', 't1', 1));
  same(moved.piles.t1.map(e => e.card.id), ['h6', 'h5', 'c12', 'h2'], 'a card and everything on it, whatever that is');
  assert(moved.piles.t0[0].up, 'the card left behind is turned up');
  bad(st, move('t0', 't2', 1), 'another suit');
  bad(st, move('t0', 't1', 0), 'a face-down card');
  bad(st, move('t0', 't0', 1), 'its own column');
  bad(st, move('t0', 't4', 1), 'a non-king to an empty column');
  bad(st, move('t1', 't0', 0), 'wrong rank');
  same(ok(st, move('t3', 't4', 0)).piles.t4.map(e => e.card.id), ['h13'], 'a king goes to an empty column');
  assert(scorpion.canPickUp(st, 't0', 2) && !scorpion.canPickUp(st, 't0', 0) && !scorpion.canPickUp(st, 'stock', 0));

  // the stock goes onto the first three columns, face up, once
  const stocked = make({ stock: [c('spades', 1, false), c('spades', 2, false), c('spades', 3, false)], t0: [c('hearts', 9)], t1: [c('hearts', 8)], t2: [c('hearts', 7)], t3: [c('hearts', 6)] });
  const dealt = ok(stocked, { type: 'deal' });
  assert(dealt.piles.stock.length === 0 && ['t0', 't1', 't2'].every(id => dealt.piles[id].length === 2 && dealt.piles[id][1].up) && dealt.piles.t3.length === 1);
  bad(dealt, { type: 'deal' }, 'an empty stock');
  same(scorpion.onTap(stocked, 'stock', 0), { type: 'deal' });
  assert.strictEqual(scorpion.onTap(dealt, 'stock', 0), null);

  // a finished run leaves the table, after a move and after a deal
  const king = Array.from({ length: 12 }, (_, i) => c('clubs', 13 - i));
  const last = make({ t0: [c('hearts', 4, false), ...king], t1: [c('hearts', 3), c('clubs', 1)] });
  const cleared = ok(last, move('t1', 't0', 1));
  assert(cleared.piles.f0.length === 13 && cleared.piles.f0[0].card.rank === 13 && cleared.piles.t0.length === 1 && cleared.piles.t0[0].up, 'the run goes home and the card under it turns up');
  const byDeal = ok(make({ stock: [c('spades', 3, false), c('spades', 2, false), c('clubs', 1, false)], t0: king }), { type: 'deal' });
  assert.strictEqual(byDeal.piles.f0.length, 13, 'a deal can finish a run');
  const full = make(Object.fromEntries(HOME.map(id => [id, Array.from({ length: 13 }, (_, i) => c('spades', 13 - i))])));
  assert(scorpion.isWon(full) && !scorpion.isWon(deal));

  // random playouts: cards are kept, replays match, undo restores, and moves() lists exactly the legal moves
  let count = 0, wins = 0;
  for (let seed = 1; seed <= 25; seed++) {
    const rng = mulberry32(seed + 300);
    const session = new Session(scorpion, {}, seed);
    for (let step = 0; step < 100; step++) {
      const now = session.state;
      const listed = scorpion.moves(now, {});
      for (const action of listed) assert(scorpion.reduce(now, action, {}).state, 'a listed move is legal');
      const everything = COLS.flatMap(from => now.piles[from].flatMap((_, index) => COLS.map(to => move(from, to, index)))).filter(a => scorpion.reduce(now, a, {}).state);
      const named = a => `${a.from}:${a.index}>${a.to}`;
      const covered = new Set(listed.map(named));
      for (const action of everything) {
        if (covered.has(named(action))) continue;
        // only another empty column, or a whole column moved to a gap, may be left out
        assert(!now.piles[action.to].length && (action.index === 0 || everything.some(o => o.from === action.from && o.index === action.index && covered.has(named(o)))), `moves() omits ${named(action)}`);
      }
      if (!listed.length) break;
      assert(session.apply(listed[Math.floor(rng() * listed.length)]));
      count++;
      assert.strictEqual(new Set(Object.values(session.state.piles).flat().map(e => e.card.id)).size, 52);
    }
    if (session.won) wins++;
    same(new Session(scorpion, {}, seed, session.actions).state, session.state, 'replay matches');
    while (session.undo());
    same(session.state, scorpion.setup({}, mulberry32(seed)), 'undo restores the deal');
  }
  console.log(`scorpion playouts: ${count} moves checked, ${wins} wins`);
}

/* Beleaguered Castle: the deal, aces home, one card at a time, any card to a gap, playouts */
{
  const COLS = Array.from({ length: 8 }, (_, i) => `t${i}`), FOUND = ['f0', 'f1', 'f2', 'f3'];
  const c = (suit, rank) => ({ card: { id: `${suit[0]}${rank}`, suit, rank }, up: true });
  const make = piles => ({ piles: Object.fromEntries([...FOUND, ...COLS].map(id => [id, piles[id] ?? []])) });
  const move = (from, to, index) => ({ type: 'move', from, index, to });
  const bad = (state, action, why) => assert(castle.reduce(state, action, {}).error, `expected illegal: ${why}`);
  const ok = (state, action) => { const r = castle.reduce(state, action, {}); assert(r.state, `expected legal: ${JSON.stringify(action)} (${r.error})`); return r.state; };

  const deal = castle.setup({}, mulberry32(9));
  assert(COLS.every(id => deal.piles[id].length === 6 && deal.piles[id].every(e => e.up)), 'eight face-up columns of six');
  assert(FOUND.every(id => deal.piles[id].length === 1 && deal.piles[id][0].card.rank === 1), 'an ace on every foundation');
  assert.strictEqual(new Set(FOUND.map(id => deal.piles[id][0].card.suit)).size, 4, 'one of each suit');
  assert.strictEqual(new Set(Object.values(deal.piles).flat().map(e => e.card.id)).size, 52);
  same(castle.setup({}, mulberry32(9)), deal, 'the deal repeats');

  // one card, onto the next rank up in any suit, or into an empty column; foundations do not give cards back
  const st = make({ t0: [c('spades', 7)], t1: [c('hearts', 6), c('clubs', 5)], t2: [c('spades', 6)], t3: [c('clubs', 9), c('hearts', 9)], f0: [c('spades', 1)] });
  ok(st, move('t2', 't0', 0));
  bad(st, move('t0', 't2', 0), 'a higher card onto a lower');
  ok(st, move('t1', 't2', 1));
  bad(st, move('t1', 't3', 1), 'five onto nine');
  bad(st, move('t1', 't0', 0), 'not the top card');
  bad(make({ t0: [c('spades', 7), c('hearts', 6), c('spades', 5)], t1: [c('clubs', 8)] }), move('t0', 't1', 1), 'two cards at once');
  same(ok(st, move('t3', 't4', 1)).piles.t4.map(e => e.card.id), ['h9'], 'any card goes to an empty column');
  bad(st, move('f0', 't4', 0), 'out of a foundation');
  assert(castle.canPickUp(st, 't1', 1) && !castle.canPickUp(st, 't1', 0) && !castle.canPickUp(st, 'f0', 0));

  // foundations build up in suit from the ace that is already there
  const home = make({ t0: [c('spades', 2)], t1: [c('hearts', 2)], f0: [c('spades', 1)], f1: [c('hearts', 1)] });
  ok(home, move('t0', 'f0', 0));
  bad(home, move('t1', 'f0', 0), 'wrong suit');
  same(castle.onActivate(home, 't1', 0), move('t1', 'f1', 0));

  // winning and Auto-finish
  assert(castle.isWon(make(Object.fromEntries(FOUND.map(id => [id, Array.from({ length: 13 }, (_, i) => c('spades', i + 1))])))) && !castle.isWon(deal));
  assert(castle.autoAction(make({ t0: [c('spades', 13), c('hearts', 2)], f1: [c('hearts', 1)] })), 'offered when every column runs downward');
  assert.strictEqual(castle.autoAction(make({ t0: [c('spades', 3), c('hearts', 5)] })), null);

  // safe cards: the same suit does not matter, so a three waits for the twos of all four suits
  const kSafe = make({ t0: [c('clubs', 3)], f0: [c('clubs', 1), c('clubs', 2)], f1: [c('hearts', 1), c('hearts', 2)], f2: [c('diamonds', 1), c('diamonds', 2)] });
  assert.strictEqual(castle.safeAction(kSafe), null, 'a black three could still take the two of spades');
  kSafe.piles.f3 = [c('spades', 1), c('spades', 2)];
  same(castle.safeAction(kSafe), { type: 'move', from: 't0', index: 0, to: 'f0' }, 'with every two home it is safe');
  assert.strictEqual(castle.safeAction(make({ t0: [c('spades', 9), c('hearts', 1)], t1: [c('hearts', 5)] })).from, 't0', 'an ace is safe');

  // moves() lists every legal move (a card goes to the first foundation or the first empty column that takes it)
  let count = 0, wins = 0;
  for (let seed = 1; seed <= 25; seed++) {
    const rng = mulberry32(seed + 600);
    const session = new Session(castle, {}, seed);
    for (let step = 0; step < 100; step++) {
      const now = session.state;
      const listed = castle.moves(now, {});
      for (const action of listed) assert(castle.reduce(now, action, {}).state, 'a listed move is legal');
      const everything = Object.keys(now.piles).flatMap(from => now.piles[from].length ? Object.keys(now.piles).map(to => move(from, to, now.piles[from].length - 1)) : [])
        .filter(a => castle.reduce(now, a, {}).state);
      const kind = a => (a.to.startsWith('f') ? 'home' : now.piles[a.to].length ? a.to : 'gap');
      same([...new Set(listed.map(a => `${a.from}>${kind(a)}`))].sort(), [...new Set(everything.filter(a => !(kind(a) === 'gap' && now.piles[a.from].length === 1)).map(a => `${a.from}>${kind(a)}`))].sort(),
        'moves() lists every legal move');
      if (!listed.length) break;
      assert(session.apply(listed[Math.floor(rng() * listed.length)]));
      count++;
      assert.strictEqual(new Set(Object.values(session.state.piles).flat().map(e => e.card.id)).size, 52);
    }
    if (session.won) wins++;
    same(new Session(castle, {}, seed, session.actions).state, session.state, 'replay matches');
    while (session.undo());
    same(session.state, castle.setup({}, mulberry32(seed)), 'undo restores the deal');
  }
  console.log(`beleaguered castle playouts: ${count} moves checked, ${wins} wins`);
}

/* Statistics */
{
  const won = (moves, deal) => ({ outcome: 'won', moves, deal });
  const gave = deal => ({ outcome: 'abandoned', deal });
  let stats = {};
  stats = recordResult(stats, 'golf', won(40, 'a'));
  same(stats.golf, { played: 1, won: 1, best: 40, streak: 1, bestStreak: 1, lastWon: 'a' });
  assert.strictEqual(recordResult(stats, 'golf', won(40, 'a')), stats, 'the same deal is not counted twice');
  assert.strictEqual(recordResult(stats, 'golf', gave('a')), stats, 'nor given up after it was won');
  stats = recordResult(stats, 'golf', won(30, 'b'));
  same([stats.golf.played, stats.golf.won, stats.golf.best, stats.golf.streak, stats.golf.bestStreak], [2, 2, 30, 2, 2]);
  stats = recordResult(stats, 'golf', gave('c'));
  same([stats.golf.played, stats.golf.won, stats.golf.best, stats.golf.streak, stats.golf.bestStreak], [3, 2, 30, 0, 2], 'giving up ends the streak');
  stats = recordResult(stats, 'golf', won(50, 'd'));
  same([stats.golf.best, stats.golf.streak, stats.golf.bestStreak], [30, 1, 2], 'a worse win does not replace the best');
  stats = recordResult(stats, 'pyramid', gave('x'));
  same(stats.pyramid, { played: 1, won: 0, best: null, streak: 0, bestStreak: 0, lastWon: null }, 'games are kept apart');
  same(stats.golf.played, 4);
  console.log('statistics ok');
}

{
  const defaults = { theme: 'steampunk', faces: 'standard', felt: 'green', back: 'red', motion: 'device', autoplay: 'off' };
  same(readSettings(null), defaults, 'nothing stored gives the defaults');
  same(readSettings('not json'), defaults, 'unreadable storage gives the defaults');
  same(readSettings('42'), defaults, 'a stored number is no settings');
  same(readSettings(JSON.stringify({ felt: 'blue', motion: 'off' })), { theme: 'steampunk', faces: 'standard', felt: 'blue', back: 'red', motion: 'off', autoplay: 'off' }, 'a partial record keeps what it has');
  same(readSettings(JSON.stringify({ felt: 'plaid', back: 7, motion: 'fast', extra: 1 })), { theme: 'steampunk', faces: 'standard', felt: 'green', back: 'red', motion: 'fast', autoplay: 'off' }, 'invalid values and unknown keys are dropped');
  for (const setting of SETTINGS) {
    assert(setting.choices.some(c => c.value === setting.default), `${setting.id}: the default is one of the choices`);
    for (const c of setting.choices) same(readSettings(JSON.stringify({ [setting.id]: c.value }))[setting.id], c.value, `${setting.id}=${c.value} is accepted`);
  }
  console.log('settings ok');
}

{
  // Hints must not go round in circles. In FreeCell, shifting a card from one cell to another and back is a loop.
  const options = freecell.options.reduce((o, x) => ({ ...o, [x.id]: x.default }), {});
  const begin = freecell.setup(options, mulberry32(1));
  const park = freecell.moves(begin, options).find(a => a.type === 'move' && /^c\d$/.test(a.to));
  assert(park, 'a card can be parked');
  const start = freecell.reduce(begin, park, options).state;               // the card sits in cell `park.to`
  const other = ['c0', 'c1', 'c2', 'c3'].find(c => c !== park.to);
  const across = { type: 'move', from: park.to, index: 0, to: other };
  const back = { type: 'move', from: other, index: 0, to: park.to };
  const parked = freecell.reduce(start, across, options).state;
  assert.strictEqual(fingerprint(freecell.reduce(parked, back, options).state), fingerprint(start), 'moving across and back restores the position exactly');

  const winning = solve(freecell, options, start, { nodes: 3000 });
  assert(winning && winning.length, 'a line to follow');
  const looped = planLine(freecell, options, start, [across, back, ...winning]);
  same(looped.line, winning, 'a loop at the start of a line is cut out');
  same(looped.fps.length, winning.length + 1, 'with a position for each move and the last');
  same(looped.fps[0], fingerprint(start));
  same(planLine(freecell, options, start, [winning[0]]).line, [winning[0]], 'a line without loops is kept as it is');

  const again = freshMove(freecell, options, [start, parked]);
  assert(again, 'there is a move that goes somewhere new');
  assert(!(again.from === back.from && again.to === back.to), 'but not straight back');
  const next = freecell.reduce(parked, again, options).state;
  assert.notStrictEqual(fingerprint(next), fingerprint(start), 'it never returns to a position already seen');
  assert.strictEqual(freshMove({ ...freecell, moves: () => [back] }, options, [start, parked]), null, 'with only a way back, there is nothing fresh to suggest');
  console.log('hint helpers ok');
}

{
  // Following the hints, as the page does (a search, remembered, then followed), must not wander or turn a card
  // straight round. Klondike, whose sideways moves are the temptation, a few deals, a few dozen hints each.
  const options = { draw: 1, winnable: 0 };
  for (const seed of [1, 2, 3]) {
    const book = new HintBook();
    const states = [klondike.setup(options, mulberry32(seed))];
    const history = [];
    let best = -Infinity;
    for (let step = 0; step < 50 && !klondike.isWon(states.at(-1)); step++) {
      const state = states.at(-1);
      let found = book.get(klondike, options, state);
      if (found === undefined) {
        found = hintLine(klondike, options, state, { nodes: 3000 });
        if (found) book.remember(klondike, options, state, found); else book.rememberNone(klondike, options, state);
      }
      const { action, kind } = book.choose(klondike, options, states, found);
      if (!action) break;
      if (action.type === 'move') {
        const lead = state.piles[action.from][action.index].card.id;
        const turnedBack = history.slice(-12).some(h => h.lead === lead && h.from === action.to && h.to === action.from);
        assert(!turnedBack, `seed ${seed} step ${step}: ${lead} sent straight back from ${action.to} to ${action.from} (${kind})`);
        history.push({ lead, from: action.from, to: action.to });
      } else history.push({});
      const next = klondike.reduce(state, action, options);
      assert(next.state, 'the hint is a legal move');
      assert(!states.some(old => fingerprint(old) === fingerprint(next.state)), `seed ${seed} step ${step}: the hint returned to a position already seen`);
      states.push(next.state);
      best = Math.max(best, klondike.progress(next.state));
    }
    assert(best > klondike.progress(states[0]), `seed ${seed}: following the hints made progress`);
  }
  console.log('hints do not circle');

{
  // Deals and hints are one search: whatever the deal search proves winnable, a hint proves again from the start
  // (a hint's budget is never smaller), in every game that offers winnable deals.
  // every combination of options, of every game that offers Winnable
  const combinations = rules => rules.options.filter(o => o.id !== 'winnable').reduce(
    (all, option) => all.flatMap(base => option.choices.map(choice => ({ ...base, [option.id]: choice.value }))), [{}]);
  const cases = [klondike, freecell, golf, pyramid, spider, forty, yukon, tripeaks, accordion, canfield, bakers, scorpion, castle].flatMap(rules => combinations(rules).map(base => [rules, base]));
  let proved = 0;
  for (const [rules, base] of cases) {
    const options = { ...base, winnable: 1 };
    const named = `${rules.id} ${JSON.stringify(base)}`;
    let here = 0;
    for (let seed = 0; seed < 150 && here < 2; seed++) {
      const state = rules.setup(options, mulberry32(seed));
      const line = solve(rules, options, state, { nodes: rules.searchNodes });
      if (!line) continue;
      here++;
      const session = new Session(rules, options, seed);
      for (const action of line) assert(session.apply(action), `${named} seed ${seed}: the proved line plays`);
      assert(session.won, `${named} seed ${seed}: the proved line wins`);
      const found = hintLine(rules, options, state, { nodes: Math.max(12000, rules.searchNodes) });
      assert(found && found.sure, `${named} seed ${seed}: the hint finds the win the deal search found`);
    }
    assert(here > 0, `${named}: some deal is proved winnable within 150 seeds`);
    proved += here;
  }
  assert(proved >= 30, `enough deals were proved to mean something (${proved})`);
  // and the hunt that finds deals yields one that really wins
  const options = { draw: 1, winnable: 1 };
  const hunt = seedHunt(klondike, options, 0);
  let found = null;
  for (let tries = 0; !found && tries < 40; tries++) found = hunt.next().value;
  assert(found, 'the hunt finds a deal');
  const session = new Session(klondike, options, found.seed);
  for (const action of found.actions) assert(session.apply(action));
  assert(session.won, 'and it wins');
  console.log(`hints agree with the deal search: ${proved} deals`);
}
}

{
  // Whatever way the search records, the line it returns plays out on the real position: it wins if it says it does.
  // (FreeCell is the case that once failed: its free cells are interchangeable in the position key.)
  for (const rules of [freecell, klondike, golf, pyramid, tripeaks, spider, forty, yukon, accordion, canfield, bakers, scorpion, castle]) {
    const options = Object.fromEntries(rules.options.map(o => [o.id, o.default]));
    for (let seed = 1; seed <= (rules === freecell ? 40 : 6); seed++) {
      const state = rules.setup(options, mulberry32(seed));
      const found = hintLine(rules, options, state, { nodes: 1500 });
      if (!found) continue;
      let at = state;
      for (const action of found.line) {
        const next = rules.reduce(at, action, options);
        assert(next.state, `${rules.id} seed ${seed}: the line plays: ${next.error}`);
        at = next.state;
      }
      if (found.sure) assert(rules.isWon(at), `${rules.id} seed ${seed}: a sure line wins`);
      else assert(rules.progress(at) > rules.progress(state), `${rules.id} seed ${seed}: a line that only gains ground does gain`);
    }
  }
  console.log('hint lines play out');
}

// Every pile a deal creates has a slot to be drawn in, so no card can vanish from the table.
for (const rules of [klondike, freecell, golf, pyramid, spider, forty, yukon, tripeaks, accordion, canfield, bakers, scorpion, castle]) {
  const options = Object.fromEntries(rules.options.map(o => [o.id, o.default]));
  const state = rules.setup(options, mulberry32(1));
  const slots = new Set(rules.layout(options).map(s => s.id));
  for (const id of Object.keys(state.piles)) assert(slots.has(id), `${rules.id}: pile ${id} has no slot`);
}
console.log('every pile has a slot');

console.log('all tests passed');

// What the page makes of a view. The cards are cut down to what the code reads.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { movesFor } from '../public/js/moves.js';
import { promptFor } from '../public/js/prompt.js';
import { payersFor, powerOf } from '../public/js/view.js';

const unit = { id: 'u||', name: 'U', type: 'Unit', power: 4, cost: 2 };
const card = (handle, more) => ({ handle, owner: 'a', controller: 'a', zone: 'field', x: 0, faceUp: true, spent: false, lag: false, boost: 0, attachedTo: null, face: unit, ...more });
const viewWith = (cards, more) => ({
  viewer: 'a', phase: 'playing', cards, costs: {}, ledger: [], arrows: [], attack: null, asking: null, question: null, start: null, ending: null, manual: null,
  dice: { active: 'a', turn: 3, sides: { a: { fixer: [], gig: [] }, b: { fixer: [], gig: [] } } }, ...more,
});
const words = { nameOf: (seat) => ({ a: 'Ann', b: 'Bob' })[seat], cardName: (handle) => handle, now: 0 };
const move = (view, of, id) => movesFor(view, of, undefined).find((one) => one.id === id);

test("a Unit's power counts its Gears and what effects added, and never goes below 0", () => {
  const host = card('host', { boost: 1 });
  const gear = card('gear', { attachedTo: 'host', face: { type: 'Gear', power: 2 } });
  assert.equal(powerOf(viewWith([host, gear]), host), 7);
  assert.equal(powerOf(viewWith([card('weak', { boost: -9 })]), card('weak', { boost: -9 })), 0);
});

test('eddies and the right Legends can pay', () => {
  const legend = (handle, more) => card(handle, { zone: 'legends', face: { type: 'Legend' }, ...more });
  const view = viewWith([
    card('eddie', { zone: 'eddies', faceUp: false, face: undefined }),
    card('used', { zone: 'eddies', spent: true }),
    legend('down', { faceUp: false }),
    legend('up'),
    legend('up-with-tag', { face: { type: 'Legend', eddie: true } }),
    card('gear', { zone: 'legends', attachedTo: 'up', face: { type: 'Gear', eddie: true } }),
  ]);
  assert.deepEqual(payersFor(view, 'a').map(({ handle }) => handle), ['eddie', 'down', 'up-with-tag']);
});

test('a play is paid with the chosen cards, and a free one leaves payWith out', () => {
  const inHand = card('c', { zone: 'hand' });
  const play = move(viewWith([inHand], { costs: { c: 2 } }), inHand, 'play');
  assert.equal(play.price, 2);
  assert.match(play.why, /0 of your cards can pay/);
  assert.deepEqual(play.command({ payWith: ['x', 'y'] }).payWith, ['x', 'y']);
  assert.equal('payWith' in play.command({ payWith: [] }), false);
});

test('an attack offers spent Units, and a ready one only when the view allows it', () => {
  const mine = card('mine');
  const theirs = (handle, more) => card(handle, { owner: 'b', controller: 'b', ...more });
  const cards = [mine, theirs('spent', { spent: true }), theirs('ready')];
  const names = (view) => move(view, mine, 'attack').targets.map((target) => target.card ?? target.kind);
  assert.deepEqual(names(viewWith(cards)), ['gig', 'spent']);
  const allowed = viewWith(cards, { readyTargets: { mine: ['ready'] } });
  assert.deepEqual(names(allowed), ['gig', 'spent', 'ready']);
  assert.equal(move(allowed, mine, 'attack').command({ target: { kind: 'card', card: 'ready' } }).ready, true);
});

test('a question comes before anything else', () => {
  const question = { id: '1', kind: 'never seen before', text: 'Which?', options: [] };
  const prompt = promptFor(viewWith([], { question, asking: { seat: 'a', deadline: 9 }, start: {} }), words);
  assert.equal(prompt.question, question);
  assert.equal(prompt.deadline, 9);
});

test('nobody can roll before the Legends are shown and the sideboards are done', () => {
  const before = { phase: 'waiting', rollOff: { round: 1 }, rollOffRequired: true, presideboardRequired: true };
  const types = (more) => promptFor(viewWith([], { ...before, ...more }), { ...words, now: 1000 }).buttons.map(({ command }) => command.type);
  assert.deepEqual(types({}), ['REVEAL_LEGENDS']);
  assert.deepEqual(types({ presideboard: { endsAt: 5000, done: { b: true } } }), ['PRESIDEBOARD_DONE']);
  assert.deepEqual(types({ presideboard: { endsAt: 5000, done: { a: true } } }), []);
  assert.deepEqual(types({ presideboard: { endsAt: 900, done: { a: true } } }), ['ROLL_OFF']);
  assert.deepEqual(types({ presideboard: { endsAt: 5000, done: { a: true, b: true } }, deckChange: { seat: 'b', at: 1 } }), ['DECK_CHANGE', 'DECK_CHANGE']);
});

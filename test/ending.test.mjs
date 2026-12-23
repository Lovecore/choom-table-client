// How a game ended, in words, and when an absent rival can be claimed from.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { absenceOf, endingOf, resultOf } from '../public/js/prompt.js';

const nameOf = (seat) => ({ a: 'Ann', b: 'Bob' })[seat];
const over = (outcome, more) => ({ viewer: 'a', phase: 'concluded', outcome, ...more });

test('every ending has a title, a reason and a result', () => {
  const cases = [
    [{ winner: 'a', kind: 'confirmed', called: true, rule: '1.10', gigs: 7 }, 'You win', /You had 7 Gigs/, 'won'],
    [{ winner: 'b', kind: 'concede' }, 'Bob wins', /You conceded/, 'lost'],
    [{ winner: 'a', kind: 'concede', forfeit: 'left' }, 'You win', /Bob left the table/, 'won'],
    [{ winner: 'b', kind: 'concede', forfeit: 'rope' }, 'Bob wins', /You let two turns/, 'lost'],
    [{ winner: 'a', kind: 'confirmed', called: true, rule: '1.14' }, 'You win', /Bob had no card/, 'won'],
    [{ winner: null, kind: 'confirmed', called: true, rule: 'time' }, 'A draw', /Time was called/, 'draw'],
    [{ winner: null, kind: 'disputed' }, 'No agreed result', /different things/, 'disputed'],
  ];
  for (const [outcome, title, detail, result] of cases) {
    const ending = endingOf(over(outcome), nameOf);
    assert.equal(ending.title, title);
    assert.match(ending.detail, detail);
    assert.equal(resultOf(over(outcome)), result);
  }
  const nobody = over(undefined, { phase: 'abandoned', abandonedBy: { seat: 'b', reason: 'noshow' } });
  assert.match(endingOf(nobody, nameOf).detail, /Bob was not at the table in time/);
  assert.equal(resultOf(nobody), 'no game');
});

test('a rival who left can be claimed from after 90 seconds, and one whose line dropped after 3 minutes', () => {
  const button = (more, now) => absenceOf({ viewer: 'a', phase: 'playing', gone: { b: 0 + 1 }, ...more }, { b: false }, now, nameOf).button;
  assert.equal(button({ goneLeft: { b: true } }, 80_000), null);
  assert.equal(button({ goneLeft: { b: true } }, 91_000).act, 'claimAbsent');
  assert.equal(button({}, 91_000), null);
  assert.equal(button({}, 181_000).act, 'claimAbsent');
});

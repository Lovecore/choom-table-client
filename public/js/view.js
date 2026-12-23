// Reading the table's view. Nothing in here changes anything or knows about the page.

export const rivalOf = (seat) => (seat === 'a' ? 'b' : 'a');

export const cardBy = (view, handle) => view.cards.find((card) => card.handle === handle) ?? null;

/** A seat's cards in one zone, without the Gears that hang on another card. `x` is the place in the row, or in a Search. */
export function cardsIn(view, seat, zone) {
  const cards = view.cards.filter((card) => card.controller === seat && card.zone === zone && !card.attachedTo);
  return zone === 'field' ? cards : cards.sort((one, two) => one.x - two.x);
}

export const gearOn = (view, handle) => view.cards.filter((card) => card.attachedTo === handle);

/** What a Unit fights with: its own power, its Gears' and what effects added. Below 0 it fights as 0. */
export function powerOf(view, card) {
  if (card.face?.power == null) return null;
  const gears = gearOn(view, card.handle).reduce((sum, gear) => sum + (gear.face?.power ?? 0), 0);
  return Math.max(0, card.face.power + gears + (card.boost ?? 0));
}

/** The sum of a seat's Gig values. With no Gigs at all it is not 0 but nothing (null). */
export function streetCred(view, seat) {
  const { gig } = view.dice.sides[seat];
  return gig.length ? gig.reduce((sum, die) => sum + die.value, 0) : null;
}

/** The cards that can pay for something, the ones a player misses least first. `except` is the card being paid for. */
export function payersFor(view, seat, except) {
  const eddies = cardsIn(view, seat, 'eddies');
  const legends = cardsIn(view, seat, 'legends').filter((card) => !card.faceUp || card.face?.eddie);
  // A face-up Legend with a {Spend} ability is worth more ready, so it pays last.
  const worth = (card) => (card.faceUp && card.face?.spendAbility ? 1 : 0);
  return [...eddies, ...legends.sort((one, two) => worth(one) - worth(two))].filter(
    (card) => !card.spent && card.handle !== except,
  );
}

const has = (view, card, keyword) =>
  Boolean(card.face?.[keyword]) || gearOn(view, card.handle).some((gear) => gear.face?.[keyword]);

export const isBlocker = (view, card) => has(view, card, 'blocker');

/** The other side's played Program that waits for this player to read it. */
export const programToRead = (view) =>
  view.cards.find((card) => card.zone === 'resolving' && card.controller !== view.viewer && !card.resolving?.acked) ?? null;

/** True while this player is the defender and may still react to an attack. */
export const mayReact = (view) => view.attack?.step === 'react' && view.attack.seat !== view.viewer && !view.asking;

/** True while the table waits for nothing but this player's next move. */
export const inMainPhase = (view) =>
  view.phase === 'playing' &&
  view.dice.active === view.viewer &&
  !view.start &&
  !view.attack &&
  !view.asking &&
  !view.ending &&
  !view.cards.some((card) => card.zone === 'resolving');

/** What a seat has done this turn of what may be done once: a `sell`, or a Call, which the log files as a paid `legend`. */
export function doneThisTurn(view, kind) {
  const undone = new Set(view.ledger.map((entry) => entry.undid));
  return view.ledger.some(
    (entry) => entry.kind === kind && entry.actor === view.viewer && entry.turn === view.dice.turn && !undone.has(entry.seq) && (kind !== 'legend' || entry.paid),
  );
}

/** Manual mode in force, and this player may use it. */
export const mayFixByHand = (view) =>
  Boolean(view.manual && (view.manual.agreed || (view.manual.pinned && view.manual.by === view.viewer)));

/** The turn clock stands still while a pause is agreed or the other seat answers a question. Answers since when, or null. */
export function turnClockHeldSince(view) {
  if (view.pause?.since) return view.pause.since;
  return view.asking?.held ?? null;
}

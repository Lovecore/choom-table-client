// What a player can try with one card. The table judges every move, so nothing here forbids one: a move the player will
// probably not get is only marked with `why`, and can still be sent. The table's answer is the one that counts.
//
// A move: { id, label, why, price, targets, command({ target, payWith }) }
//   price     null: nothing to pay. A number: exactly that many cards must pay.
//   targets   null, or the list of what it can point at: { kind: 'card', card } or { kind: 'gig', seat }, with a `why` too.
import { cardsIn, doneThisTurn, inMainPhase, isBlocker, mayFixByHand, mayReact, payersFor, rivalOf } from './view.js';

const paid = (payWith) => (payWith?.length ? { payWith } : {});
const cardTarget = (card) => ({ kind: 'card', card: card.handle });

/** `facts` is the card's entry in the card file, or undefined for a card this player cannot see. */
export function movesFor(view, card, facts) {
  if (view.phase !== 'playing') return [];
  const mine = card.controller === view.viewer;
  const moves = [];
  if (mine && card.zone === 'hand') moves.push(...fromHand(view, card));
  if (mine && card.zone === 'legends' && !card.attachedTo) moves.push(...fromLegends(view, card));
  if (mine && card.zone === 'field' && !card.attachedTo) moves.push(...withUnit(view, card));
  if (mine && card.faceUp && ['field', 'legends'].includes(card.zone)) moves.push(...abilities(view, card, facts));
  if (mine) moves.push(...showing(view, card));
  return moves;
}

/** Why the table will probably say no to something that costs `price`, or null. */
function whyNot(view, card, price, { quick = false } = {}) {
  if (quick ? !inMainPhase(view) && !mayReact(view) : !inMainPhase(view)) return quick ? 'Not now' : 'Only in your Main Phase';
  if (price === null) return 'It has no price just now';
  const payers = payersFor(view, view.viewer, card.handle).length;
  return payers < price ? `Costs ${price}, and ${payers} of your cards can pay` : null;
}

function fromHand(view, card) {
  const { handle, face } = card;
  const price = view.costs[handle] ?? null;
  const moves = [];
  if (face.type === 'Gear') {
    const hosts = [
      ...cardsIn(view, view.viewer, 'field'),
      ...cardsIn(view, view.viewer, 'legends').filter((legend) => legend.faceUp),
    ];
    moves.push({
      id: 'equip',
      label: 'Equip',
      price,
      why: whyNot(view, card, price) ?? (hosts.length ? null : 'It needs a Unit or a face-up Legend'),
      targets: hosts.map(cardTarget),
      command: ({ target, payWith }) => ({ type: 'ATTACH', card: handle, target: target.card, ...paid(payWith) }),
    });
  } else {
    moves.push({
      id: 'play',
      label: 'Play',
      price,
      why: whyNot(view, card, price, { quick: face.quick }),
      targets: null,
      command: ({ payWith }) => ({ type: 'MOVE', card: handle, zone: 'field', x: 0, y: 0, ...paid(payWith) }),
    });
  }
  if (face.eddie) {
    moves.push({
      id: 'sell',
      label: 'Sell for an eddie',
      price: null,
      why: !inMainPhase(view) ? 'Only in your Main Phase' : doneThisTurn(view, 'sell') ? 'You sold a card this turn' : null,
      targets: null,
      command: () => ({ type: 'SELL', card: handle }),
    });
  }
  return moves;
}

function fromLegends(view, card) {
  const price = view.costs[card.handle] ?? null;
  if (!card.faceUp) {
    return [
      {
        id: 'call',
        label: 'Call this Legend',
        price,
        why: whyNot(view, card, price, { quick: true }) ?? (doneThisTurn(view, 'legend') ? 'You Called a Legend this turn' : null),
        targets: null,
        command: ({ payWith }) => ({ type: 'FLAG', card: card.handle, flag: 'faceUp', ...paid(payWith) }),
      },
    ];
  }
  if (!card.face?.goSolo) return [];
  return [
    {
      id: 'solo',
      label: 'Go Solo',
      price,
      why: whyNot(view, card, price),
      targets: null,
      command: ({ payWith }) => ({ type: 'MOVE', card: card.handle, zone: 'field', x: 0, y: 0, ...paid(payWith) }),
    },
  ];
}

function withUnit(view, card) {
  const { handle } = card;
  const moves = [];
  if (mayReact(view)) {
    moves.push({
      id: 'block',
      label: 'Block with this Unit',
      price: null,
      // An effect can give BLOCKER to a Unit that does not print it, and nothing in the view shows that.
      why: card.spent ? 'It is spent' : isBlocker(view, card) ? null : 'Only if an effect gave it BLOCKER',
      targets: null,
      command: () => ({ type: 'BLOCK', attack: view.attack.id, card: handle }),
    });
    return moves;
  }
  const rival = rivalOf(view.viewer);
  // A card effect can let a Unit attack a ready one: `readyTargets` is { my Unit: [their Units] }, and the command has to
  // say `ready`.
  const readyTargets = view.readyTargets?.[handle] ?? [];
  const units = cardsIn(view, rival, 'field').filter((unit) => unit.spent || readyTargets.includes(unit.handle));
  const onlyUnits = card.face.unitsOnly || (card.unitsHaste && card.lag && !card.lagBypass);
  const gigs = { kind: 'gig', seat: rival, why: onlyUnits ? 'It can only attack Units' : null };
  moves.push({
    id: 'attack',
    label: 'Attack',
    price: null,
    why: whyNoAttack(view, card) ?? (onlyUnits && !units.length ? 'It can only attack Units, and none can be attacked' : null),
    targets: [gigs, ...units.map(cardTarget)],
    command: ({ target: { kind, seat, card: unit } }) =>
      kind === 'gig'
        ? { type: 'ATTACK', card: handle, target: { kind, seat } }
        : { type: 'ATTACK', card: handle, target: { kind, card: unit }, ...(readyTargets.includes(unit) && { ready: true }) },
  });
  return moves;
}

function whyNoAttack(view, card) {
  if (!inMainPhase(view)) return 'Only in your Main Phase';
  if (card.spent) return 'It is spent';
  if (card.noAttack || card.face.noAttack) return "It can't attack";
  if (card.lag && !card.lagBypass) return card.unitsHaste ? null : 'It has Lag: it came this turn';
  return null;
}

function abilities(view, card, facts) {
  return (facts?.abilities ?? []).map((ability) => ({
    id: `ability-${ability.index}`,
    label: `Use: ${ability.text}`,
    price: ability.cost,
    // The card file gives the price before a discount in the ability's own text, and the view does not give the one
    // after it. So the player may lower it. The table refuses a payment that is too small and names the right price.
    mayCostLess: /costs? -\d/.test(ability.text),
    why:
      whyNot(view, card, ability.cost, { quick: ability.quick }) ??
      (ability.spend && (hostOf(view, card) ?? card).spent ? 'It is spent' : null),
    targets: null,
    command: ({ payWith }) => ({
      type: 'ABILITY',
      card: card.handle,
      index: ability.index,
      cost: payWith?.length ?? 0,
      spend: ability.spend,
      ...paid(payWith),
    }),
  }));
}

const hostOf = (view, card) => view.cards.find((other) => other.handle === card.attachedTo);

/** Showing and pointing: no rule asks for it, but people do it at a table. */
function showing(view, card) {
  const moves = [];
  if (card.zone === 'hand') {
    if (!card.revealed) {
      moves.push({
        id: 'show',
        label: 'Show to your rival',
        price: null,
        quiet: true,
        targets: null,
        command: () => ({ type: 'REVEAL', card: card.handle, to: 'rival' }),
      });
    }
    return moves;
  }
  if (!['field', 'legends', 'resolving'].includes(card.zone)) return moves;
  if (view.arrows?.some((arrow) => arrow.source === card.handle && arrow.kind !== 'attack')) {
    moves.push({
      id: 'unpoint',
      label: 'Stop pointing',
      price: null,
      quiet: true,
      targets: null,
      command: () => ({ type: 'TARGET', card: card.handle, target: null, pointer: true }),
    });
  } else {
    const inPlay = view.cards.filter((other) => other.zone === 'field' && !other.attachedTo && other !== card);
    moves.push({
      id: 'point',
      label: 'Point at something',
      price: null,
      quiet: true,
      targets: [{ kind: 'gig', seat: 'a' }, { kind: 'gig', seat: 'b' }, ...inPlay.map(cardTarget)],
      command: ({ target }) => ({ type: 'TARGET', card: card.handle, target }),
    });
  }
  return moves;
}

// --- Manual mode: the board is fixed by hand, by agreement or because the table could not finish an effect ---

/** The commands that touch one card. `ask` names a number the player has to give. */
export function manualMovesFor(view, card) {
  if (!mayFixByHand(view)) return [];
  const { handle, zone } = card;
  const mine = card.controller === view.viewer;
  const to = (label, zone, more) => ({ label, command: () => ({ type: 'MOVE', card: handle, zone, x: 0, y: 0, ...more }) });
  const moves = [];
  if (mine) {
    if (zone !== 'hand') moves.push(to('To hand', 'hand'));
    if (zone !== 'field') moves.push(to('To the field', 'field'));
    if (zone !== 'trash') moves.push(to('To the trash', 'trash'));
    if (zone !== 'eddies') moves.push(to('To eddies', 'eddies'));
    moves.push(to('On top of the deck', 'deck', { position: 'top' }), to('Under the deck', 'deck', { position: 'bottom' }));
    if (card.back === 'legend' && zone !== 'legends') moves.push(to('To the Legends', 'legends'));
    moves.push(to('Out of the game', 'removed'));
    // The other way round is refused, in manual mode too: only READY_ALL readies cards by hand.
    if (!card.spent) moves.push({ label: 'Spend it', command: () => ({ type: 'FLAG', card: handle, flag: 'spent' }) });
  }
  if (zone === 'peek') {
    moves.push({ label: 'Under the deck, from the Search', command: () => ({ type: 'BOTTOM_DECK', cards: [handle] }) });
  }
  if (zone === 'legends' && !card.faceUp) {
    if (mine) {
      moves.push({ label: 'Look at it', command: () => ({ type: 'LOOK_LEGEND', card: handle }) });
      moves.push({ label: 'Show it to your rival only', command: () => ({ type: 'SHOW_LEGEND', card: handle }) });
    } else {
      moves.push({ label: "Look at your rival's Legend", command: () => ({ type: 'LOOK_RIVAL_LEGEND', legend: handle }) });
    }
  }
  if (zone === 'field') {
    const next = rivalOf(view.viewer);
    if (mine) {
      moves.push({ label: 'Set the counter', ask: card.counter ?? 0, command: (value) => ({ type: 'COUNTER', card: handle, value }) });
      moves.push({ label: 'Set the added power', ask: card.boost ?? 0, command: (value) => ({ type: 'BOOST', card: handle, value }) });
    }
    moves.push({
      label: card.noAttack ? 'It may attack again' : "It can't attack",
      command: () => ({ type: 'NO_ATTACK', unit: handle, until: card.noAttack ? null : next }),
    });
    for (const [mark, label] of [
      ['mustAttack', 'must attack'],
      ['noReady', "can't ready"],
      ['noDefeat', "can't be defeated"],
    ]) {
      const on = Boolean(card.marks?.[mark]);
      moves.push({
        label: `${on ? 'Clear' : 'Mark'}: ${label}`,
        command: () => ({ type: 'MARK', unit: handle, mark, until: on ? null : next }),
      });
    }
  }
  return moves;
}

/** The commands that touch the player's own deck, hand or Legends as a whole. */
export function manualMovesForSeat(view) {
  const searching = view.cards.some((card) => card.zone === 'peek' && card.controller === view.viewer);
  return [
    { label: 'Draw a card', command: () => ({ type: 'DRAW' }) },
    { label: 'Trash the top card', command: () => ({ type: 'MILL' }) },
    { label: 'Top card to eddies', command: () => ({ type: 'EDDIE_TOP' }) },
    { label: 'Shuffle the deck', command: () => ({ type: 'SHUFFLE' }) },
    { label: 'Ready all your cards', command: () => ({ type: 'READY_ALL' }) },
    { label: 'Shuffle face-down Legends', command: () => ({ type: 'SHUFFLE_LEGENDS' }) },
    ...(searching
      ? [
          { label: 'Reveal the Search', command: () => ({ type: 'REVEAL_SEARCH' }) },
          { label: 'End the Search', command: () => ({ type: 'END_PEEK' }) },
        ]
      : [{ label: 'Search the top cards', ask: 3, command: (count) => ({ type: 'PEEK', count }) }]),
  ];
}

/** The commands that touch one Gig die, wherever it lies. */
export function manualMovesForDie(view, die, holder) {
  const me = view.viewer;
  const act = (label, action, more) => ({ label, command: () => ({ type: 'DICE', action, die: die.id, ...more }) });
  const moves = [
    { label: 'Turn to', ask: die.value, command: (value) => ({ type: 'DICE', action: 'adjust', die: die.id, value }) },
    act('Reroll', 'reroll'),
  ];
  // No `steal`: the table does that itself, and refuses it from a player in manual mode too.
  if (holder === me) {
    moves.push(act('Give to your rival', 'give'), act('Back to the fixer', 'unroll'));
    if (die.owner !== me) moves.push(act('Return to its owner', 'return'));
    for (const other of view.dice.sides[rivalOf(me)].gig) moves.push(act(`Swap with the rival's ${other.kind} (${other.value})`, 'swap', { with: other.id }));
  }
  return moves;
}

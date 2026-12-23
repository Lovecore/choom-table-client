// One card, drawn with text. No art: the table sends none, and yours is yours to add, by `face.id`.
import { h } from './dom.js';
import { gearOn, isBlocker, powerOf } from './view.js';

/** `{Spend}` and `[BREACH]` become chips, and `//` stands between the options of a card with modes. */
export function rulesText(text) {
  return text.split('\n').map((line) =>
    h('p', null, line.split(/(\{[^}]+\}|\[[^\]]+\]|\s\/\/\s)/).map((part) => {
      if (/^[{[]/.test(part)) return h('b', { class: 'keyword' }, part.slice(1, -1));
      return part.trim() === '//' ? h('em', null, ' or ') : part;
    })),
  );
}

/** What is true of this card now, in a word each. */
export function marksOf(ctx, card) {
  const { view, cardName, nameOf } = ctx;
  const inPlay = card.zone === 'field' || card.zone === 'legends';
  const marks = [];
  if (card.spent) marks.push('Spent');
  if (card.zone === 'field' && card.lag && !card.lagBypass) marks.push(card.unitsHaste ? 'Lag: Units only' : 'Lag');
  if (card.noAttack) marks.push("Can't attack");
  if (card.marks?.mustAttack) marks.push('Must attack');
  if (card.marks?.noReady) marks.push("Can't ready");
  if (card.marks?.noDefeat) marks.push("Can't be defeated");
  if (card.zone === 'field' && isBlocker(view, card)) marks.push('Blocker');
  if (card.zone === 'hand' && card.face?.quick) marks.push('Quick');
  if (card.zone === 'hand' && card.face?.eddie) marks.push('Can be sold');
  if (card.counter) marks.push(`Counter ${card.counter}`);
  if (view.attacked?.includes(card.handle)) marks.push('Attacked');
  if (card.revealed) marks.push(card.revealed === 'all' ? 'Shown to all' : `Shown to ${nameOf(card.revealed)}`);
  if (inPlay && !card.faceUp) {
    if (card.known) marks.push(card.owner === view.viewer ? 'You know it' : 'Its owner knows it');
    if (card.rivalKnows) marks.push(card.owner === view.viewer ? 'Your rival knows it' : 'You know it');
  }
  for (const arrow of view.arrows ?? []) {
    if (arrow.source !== card.handle || arrow.kind === 'attack') continue;
    marks.push(`Points at ${arrow.target.kind === 'gig' ? `${nameOf(arrow.target.seat)}'s Gigs` : cardName(arrow.target.card)}`);
  }
  return marks;
}

function classesOf(ctx, card) {
  const { view, ui, act } = ctx;
  const attack = view.attack;
  return [
    'tile',
    (card.face?.color ?? 'hidden').toLowerCase(),
    card.spent && 'spent',
    card.face && !card.faceUp && card.zone === 'legends' && 'facedown',
    ui.selected === card.handle && 'selected',
    act.canTarget({ kind: 'card', card: card.handle }) && 'candidate',
    ui.plan?.pay?.has(card.handle) && 'paying',
    attack?.attacker === card.handle && 'attacking',
    (attack?.blocker ?? attack?.target.card) === card.handle && 'defending',
  ].filter(Boolean).join(' ');
}

/** A card as a button: it opens the card, or answers "which one?" while something asks that. */
export function tile(ctx, card) {
  const { view, ui, act } = ctx;
  const { face, handle } = card;
  const facts = ctx.facts(card);
  const power = card.zone === 'field' ? powerOf(view, card) : face?.power;
  // `costs` holds what a card costs now. A card that is not to be paid for shows what it prints.
  const cost = card.zone === 'hand' ? (view.costs?.[handle] ?? face?.cost) : face?.cost;
  const number = view.question?.options.findIndex((option) => option.ref?.handle === handle) ?? -1;
  return h('button', {
    class: classesOf(ctx, card),
    type: 'button',
    'data-key': handle,
    'data-handle': handle,
    'data-zone': card.zone,
    'aria-pressed': String(ui.selected === handle),
    onclick: () => act.pick(handle),
  },
    h('span', { class: 'tile-name' }, facts?.name ?? face?.name ?? (card.back === 'legend' ? 'Face-down Legend' : 'Hidden card')),
    facts?.subtitle && h('span', { class: 'tile-subtitle' }, facts.subtitle),
    face && h('span', { class: 'tile-stats' },
      h('span', null, `${face.color} ${face.type}`),
      cost != null && h('span', { class: 'cost' }, `${cost} €$`),
      power != null && h('span', { class: 'power' }, `Power ${power}`),
    ),
    h('span', { class: 'tile-marks' }, marksOf(ctx, card).map((mark) => h('i', null, mark))),
    number >= 0 && h('span', { class: 'option-number' }, String(number + 1)),
  );
}

/** A card with the Gears that hang on it. Each Gear is a button of its own, because it can have an ability. */
export function stack(ctx, card) {
  const gears = gearOn(ctx.view, card.handle);
  return h('div', { class: 'stack', 'data-key': `s-${card.handle}` },
    tile(ctx, card),
    gears.map((gear) => h('button', {
      class: `gear ${(gear.face?.color ?? '').toLowerCase()} ${ctx.ui.selected === gear.handle ? 'selected' : ''}`,
      type: 'button',
      'data-key': gear.handle,
      'data-handle': gear.handle,
      onclick: () => ctx.act.pick(gear.handle),
    }, `${ctx.facts(gear)?.name ?? 'Gear'} +${gear.face?.power ?? 0}`)),
  );
}

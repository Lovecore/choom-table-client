// The dock: what the table waits for, the answer to it, and the card the player has chosen. It is always in sight.
import { h } from './dom.js';
import { manualMovesFor, manualMovesForDie, manualMovesForSeat, movesFor } from './moves.js';
import { absenceOf, promptFor } from './prompt.js';
import { marksOf, rulesText } from './tiles.js';
import { cardBy, mayFixByHand, payersFor, powerOf, rivalOf } from './view.js';

export function dock(ctx) {
  const { view, table, ui, act, connected, nameOf, timeSince } = ctx;
  const prompt = promptFor(view, { ...ctx, now: table.now() });
  const absence = absenceOf(view, connected, table.now(), nameOf);
  return h('section', { class: `dock ${prompt.mine ? 'yours' : ''}`, 'aria-label': 'What to do now' },
    table.status === 'lost' && h('p', { class: 'warning', role: 'alert' }, 'The line dropped. Coming back by itself; your seat is kept.'),
    ui.problem && h('p', { class: 'problem', role: 'alert' }, ui.problem, h('button', { type: 'button', class: 'link', onclick: act.clearProblem }, 'OK')),
    absence && h('p', { class: 'warning' }, absence.text, ' ',
      absence.since && timeSince(absence.since), ' ',
      absence.button && h('button', { type: 'button', 'data-act': absence.button.act, onclick: () => act[absence.button.act]() }, absence.button.label)),
    pauseLine(ctx),
    resultLine(ctx),
    ui.plan ? planner(ctx) : [promptBox(ctx, prompt), cardPanel(ctx)],
    waitingEffects(ctx),
  );
}

function promptBox(ctx, prompt) {
  const { view, act, cards } = ctx;
  const read = prompt.card && cardBy(view, prompt.card);
  return h('div', { class: 'prompt', 'data-key': 'prompt', 'data-mine': String(Boolean(prompt.mine)) },
    h('h2', { role: 'status' }, prompt.title, ' ', prompt.deadline && ctx.timeLeft(prompt.deadline, prompt.heldSince)),
    prompt.detail && h('p', null, prompt.detail),
    read && h('div', { class: 'read' }, rulesText(ctx.facts(read)?.text ?? 'This card prints no text.')),
    prompt.legends && [h('h3', null, `${ctx.nameOf(rivalOf(view.viewer))} plays`), h('ul', { class: 'legend-list' }, prompt.legends.map((legend) =>
      h('li', null, h('button', { type: 'button', class: 'link', onclick: () => act.read(legend.id) }, legend.name),
        cards.get(legend.id)?.text && h('div', { class: 'small' }, rulesText(cards.get(legend.id).text)))))],
    prompt.question && question(ctx, prompt.question),
    prompt.fixer && h('div', { class: 'buttons' }, fixerDice(ctx)),
    prompt.buttons.length > 0 && h('div', { class: 'buttons' }, prompt.buttons.map((button) =>
      h('button', { type: 'button', class: button.main ? 'main' : '', disabled: ctx.table.busy, 'data-command': button.command.type, onclick: () => act.send(button.command) }, button.label))),
    view.undo?.steps > 0 && h('button', { type: 'button', class: 'undo', disabled: ctx.table.busy, 'data-command': 'UNDO', onclick: () => act.send({ type: 'UNDO' }) }, 'Undo your last step'),
  );
}

function fixerDice({ view, table, act }) {
  const { fixer } = view.dice.sides[view.viewer];
  // The table lets the d20 go only when it is the last one.
  return fixer.map((die) => h('button', {
    type: 'button', class: 'main', 'data-command': 'DICE', 'data-die': die.id,
    disabled: table.busy || (die.kind === 'd20' && fixer.length > 1),
    onclick: () => act.send({ type: 'DICE', action: 'roll', die: die.id }),
  }, `Roll the ${die.kind}`));
}

/** Drawn from the question's own words, so that a new card needs no change here. */
function question(ctx, asked) {
  const { act, table, ui } = ctx;
  if (asked.order) return order(ctx, asked);
  return h('div', { class: 'question', 'data-kind': asked.kind },
    asked.many && h('p', null, `The first of ${asked.many} to choose.`),
    // Nothing to choose from: the table's own explanation says why.
    !asked.options.length && h('p', null, ctx.view.said?.at(-1)?.text),
    h('ol', null, asked.options.map((option, index) => h('li', null,
      h('button', { type: 'button', class: 'main', disabled: table.busy, 'data-option': index, onclick: () => act.send({ type: 'ANSWER', question: asked.id, option: index }) },
        `${index + 1}. ${option.label}`),
      option.ref?.kind === 'card' && h('button', { type: 'button', class: `link ${ui.selected === option.ref.handle ? 'selected' : ''}`, onclick: () => act.pick(option.ref.handle) }, 'Read')))),
    asked.pass && h('button', { type: 'button', disabled: table.busy, 'data-option': 'pass', onclick: () => act.send({ type: 'ANSWER', question: asked.id, option: 'pass' }) }, asked.pass),
  );
}

/** `order[i]` is the id of the effect that `options[i]` names. The labels are shown and the ids are sent. */
function order(ctx, asked) {
  const chosen = ctx.ui.order?.question === asked.id ? ctx.ui.order.ids : asked.order;
  const label = (id) => asked.options[asked.order.indexOf(id)]?.label ?? id;
  return h('div', { class: 'question', 'data-kind': 'order' },
    sorter(chosen, label, (ids) => ctx.act.setOrder(asked.id, ids)),
    h('button', { type: 'button', class: 'main', disabled: ctx.table.busy, 'data-command': 'ORDER', onclick: () => ctx.act.send({ type: 'ORDER', question: asked.id, order: chosen }) }, 'In this order'),
  );
}

const sorter = (ids, label, change) => h('ol', { class: 'sorter' }, ids.map((id, index) => h('li', { 'data-key': id },
  h('span', null, label(id)),
  h('button', { type: 'button', disabled: index === 0, 'aria-label': `Move ${label(id)} up`, 'data-up': index, onclick: () => change(ids.with(index, ids[index - 1]).with(index - 1, id)) }, 'Up'))));

/** Effects that wait their turn, for both seats. The player's own can be put in another order while nothing is asked. */
function waitingEffects({ view, nameOf, act, ui }) {
  const waiting = (view.pendingBySeat ?? []).filter(({ entries }) => entries.length);
  if (!waiting.length) return null;
  const standing = view.standing ?? [];
  const byId = new Map(waiting.flatMap(({ entries }) => entries).map((entry) => [entry.id, entry]));
  const line = (entry) => `${entry.name}: ${entry.status}`;
  return h('div', { class: 'effects' },
    h('h3', null, 'Effects waiting'),
    waiting.map(({ seat, entries }) => h('div', null, h('strong', null, nameOf(seat)), h('ol', null, entries.map((entry) => h('li', null, line(entry)))))),
    standing.length > 1 && !view.question && h('div', { 'data-standing': standing.length }, 'Yours, to put in order: ',
      sorter(standing, (id) => line(byId.get(id) ?? { name: id, status: '' }), (ids) => act.send({ type: 'STACK_ORDER', order: ids }))),
  );
}

/** `closed` marks a pause that was declined: it stays in the view, and there is nothing to show for it. */
function pauseLine({ view, nameOf, act, table }) {
  const { pause } = view;
  if (!pause || pause.closed) return null;
  const mine = pause.seat === view.viewer;
  const button = (label, action) => h('button', { type: 'button', disabled: table.busy, 'data-pause': action, onclick: () => act.send({ type: 'PAUSE', action }) }, label);
  return h('div', { class: 'pause', role: 'status' }, ...(pause.since
    ? ['The clock is paused. ', button('Go on', 'resume')]
    : mine
      ? ['You asked for a pause. ', button('Never mind', 'cancel')]
      : [`${nameOf(pause.seat)} asks for a pause. `, button('Agree', 'accept'), button('No', 'decline')]));
}

/** `resultVotes` holds what the rival says the result is. It ends the game only when both say the same. */
function resultLine({ view, nameOf, act, table }) {
  const says = view.resultVotes?.[rivalOf(view.viewer)];
  if (!says || view.phase !== 'playing') return null;
  return h('div', { class: 'pause', role: 'status' }, `${nameOf(rivalOf(view.viewer))} says: ${says === 'draw' ? 'a draw' : `${nameOf(says)} won`}. `,
    h('button', { type: 'button', disabled: table.busy, 'data-agree': says, onclick: () => act.send({ type: 'RESULT', winner: says }) }, 'That is right: end the game'));
}

// --- The chosen card and its moves ---

function cardPanel(ctx) {
  const { view, ui, act, table } = ctx;
  const die = ui.die && ['a', 'b'].flatMap((seat) => view.dice.sides[seat].gig.map((one) => ({ ...one, holder: seat }))).find(({ id }) => id === ui.die);
  const forAll = mayFixByHand(view) && h('div', { class: 'card-panel', 'data-key': 'by-hand' },
    die && h('div', null, h('h3', null, `${die.kind} showing ${die.value}`), byHand(ctx, manualMovesForDie(view, die, die.holder), 'die')),
    h('h3', null, 'By hand, for your side'), byHand(ctx, manualMovesForSeat(view), 'seat'));
  const card = ui.selected && cardBy(view, ui.selected);
  const facts = card ? ctx.facts(card) : ctx.cards.get(ui.reading);
  if (!card && !facts) return forAll;
  const power = card?.zone === 'field' ? powerOf(view, card) : facts?.power;
  const manual = card ? manualMovesFor(view, card) : [];
  return [h('div', { class: 'card-panel', 'data-panel': card?.handle ?? facts.key },
    h('h2', null, facts ? [facts.name, facts.subtitle && h('small', null, ` ${facts.subtitle}`)] : 'A card you cannot see',
      h('button', { type: 'button', class: 'link close', onclick: act.unpick }, 'Close')),
    facts && h('p', { class: 'facts' }, [
      `${facts.color} ${facts.type}`, facts.cost != null && `cost ${facts.cost}`, power != null && `power ${power}`,
      facts.ram != null && `RAM ${facts.ram}`, facts.eddie && 'can be sold', ...facts.tags,
    ].filter(Boolean).join(' · ')),
    facts?.text && h('div', { class: 'rules' }, rulesText(facts.text)),
    facts && !facts.automated && h('p', { class: 'warning' }, 'The table does not carry out this card. Agree with your rival to fix the board by hand (Menu).'),
    card && h('p', { class: 'marks' }, marksOf(ctx, card).join(' · ')),
    card && h('div', { class: 'moves' }, movesFor(view, card, facts).map((move) => h('button', {
      type: 'button',
      class: move.quiet ? 'quiet' : move.why ? 'unlikely' : 'main',
      disabled: table.busy,
      'data-move': move.id,
      'data-likely': String(!move.why),
      onclick: () => act.plan(move, card),
    }, move.label, move.price > 0 && ` (${move.price} €$)`, move.why && h('small', null, move.why)))),
    manual.length > 0 && h('div', null, h('h3', null, 'By hand, with this card'), byHand(ctx, manual, 'card')),
  ), forAll];
}

/** Buttons for manual mode. A command that needs a number gets a field next to it. */
function byHand({ act, table }, moves, where) {
  return h('div', { class: 'by-hand' }, moves.map((move) => {
    if (move.ask === undefined) return h('button', { type: 'button', disabled: table.busy, 'data-hand': move.label, onclick: () => act.send(move.command()) }, move.label);
    return h('form', { onsubmit: (event) => { event.preventDefault(); act.send(move.command(Number(event.target.elements.value.value))); } },
      h('button', { disabled: table.busy, 'data-hand': move.label }, move.label),
      h('input', { name: 'value', type: 'number', value: move.ask, 'aria-label': move.label, 'data-key': `${where}-${move.label}` }));
  }));
}

/** The steps of a move: what it points at, then what pays for it. Nothing is sent before the last one. */
function planner(ctx) {
  const { view, ui, act, table, cardName, nameOf } = ctx;
  const { move, card, target, pay, price } = ui.plan;
  const cancel = h('button', { type: 'button', 'data-cancel': true, onclick: act.cancelPlan }, 'Cancel');
  const what = `${move.label.split(':')[0]}: ${cardName(card.handle)}`;
  if (move.targets && !target) {
    return h('div', { class: 'plan', 'data-step': 'target' }, h('h2', null, what), h('p', null, 'Choose what, here or on the board.'),
      h('div', { class: 'buttons' }, move.targets.map((one) => h('button', {
        type: 'button', class: one.why ? 'unlikely' : 'main', 'data-likely': String(!one.why), 'data-target': one.kind === 'gig' ? `gig-${one.seat}` : one.card, onclick: () => act.target(one),
      }, one.kind === 'gig' ? `${nameOf(one.seat)}'s Gig area` : describe(ctx, one.card), one.why && h('small', null, one.why))), cancel));
  }
  const payers = payersFor(view, view.viewer, card.handle);
  return h('div', { class: 'plan', 'data-step': 'pay' },
    h('h2', null, `${what}${target?.card ? ` on ${cardName(target.card)}` : ''}`),
    h('p', null, `It costs ${price}. You have chosen ${pay.size}.`),
    move.mayCostLess && h('p', null, 'Its own text can make it cheaper. ',
      h('button', { type: 'button', 'data-cheaper': true, disabled: price === 0, onclick: () => act.setPrice(price - 1) }, 'One less'),
      h('button', { type: 'button', disabled: price >= move.price, onclick: () => act.setPrice(price + 1) }, 'One more')),
    h('div', { class: 'payers' }, payers.map((payer, index) => h('button', {
      type: 'button', class: pay.has(payer.handle) ? 'paying' : '', 'aria-pressed': String(pay.has(payer.handle)), 'data-payer': payer.handle, onclick: () => act.togglePay(payer.handle),
    }, payer.zone === 'eddies' ? `Eddie ${index + 1}` : `Legend: ${payer.face ? cardName(payer.handle) : 'face down'}`))),
    h('div', { class: 'buttons' },
      h('button', { type: 'button', class: 'main', 'data-confirm': true, disabled: table.busy || pay.size !== price, onclick: act.commit }, price ? `Pay ${price}` : 'Do it'), cancel));
}

/** Two Units can share a name: their power, whose they are and their Gears tell them apart. */
function describe({ view, cardName }, handle) {
  const card = cardBy(view, handle);
  const power = card.zone === 'field' ? powerOf(view, card) : null;
  const whose = card.controller === view.viewer ? 'your' : 'rival';
  return `${cardName(handle)} (${[whose, power != null && `power ${power}`, card.spent && 'spent'].filter(Boolean).join(', ')})`;
}

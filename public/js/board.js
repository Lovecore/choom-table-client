// The board as this player sees it: the rival above, the Gigs in the middle, the player's own side below.
import { h } from './dom.js';
import { actorOf } from './side.js';
import { stack, tile } from './tiles.js';
import { cardsIn, mayFixByHand, rivalOf, streetCred } from './view.js';

export function board(ctx) {
  const { view } = ctx;
  const me = view.viewer;
  const rival = rivalOf(me);
  if (view.phase === 'waiting' || view.phase === 'abandoned') return h('main', { class: 'board' }, seatBar(ctx, rival), news(ctx), seatBar(ctx, me));
  const shown = cardsIn(view, rival, 'hand').filter((card) => card.face);
  const looking = view.cards.filter((card) => card.zone === 'peek').sort((one, two) => one.x - two.x);
  const resolving = view.cards.filter((card) => card.zone === 'resolving');
  return h('main', { class: 'board' },
    seatBar(ctx, rival),
    shown.length > 0 && row(`${ctx.nameOf(rival)} shows you`, shown.map((card) => tile(ctx, card))),
    backRow(ctx, rival),
    field(ctx, rival),
    h('section', { class: 'middle', 'aria-label': 'Gigs' },
      gigs(ctx, rival),
      attackLine(ctx),
      resolving.length > 0 && row('Being read', resolving.map((card) => tile(ctx, card))),
      looking.length > 0 && row('From the deck, top card first', looking.map((card) => tile(ctx, card))),
      news(ctx),
      gigs(ctx, me),
    ),
    field(ctx, me),
    backRow(ctx, me),
    seatBar(ctx, me),
    hand(ctx),
  );
}

const row = (label, content, extra = '') =>
  h('div', { class: `row ${extra}` }, h('h3', null, label), h('div', { class: 'cards' }, content));

function seatBar({ view, connected, nameOf, ui, act }, seat) {
  const mine = seat === view.viewer;
  const pile = (zone, label) => {
    const count = cardsIn(view, seat, zone).length;
    return h('button', { type: 'button', class: 'pile', disabled: count === 0, 'data-pile': `${seat}-${zone}`, onclick: () => act.openPile(seat, zone) }, `${label} ${count}`);
  };
  const removed = cardsIn(view, seat, 'removed').length > 0;
  return h('header', { class: `seat ${mine ? 'mine' : 'theirs'} ${view.dice.active === seat && view.phase === 'playing' ? 'active' : ''}` },
    h('strong', { class: 'who' }, nameOf(seat), h('small', null, ` (${mine ? 'you, ' : ''}${seat.toUpperCase()} in the log)`)),
    h('span', { class: connected[seat] === false ? 'dot off' : 'dot' }, connected[seat] === false ? 'Away' : 'Here'),
    !mine && h('span', null, `Hand ${cardsIn(view, seat, 'hand').length}`),
    mine
      ? h('button', { type: 'button', class: 'pile', 'data-pile': 'deck', onclick: () => act.openPile(seat, 'deck') }, `Deck ${view.decks[seat].count}`)
      : h('span', null, `Deck ${view.decks[seat].count}`),
    pile('trash', 'Trash'),
    removed && pile('removed', 'Out of the game'),
    view.rope?.[seat] && h('b', { class: 'warning' }, 'Idle last turn: short clock'),
    ui.pile?.seat === seat && openPile({ view, ui, act }),
  );
}

/** What lies in a trash, or what is still in the player's own deck, which the table counts for them. */
function openPile({ view, ui, act }) {
  const { seat, zone } = ui.pile;
  const counted = view.tracker?.remaining ?? {};
  const lines = zone === 'deck'
    ? Object.entries(counted).map(([key, copies]) => h('li', null, `${copies} `, link(act, key)))
    : cardsIn(view, seat, zone).map((card) => h('li', null,
      h('button', { type: 'button', class: 'link', 'data-handle': card.handle, onclick: () => act.pick(card.handle) }, card.face?.name ?? 'Hidden card')));
  return h('div', { class: 'open-pile' },
    h('h3', null, zone === 'deck' ? 'Not seen yet, in no order' : zone === 'trash' ? 'Trash' : 'Out of the game'),
    h('ul', null, lines),
    h('button', { type: 'button', onclick: () => act.openPile(null) }, 'Close'),
  );
}

const link = (act, key) => h('button', { type: 'button', class: 'link', onclick: () => act.read(key) }, act.nameOfKey(key));

function backRow(ctx, seat) {
  const { view, ui, act } = ctx;
  const eddies = cardsIn(view, seat, 'eddies');
  const ready = eddies.filter((card) => !card.spent).length;
  return h('div', { class: 'back-row' },
    row('Legends', cardsIn(view, seat, 'legends').map((card) => stack(ctx, card)), 'legends'),
    row(`Eddies: ${ready} of ${eddies.length} ready`, eddies.map((card) => h('button', {
      type: 'button',
      class: `eddie ${card.spent ? 'spent' : ''} ${ui.plan?.pay?.has(card.handle) ? 'paying' : ''} ${ui.selected === card.handle ? 'selected' : ''}`,
      'data-key': card.handle,
      'data-handle': card.handle,
      'aria-label': `${card.face?.name ?? 'Eddie'}, ${card.spent ? 'spent' : 'ready'}`,
      onclick: () => act.pick(card.handle),
    }, card.face ? card.face.name : '€$')), 'eddies'),
  );
}

function field(ctx, seat) {
  const units = cardsIn(ctx.view, seat, 'field');
  const whose = seat === ctx.view.viewer ? 'Your Units' : "Your rival's Units";
  return row(whose, units.length ? units.map((card) => stack(ctx, card)) : h('p', { class: 'empty' }, 'None'), 'field');
}

function gigs(ctx, seat) {
  const { view, ui, act } = ctx;
  const { gig, fixer } = view.dice.sides[seat];
  const mine = seat === view.viewer;
  const target = { kind: 'gig', seat };
  const byHand = mayFixByHand(view);
  return h('div', { class: `gigs ${mine ? 'mine' : 'theirs'} ${act.canTarget(target) ? 'candidate' : ''}` },
    h('button', { type: 'button', class: 'gig-area', disabled: !act.canTarget(target), 'data-gigs': seat, onclick: () => act.target(target) },
      `${mine ? 'Your' : "Your rival's"} Gigs: ${gig.length}`, h('small', null, `Street Cred ${streetCred(view, seat) ?? 'none'}`)),
    gig.map((die) => h('button', {
      type: 'button',
      class: `die ${ui.die === die.id ? 'selected' : ''} ${die.owner !== seat ? 'stolen' : ''}`,
      'data-key': die.id,
      disabled: !byHand,
      title: die.owner !== seat ? 'Stolen' : '',
      onclick: () => act.pickDie(die.id),
    }, h('small', null, die.kind), String(die.value))),
    h('span', { class: 'fixer' }, fixer.length ? `Fixer: ${fixer.map((die) => die.kind).join(' ')}` : 'Fixer empty'),
  );
}

function attackLine({ view, cardName, nameOf }) {
  const { attack } = view;
  if (!attack) return null;
  const at = attack.target.kind === 'gig' ? `${nameOf(attack.target.seat)}'s Gig area` : cardName(attack.target.card);
  return h('p', { class: 'attack-line' }, `${cardName(attack.attacker)} attacks ${at}`, attack.blocker && `, blocked by ${cardName(attack.blocker)}`);
}

/** The last things that happened. A view says how the board is, and only the log says what changed. */
function news({ table, view }) {
  const lines = [...table.log.values()].filter((entry) => entry.seq > table.firstSeq).slice(-3);
  return h('ol', { class: 'news', 'aria-live': 'polite' }, lines.map((entry) =>
    h('li', { 'data-key': `n${entry.seq}`, class: entry.actor === view.viewer ? 'mine' : 'theirs' }, actorOf(entry), entry.text)));
}

function hand(ctx) {
  const cards = cardsIn(ctx.view, ctx.view.viewer, 'hand');
  return row(`Your hand: ${cards.length}`, cards.map((card) => tile(ctx, card)), 'hand');
}

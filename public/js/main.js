// The page: it holds what the player is doing, listens to the table, and draws both.
import * as api from './api.js';
import { board } from './board.js';
import { readDeck, writeDeck } from './decks.js';
import { dock } from './dock.js';
import { h, morph } from './dom.js';
import { hello, lobby, missedEnd, waiting } from './lobby.js';
import { endingOf, promptFor, resultOf } from './prompt.js';
import { reportDialog, side } from './side.js';
import { isFinished, Table } from './table.js';
import { cardBy, payersFor, rivalOf, turnClockHeldSince } from './view.js';

const POLL_MS = 5000;

/** What this player is doing. The game itself is in `table.view` and nowhere else. */
const ui = { screen: 'loading', name: '', tab: 'log', unread: 0, chatSeen: 0 };
let table = null;
let cards = new Map();
let decks = [];
let pollTimer;
let reported = Promise.resolve(); // The newest result on its way to our server.

// --- Words for a person ---

const clock = (ms) => `${Math.floor(Math.max(0, ms) / 60_000)}:${String(Math.floor(Math.max(0, ms) / 1000) % 60).padStart(2, '0')}`;
/** How long until a deadline, on the table's clock. `held` is since when it stands still. */
const timeLeft = (until, held) => h('time', null, held ? `${clock(until - held)} (stopped)` : clock(until - table.now()));
const timeSince = (then) => h('time', null, clock(table.now() - then));
const nameOf = (seat) => table.view.names[seat];
const nameOfKey = (key) => {
  const card = cards.get(key);
  return card ? (card.subtitle ? `${card.name}: ${card.subtitle}` : card.name) : key;
};
const facts = (card) => cards.get(card.face?.id);
function cardName(handle) {
  const card = cardBy(table.view, handle);
  return card?.face ? card.face.name : card?.back === 'legend' ? 'a face-down Legend' : 'a hidden card';
}

// --- What the player can do ---

const sameTarget = (one, two) => one.kind === two.kind && one.card === two.card && one.seat === two.seat;

const act = {
  nameOfKey,

  async hello({ name, oldEnough, understood }) {
    await trying(async () => {
      ({ name: ui.name } = await api.hello({ name: name.value, oldEnough: oldEnough.checked, understood: understood.checked }));
      ui.screen = 'lobby';
    });
  },
  chooseDeck(name) {
    // Start a list of one's own from the deck that was chosen before.
    const before = decks.find((deck) => deck.name === ui.deck);
    if (name === 'own' && before) ui.list = writeDeck(before, cards);
    ui.deck = name;
    draw();
  },
  async seek({ deck: choice, list, code, sideboard, roundTime, region }) {
    await trying(async () => {
      let deck = decks.find(({ name }) => name === choice.value);
      if (!deck) {
        const read = readDeck((ui.list = list.value), 'My own list', cards);
        if (read.problems.length) throw new api.ApiProblem('Some lines are not cards.', 400, { problems: read.problems });
        deck = read.deck;
      }
      if (ui.mode === 'cross-play') return enter(await api.seek({ deck, region: (ui.region = region.value) }));
      const flags = { roundTime: roundTime.checked, ...(sideboard.value && { sideboard: sideboard.value }) };
      enter(await api.seek({ deck, code: code.value, flags }));
    });
  },
  stopWaiting: () => act.again(),
  forget: () => trying(async () => {
    await api.forgetMe();
    ui.screen = 'hello';
  }),
  /** Back to the lobby: the server says what is in it. */
  again: () => trying(async () => {
    await reported;
    await api.leaveGame();
    standUp();
    enter(await api.game());
  }),

  /** One command. What the table refuses, it says in words for the player. */
  async send(command) {
    ui.problem = null;
    ui.sure = null;
    try {
      await table.send(command);
    } catch (error) {
      ui.problem = error.message;
    }
    draw();
  },
  async say(line) {
    ui.chatProblem = null;
    try {
      await table.say(line);
    } catch (error) {
      ui.chatProblem = error.message;
      if (error.message === 'Preset messages only') ui.presetsOnly = true;
    }
    draw();
  },
  sayTyped(input) {
    const text = input.value.trim();
    if (!text) return;
    input.value = '';
    act.say({ text });
  },

  // A card, and the steps of a move with it.
  pick(handle) {
    const target = { kind: 'card', card: handle };
    if (act.canTarget(target)) return act.target(target);
    if (ui.plan?.pay && payersFor(table.view, table.seat, ui.plan.card.handle).some((card) => card.handle === handle)) return act.togglePay(handle);
    ui.selected = ui.selected === handle ? null : handle;
    ui.reading = ui.die = ui.plan = null;
    draw();
  },
  read(key) {
    ui.reading = key;
    ui.selected = ui.plan = null;
    ui.paneOpen = false;
    draw();
  },
  unpick() {
    ui.selected = ui.reading = null;
    draw();
  },
  pickDie(id) {
    ui.die = ui.die === id ? null : id;
    ui.selected = ui.reading = null;
    draw();
  },
  plan(move, card) {
    ui.problem = null;
    ui.plan = { move, card };
    act.nextStep();
  },
  canTarget: (target) => Boolean(ui.plan?.move.targets && !ui.plan.target && ui.plan.move.targets.some((one) => sameTarget(one, target))),
  target(target) {
    if (!act.canTarget(target)) return;
    ui.plan.target = ui.plan.move.targets.find((one) => sameTarget(one, target));
    act.nextStep();
  },
  /** A move with nothing left to choose goes out at once. */
  nextStep() {
    const { plan } = ui;
    if (plan.move.targets && !plan.target) return draw();
    // A move without a price is sent as it is too: the table says why it cannot be played.
    if (!plan.move.price) return act.commit();
    act.setPrice(plan.move.price);
  },
  /** Chooses the cards that pay, for the player to change. */
  setPrice(price) {
    const payers = payersFor(table.view, table.seat, ui.plan.card.handle);
    ui.plan.price = price;
    ui.plan.pay = new Set(payers.slice(0, price).map((card) => card.handle));
    draw();
  },
  togglePay(handle) {
    const { pay } = ui.plan;
    if (!pay.delete(handle)) pay.add(handle);
    draw();
  },
  cancelPlan() {
    ui.plan = null;
    draw();
  },
  async commit() {
    const { move, target, pay } = ui.plan;
    ui.plan = null;
    await act.send(move.command({ target, payWith: [...(pay ?? [])] }));
    if (!ui.problem) ui.selected = null;
    draw();
  },
  setOrder(question, ids) {
    ui.order = { question, ids };
    draw();
  },

  openPile(seat, zone) {
    ui.pile = seat && !(ui.pile?.seat === seat && ui.pile.zone === zone) ? { seat, zone } : null;
    draw();
  },
  openTab(tab) {
    ui.tab = tab;
    ui.paneOpen = true;
    draw();
  },
  closePane() {
    ui.paneOpen = false;
    draw();
  },
  clearProblem() {
    ui.problem = null;
    draw();
  },
  askSure(what) {
    ui.sure = what;
    draw();
  },
  toggleMute() {
    ui.muted = !ui.muted;
    draw();
  },
  claimAbsent: () => table.claimAbsent(),
  closeSetup: () => table.closeSetup(),
  /** Leaving gives nothing up by itself, and the rival would have to wait. So a running game is conceded first. */
  async leave() {
    if (table.view.phase === 'playing' || table.view.phase === 'mulligan') await table.send({ type: 'CONCEDE' }).catch(() => {});
    standUp({ leave: true });
    await act.again();
  },

  /** `about`: the rival (a report), or the result (a dispute). */
  openReport(about = 'rival') {
    ui.reporting = 'open';
    ui.reportAbout = about;
    ui.reportProblem = null;
    ui.paneOpen = false;
    draw();
  },
  closeReport() {
    ui.reporting = null;
    draw();
  },
  async sendReport(report) {
    try {
      const disputes = ui.reportAbout === 'result';
      if (disputes) await reported; // Else this page's own word on the result could arrive after the dispute.
      const { passedOn } = await (disputes ? api.dispute : api.report)({ ...report, matchId: ui.matchId });
      ui.reporting = 'sent';
      ui.reportAnswer = passedOn ? (disputes ? 'Sent. The staff of choom.gg look at the game and decide.' : 'Sent. The staff of choom.gg read it.') : 'Noted. This is the sandbox, so it went to this server and no further.';
    } catch (error) {
      ui.reportProblem = error.message;
    }
    draw();
  },
};

/** Runs a call to our own server, and shows what went wrong where the player is looking. */
async function trying(work) {
  ui.problem = ui.problems = ui.retryAt = null;
  ui.working = true;
  draw();
  try {
    await work();
  } catch (error) {
    ui.problem = error.message;
    ui.problems = (error.problems ?? []).map(wordProblem);
    ui.retryAt = error.retryAt;
    if (error.status === 401) ui.screen = 'hello';
  }
  ui.working = false;
  draw();
}

const wordProblem = (problem) =>
  typeof problem === 'string' ? problem : `${DECK_OF[problem.seat] ?? 'Your deck'}: ${problem.detail ?? problem.code}`;
const DECK_OF = { a: 'The deck of the player who opened the game', b: 'The deck of the player who joined' };

// --- From screen to screen ---

/** Goes where the server says this player is: also after a reload in the middle of a game. */
function enter(answer) {
  clearTimeout(pollTimer);
  Object.assign(ui, {
    name: answer.name ?? ui.name, mode: answer.mode ?? ui.mode, games: answer.games ?? ui.games, notice: answer.notice,
    code: answer.code, matchId: answer.matchId, seat: answer.seat, rivalName: answer.rival, problems: answer.problems?.map(wordProblem),
    found: answer.found, testing: answer.testing, since: answer.waitedMs === undefined ? null : Date.now() - answer.waitedMs,
  });
  if (answer.state === 'stranger') ui.screen = 'hello';
  else if (answer.state === 'none') toLobby();
  else if (answer.state === 'waiting') {
    ui.screen = 'waiting';
    pollTimer = setTimeout(poll, POLL_MS);
  } else if (answer.state === 'over') {
    ui.screen = 'missed';
    ui.ending = answer.ending ?? [];
  } else sitDown();
}

async function poll() {
  try {
    enter(await api.game());
  } catch {
    pollTimer = setTimeout(poll, POLL_MS);
  }
  draw();
}

/** Lets go of the table first, so that its last event does not bring the player back to it. */
function standUp(options) {
  const left = table;
  table = null;
  left?.stop(options);
}

function toLobby() {
  standUp();
  clearTimeout(pollTimer);
  Object.assign(ui, { screen: 'lobby', deck: ui.deck ?? decks[0]?.name, plan: null, selected: null, reading: null, die: null, pile: null, muted: false, presetsOnly: false, paneOpen: false, tab: 'log', unread: 0, chatSeen: 0, sure: null });
}

function sitDown() {
  ui.screen = 'table';
  const mine = new Table({ getTable: api.getTable });
  table = mine;
  let behaviour = null;
  let told = false;
  table.addEventListener('change', () => {
    if (table !== mine) return;
    if (isFinished(table.view) && !told) {
      // In the sandbox this page is the only one that tells our server.
      told = true;
      reported = api.result({ matchId: ui.matchId, result: resultOf(table.view) }).catch(() => {});
    }
    if (table.behaviour && table.behaviour !== behaviour) {
      // Another build of the rules may have brought new cards and new text.
      behaviour = table.behaviour;
      api.cards(behaviour).then((file) => { cards = file; draw(); }, () => {});
    }
    // Closed without a result that we saw: the server knows how it ended.
    if (table.status === 'over' && !isFinished(table.view)) return poll();
    draw();
  });
  table.addEventListener('problem', ({ detail }) => {
    ui.problem = detail;
    draw();
  });
  table.start();
}

// --- Drawing ---

let drawing = false;
/** Views come in bursts, so the page is drawn once a frame, from the last one. */
function draw() {
  if (drawing) return;
  drawing = true;
  requestAnimationFrame(() => {
    drawing = false;
    morph(document.getElementById('app'), h('div', { id: 'app' }, screen()));
    document.title = title();
  });
}

/** The tab is often behind another one: its name says when the player is needed. */
function title() {
  const name = 'Table client';
  if (ui.screen === 'waiting') return ui.found ? `Found a game - ${name}` : `Searching - ${name}`;
  if (!table?.view || isFinished(table.view)) return name;
  return promptFor(table.view, { nameOf, cardName, now: table.now() }).mine ? `Your move - ${name}` : name;
}

function screen() {
  const ctx = { ui, act, decks };
  if (ui.screen === 'loading') return h('p', { class: 'sheet' }, ui.problem ?? 'One moment');
  if (ui.screen === 'hello') return hello(ctx);
  if (ui.screen === 'lobby') return lobby(ctx);
  if (ui.screen === 'waiting') return waiting({ ...ctx, ui: { ...ui, waited: ui.since && clock(Date.now() - ui.since) } });
  if (ui.screen === 'missed') return [missedEnd(ctx), reportDialog({ ...ctx, rivalName: ui.rivalName })];
  if (!table?.view) return h('p', { class: 'sheet' }, 'Sitting down at the table');
  forgetWhatIsGone();
  return tableScreen({ ...ctx, table, view: table.view, connected: table.connected, cards, facts, nameOf, cardName, timeLeft, timeSince, rivalName: nameOf(rivalOf(table.seat)) });
}

function tableScreen(ctx) {
  const { view } = ctx;
  const over = isFinished(view);
  return h('div', { class: 'table', 'data-phase': view.phase, 'data-turn': view.dice.turn, 'data-seat': view.viewer },
    h('header', { class: 'top' },
      h('span', null, 'Fan-made and unofficial. This game runs on choom.gg.'),
      view.phase === 'playing' && h('span', { class: view.dice.active === view.viewer ? 'turn mine' : 'turn' }, `Turn ${view.dice.turn} `,
        view.clock && timeLeft(view.clock.endsAt, turnClockHeldSince(view))),
      view.roundClock?.endsAt && !view.timeCall && !over && h('span', null, 'Round ', timeLeft(view.roundClock.endsAt)),
      view.timeCall && !over && h('b', { class: 'warning' }, 'Time is called: this turn, then one each ', view.timeCall.deadline && timeLeft(view.timeCall.deadline)),
      view.overtime && !over && h('b', { class: 'warning' }, 'Overtime: 7 Gigs win at once')),
    board(ctx),
    h('div', { class: 'right' }, over ? ending(ctx) : dock(ctx), side(ctx)),
    reportDialog(ctx));
}

function ending(ctx) {
  const { title, detail } = endingOf(ctx.view, nameOf);
  return h('section', { class: 'dock ending', 'data-outcome': ctx.view.outcome?.winner ?? ctx.view.phase },
    h('h2', { role: 'status' }, title), h('p', null, detail),
    h('div', { class: 'buttons' },
      h('button', { type: 'button', class: 'main', 'data-act': 'again', onclick: act.again }, 'Back to the lobby'),
      h('button', { type: 'button', 'data-act': 'report', onclick: () => act.openReport() }, `Report ${ctx.rivalName}`),
      // Only a result the table recorded can be disputed. For the 48 hours after the game your server would read
      // `disputableUntil`; here, in its first minute, the table itself has just said so.
      ctx.view.outcome?.called && h('button', { type: 'button', 'data-act': 'dispute', onclick: () => act.openReport('result') }, 'Dispute the result')));
}

/** Lets go of a chosen card or a half-made move that the newest view has overtaken. */
function forgetWhatIsGone() {
  const { view } = table;
  if (ui.selected && !cardBy(view, ui.selected)) ui.selected = null;
  if (ui.plan && (!cardBy(view, ui.plan.card.handle) || view.question || isFinished(view))) ui.plan = null;
  const lines = table.chat.filter((line) => line.seat !== table.seat && !ui.muted).length;
  const looking = ui.tab === 'chat' && (ui.paneOpen || matchMedia('(min-width: 900px)').matches);
  if (looking) ui.chatSeen = lines;
  ui.unread = Math.max(0, lines - ui.chatSeen);
}

// Time passes without a word from the table: a clock runs down, and a claim on an absent rival becomes possible.
setInterval(() => (table?.view || ui.screen === 'waiting') && draw(), 1000);

// A page that was asleep, or a network that came back, may have missed something without the socket saying so.
addEventListener('online', () => table?.sync());
document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && table?.sync());

// --- Start ---

/** Asks until our server answers. It may have only just started, or wait for choom.gg itself. */
async function begin() {
  try {
    if (!cards.size) [cards, decks] = await Promise.all([api.cards(), fetch('decks.json').then((file) => file.json())]);
    const answer = await api.game();
    ui.problem = null;
    enter(answer);
  } catch (error) {
    ui.problem = error.message;
    setTimeout(begin, POLL_MS);
  }
  draw();
}

begin();

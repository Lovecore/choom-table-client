// Beside the board: the log, the chat and the menu.
import { h } from './dom.js';
import { rivalOf } from './view.js';

/** The ready-made lines. Sent by id, and the table writes the words. */
const QUICK = [
  ['gl', 'Good luck, choom'], ['think-choom', 'Thinking, choom...'], ['hang-on', 'Hang on...'], ['your-turn', 'Your move'],
  ['nice', 'Preem play'], ['gg', 'GG, choom'], ['wp', 'Nova'],
];

const TABS = [['log', 'Log'], ['chat', 'Chat'], ['menu', 'Menu']];

/** On a wide screen the pane is always there; on a phone `ui.paneOpen` brings it over the board. */
export function side(ctx) {
  const { ui, act } = ctx;
  const unread = ui.unread > 0 ? ` (${ui.unread})` : '';
  return h('aside', { class: `side ${ui.paneOpen ? 'open' : ''}` },
    h('nav', { class: 'tabs' }, TABS.map(([id, label]) => h('button', {
      type: 'button', class: ui.tab === id ? 'selected' : '', 'data-tab': id, onclick: () => act.openTab(id),
    }, label, id === 'chat' && unread)),
      ui.paneOpen && h('button', { type: 'button', class: 'close-pane', 'data-tab': 'close', onclick: act.closePane }, 'Back to the board')),
    h('div', { class: 'pane', 'data-key': ui.tab }, { log, chat, menu }[ui.tab](ctx)),
  );
}

/** The log's own words name the seats A and B, so a line says who did it in the same way, unless its words do already. */
export function actorOf({ actor, text }) {
  const letter = actor?.toUpperCase();
  return h('b', null, letter && !text.startsWith(`${letter} `) && letter);
}

function log({ table, view, act }) {
  const entries = [...table.log.values()].sort((one, two) => two.seq - one.seq);
  const undone = new Set(entries.map((entry) => entry.undid).filter(Boolean));
  const said = view.said ?? [];
  return h('ol', { class: 'log' }, entries.map((entry) => h('li', {
    'data-key': `l${entry.seq}`,
    class: `${entry.actor === view.viewer ? 'mine' : 'theirs'} ${undone.has(entry.seq) ? 'undone' : ''} ${entry.kind === 'turn' ? 'turn' : ''}`,
  },
    actorOf(entry), entry.card ? h('button', { type: 'button', class: 'link', onclick: () => act.read(entry.card.id) }, entry.text) : entry.text,
    said.filter(({ seq }) => seq === entry.seq).map(({ text }) => h('small', null, text)))));
}

/** The chat is for the two people playing: it is shown and never stored. Muting happens here, in the client. */
function chat({ table, view, ui, act, nameOf }) {
  const rival = rivalOf(view.viewer);
  const lines = table.chat.filter((line) => !(ui.muted && line.seat === rival));
  return h('div', { class: 'chat' },
    h('ol', { 'aria-live': 'polite' }, lines.map((line) => h('li', { 'data-key': line.id, class: line.seat === view.viewer ? 'mine' : 'theirs' },
      h('strong', null, line.name ?? nameOf(line.seat)), ` ${line.text}`))),
    ui.muted && h('p', { class: 'warning' }, `You have muted ${nameOf(rival)}.`),
    ui.chatProblem && h('p', { class: 'problem', role: 'alert' }, ui.chatProblem),
    h('div', { class: 'quick' }, QUICK.map(([id, words]) => h('button', { type: 'button', 'data-quick': id, onclick: () => act.say({ quick: id }) }, words))),
    // A live match may allow only the ready-made lines. The table says so when somebody types.
    !ui.presetsOnly && h('form', { onsubmit: (event) => { event.preventDefault(); act.sayTyped(event.target.elements.text); } },
      h('input', { name: 'text', maxlength: 500, autocomplete: 'off', 'aria-label': 'Say something', 'data-key': 'chat-text' }),
      h('button', { type: 'submit' }, 'Send')),
    h('div', { class: 'buttons' },
      h('button', { type: 'button', 'data-act': 'mute', onclick: act.toggleMute }, ui.muted ? 'Unmute' : `Mute ${nameOf(rival)}`),
      h('button', { type: 'button', 'data-act': 'report', onclick: () => act.openReport() }, 'Report')),
  );
}

function menu(ctx) {
  const { view, ui, act, nameOf, table } = ctx;
  const me = view.viewer;
  const them = nameOf(rivalOf(me));
  const playing = view.phase === 'playing';
  // On a phone the pane lies over the board, and what a command does is seen there.
  const go = (command) => { act.closePane(); act.send(command); };
  const send = (label, command, more) => h('button', { type: 'button', disabled: table.busy, 'data-command': command.type, 'data-action': command.action ?? command.winner ?? null, onclick: () => go(command), ...more }, label);
  return h('div', { class: 'menu' },
    playing && h('section', null, h('h3', null, 'The clock'),
      send('Ask for a pause', { type: 'PAUSE', action: 'ask' }, { disabled: Boolean(view.pause && !view.pause.closed) || table.busy })),
    playing && h('section', null, h('h3', null, 'Your hand and arrows'),
      send('Show your whole hand', { type: 'REVEAL_HAND' }), send('Hide it again', { type: 'HIDE_HAND' }), send('Clear your arrows', { type: 'CLEAR_ARROWS' })),
    playing && h('section', null, h('h3', null, 'When the table cannot do it'),
      h('p', null, `${them} has to agree.`),
      send('Fix the board by hand', { type: 'TABLE_MANUAL', action: 'ask' }, { disabled: Boolean(view.manual) || table.busy })),
    playing && h('section', null, h('h3', null, 'Agree on a result'),
      h('p', null, 'It counts once both of you say the same. The table calls a normal win by itself.'),
      send('I won', { type: 'RESULT', winner: me }), send(`${them} won`, { type: 'RESULT', winner: rivalOf(me) }), send('A draw', { type: 'RESULT', winner: 'draw' })),
    view.phase === 'waiting' && !view.rollOff?.a && !view.rollOff?.b && h('section', null, h('h3', null, 'Trying the sandbox'),
      h('p', null, 'The table takes no other deck yet. This only tries the question out.'),
      send('Ask to change deck', { type: 'DECK_CHANGE', action: 'ask' })),
    h('section', null, h('h3', null, 'The end'),
      (playing || view.phase === 'mulligan') && confirmed(ctx, 'concede', 'Concede', 'Concede the game', () => go({ type: 'CONCEDE' })),
      confirmed(ctx, 'leave', 'Leave the table', playing || view.phase === 'mulligan' ? 'Concede and leave' : 'Leave', act.leave)),
    h('section', null, h('h3', null, them),
      h('button', { type: 'button', onclick: act.toggleMute }, ui.muted ? 'Unmute their chat' : 'Mute their chat'),
      h('button', { type: 'button', 'data-act': 'report', onclick: () => act.openReport() }, 'Report this player')),
    h('section', { class: 'about' }, h('h3', null, 'About this table'),
      h('p', null, `Table ${view.id}. Ruleset ${view.ruleset}, behaviour ${table.behaviour ?? 'unknown'}. Quote these when you report a problem.`),
      h('button', { type: 'button', 'data-act': 'sync', onclick: () => table.sync() }, 'Fetch the board again')),
  );
}

/** Two presses for what cannot be taken back. */
function confirmed({ ui, act, table }, id, label, sure, run) {
  if (ui.sure !== id) return h('button', { type: 'button', 'data-ask': id, onclick: () => act.askSure(id) }, label);
  return h('span', { class: 'buttons' },
    h('button', { type: 'button', class: 'danger', disabled: table.busy, 'data-sure': id, onclick: run }, sure),
    h('button', { type: 'button', onclick: () => act.askSure(null) }, 'No'));
}

const REASONS = [['abusive_chat', 'Abusive chat'], ['cheating', 'Cheating'], ['stalling', 'Playing slowly on purpose'], ['other', 'Something else']];

/** Works during the game and after it. The chat is not sent along: the table has it. */
export function reportDialog({ ui, act, rivalName }) {
  if (!ui.reporting) return null;
  const disputes = ui.reportAbout === 'result';
  return h('div', { class: 'dialog', role: 'dialog', 'aria-label': disputes ? 'Dispute the result' : 'Report', 'data-key': 'report' },
    ui.reporting === 'sent'
      ? [h('p', null, ui.reportAnswer), h('button', { type: 'button', class: 'main', onclick: act.closeReport }, 'Close')]
      : h('form', { onsubmit: (event) => { event.preventDefault(); act.sendReport(Object.fromEntries(new FormData(event.target))); } },
        h('h2', null, disputes ? 'Dispute the result' : `Report ${rivalName}`),
        !disputes && REASONS.map(([id, words], index) => h('label', null, h('input', { type: 'radio', name: 'reason', value: id, required: true, checked: index === 0 }), ` ${words}`)),
        disputes
          ? h('label', null, 'What did the table get wrong?', h('textarea', { name: 'details', minlength: 10, maxlength: 1000, rows: 3, required: true }))
          : h('label', null, 'What happened? (optional)', h('textarea', { name: 'details', maxlength: 500, rows: 3 })),
        ui.reportProblem && h('p', { class: 'problem', role: 'alert' }, ui.reportProblem),
        h('div', { class: 'buttons' }, h('button', { type: 'submit', class: 'main' }, 'Send'), h('button', { type: 'button', onclick: act.closeReport }, 'Cancel'))),
  );
}

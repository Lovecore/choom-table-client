// The screens before the table: who you are, which deck, and waiting for the other player.
import { h } from './dom.js';

const PRIVACY_URL = 'https://choom.gg/privacy#other-simulators';

const REGIONS = [
  ['', 'I would rather not say'], ['wnam', 'North America, west'], ['enam', 'North America, east'], ['sam', 'South America'],
  ['weur', 'Western Europe'], ['eeur', 'Eastern Europe'], ['apac', 'Asia-Pacific'], ['oc', 'Oceania'], ['afr', 'Africa'], ['me', 'Middle East'],
];

/** Shown once, before a player's first game. Both terms texts say what has to be in it. */
export function hello({ ui, act }) {
  return h('form', { class: 'sheet', onsubmit: (event) => { event.preventDefault(); act.hello(event.target.elements); } },
    h('h1', null, 'Before your first game'),
    h('p', null, 'This is a fan-made, unofficial client for the Cyberpunk Trading Card Game. CD PROJEKT RED and WeirdCo did not make it and do not endorse it.'),
    h('ul', null,
      h('li', null, 'Your games are played on choom.gg’s table, which decides every game. The other player may be using other software.'),
      h('li', null, 'choom.gg receives and keeps: a random id for you, the name you type here, your decks, your games and their results, your chat (90 days, longer only while a report about that game is open), reports and disputes.'),
      h('li', null, 'The other player sees your name and keeps a replay with it.'),
      h('li', null, 'This server keeps your name, that random id and your last games: who you played and how it ended. It keeps no chat. "Forget me" removes them.'),
      h('li', null, h('a', { href: PRIVACY_URL, target: '_blank', rel: 'noreferrer' }, 'choom.gg’s privacy policy')),
    ),
    h('label', null, 'The name other players see', h('input', { name: 'name', maxlength: 24, required: true, autocomplete: 'nickname' })),
    h('label', { class: 'tick' }, h('input', { type: 'checkbox', name: 'oldEnough', required: true }), ' I am at least 13, or older where the law here asks for more.'),
    h('label', { class: 'tick' }, h('input', { type: 'checkbox', name: 'understood', required: true }), ' I have read this, and I play for myself: no computer plays or advises me.'),
    ui.problem && h('p', { class: 'problem', role: 'alert' }, ui.problem),
    h('button', { type: 'submit', class: 'main' }, 'Go on'),
  );
}

export function lobby(ctx) {
  const { ui, act, decks } = ctx;
  const custom = ui.deck === 'own';
  return h('form', { class: 'sheet', onsubmit: (event) => { event.preventDefault(); act.seek(event.target.elements); } },
    h('h1', null, `Hello, ${ui.name}`),
    ui.notice && h('p', { class: 'warning', role: 'status' }, ui.notice.text, ...retry(ui.notice.retryAt)),
    h('label', null, 'Your deck', h('select', { name: 'deck', onchange: (event) => act.chooseDeck(event.target.value) },
      decks.map(({ name }) => h('option', { value: name, selected: ui.deck === name }, name)),
      h('option', { value: 'own', selected: custom }, 'My own list'))),
    custom && h('label', null, 'One card a line: "3 Mantis Blades", "Goro Takemura: Hands Unclean". 3 Legends.',
      h('textarea', { name: 'list', rows: 14, 'data-key': 'list', spellcheck: 'false' }, ui.list)),
    ui.mode === 'sandbox' ? sandboxFields() : crossPlayFields(ui),
    ui.problem && h('p', { class: 'problem', role: 'alert' }, ui.problem, ...retry(ui.retryAt)),
    ui.problems?.length > 0 && h('ul', { class: 'problem' }, ui.problems.map((problem) => h('li', null, problem))),
    h('div', { class: 'buttons' },
      h('button', { type: 'submit', class: 'main', disabled: ui.working }, ui.mode === 'sandbox' ? 'Play' : 'Find a game'),
      h('button', { type: 'button', 'data-act': 'forget', onclick: act.forget }, 'Forget me')),
    lastGames(ctx),
  );
}

const time = (then) => new Date(then).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const retry = (at) => (at && new Date(at) > Date.now() ? [` You can search again at ${time(at)}.`] : []);

const sandboxFields = () => [
  h('label', null, 'The code of the game to join. Leave it empty to open one yourself.',
    h('input', { name: 'code', maxlength: 10, autocomplete: 'off', autocapitalize: 'characters' })),
  h('details', null, h('summary', null, 'Sandbox options, for a game you open'),
    h('label', null, 'A deck counts as having a sideboard: ', h('select', { name: 'sideboard' },
      h('option', { value: '' }, 'neither'), h('option', { value: 'a' }, 'mine'), h('option', { value: 'b' }, 'the other one'))),
    h('label', { class: 'tick' }, h('input', { type: 'checkbox', name: 'roundTime', checked: true }), ' The round ends after 30 minutes')),
];

const crossPlayFields = (ui) => h('label', null, 'Where you are, so that the table is near',
  h('select', { name: 'region' }, REGIONS.map(([id, words]) => h('option', { value: id, selected: ui.region === id }, words))));

function lastGames({ ui }) {
  if (!ui.games?.length) return null;
  return h('section', null, h('h3', null, 'Your last games'),
    h('ul', null, ui.games.map(({ matchId, rival, result }) => h('li', { 'data-key': matchId }, `${rival}: ${result ?? 'still going'}`))));
}

export function waiting({ ui, act }) {
  const stop = h('button', { type: 'button', onclick: act.stopWaiting }, ui.mode === 'sandbox' ? 'Stop waiting' : 'Stop searching');
  if (ui.found) return h('section', { class: 'sheet' }, h('h1', null, `You play ${ui.rivalName}`), h('p', null, 'The table is being set up.'));
  if (ui.mode === 'cross-play') {
    return h('section', { class: 'sheet' },
      h('h1', null, 'Looking for somebody to play'),
      h('p', { class: 'code' }, ui.waited),
      ui.testing && h('p', null, 'Cross-play is being tested: you can meet only our own players, our testers and the staff of choom.gg.'),
      h('p', null, 'Stay on this page. If you are not here when the game begins, your next search has to wait.'),
      stop);
  }
  return h('section', { class: 'sheet' },
    h('h1', null, 'Waiting for the other player'),
    h('p', null, 'Give them this code. They open this page and type it in.'),
    h('p', { class: 'code' }, ui.code),
    ui.problems?.length > 0 && h('ul', { class: 'problem' }, ui.problems.map((problem) => h('li', null, problem))),
    stop,
  );
}

/** For a player who comes back after the end: the room is closed, and only its public log is left. */
export function missedEnd({ ui, act }) {
  return h('section', { class: 'sheet' },
    h('h1', null, 'That game is over'),
    ui.ending.length ? h('ol', null, ui.ending.map((text) => h('li', null, text))) : h('p', null, 'It ended while this page was away, so we did not see how.'),
    h('p', null, `You played ${ui.rivalName}${ui.seat ? `, from seat ${ui.seat.toUpperCase()}` : ''}.`),
    h('div', { class: 'buttons' },
      h('button', { type: 'button', class: 'main', 'data-act': 'again', onclick: act.again }, 'Back to the lobby'),
      h('button', { type: 'button', 'data-act': 'report', onclick: () => act.openReport() }, `Report ${ui.rivalName}`)),
  );
}

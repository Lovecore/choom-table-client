// Where a player's `table` comes from in cross-play: a search on choom.gg, for whoever is looking for a game.
//
// The same five functions as `sandbox.mjs`. One loop asks choom.gg how ALL our players are going, and everything else in
// here reads what it brought. Nothing about a search or a match is saved: after a restart the next answer has them all.
import { config, readKey } from './config.mjs';
import { beingDeleted, byRef, gameOf, keepResult, noteMatch, removePlayer, save, settle, unsettled } from './players.mjs';
import { Problem } from './problem.mjs';

// A searching page we have not heard from. Its search has to stop, or the player is matched while nobody is there, and has
// to wait before the next one. Not shorter than this: a browser slows the timers of a hidden page to one a minute.
const SILENT_MS = 75_000;
const SLOW_MS = 15_000;
const ASK_AGAIN_MS = 600_000; // A result that is not there yet, or that the staff of choom.gg are looking at.
const TOO_OLD_MS = 7 * 86_400_000; // Nobody waits for the result of a game this old.

/** What a player reads when choom.gg says no. A code that is missing here is new, or our own mistake. */
const WORDS = {
  bad_name: 'That name cannot be shown to other players. Choose another one.',
  deck_refused: 'The table cannot deal this deck.',
  deck_illegal: 'This deck is not legal in constructed today.',
  suspended: 'choom.gg has suspended you from cross-play. Write to us if you think that is wrong.',
  in_game: 'Your last game has only just ended. Try again in a moment.',
  cooldown: 'You left a match waiting, so the next search has to wait a little.',
  stopped: 'Cross-play is paused for all our players for a few minutes.',
  searching_cap: 'Too many of our players are searching just now. Try again in a minute.',
  games_cap: 'Our players have had all their cross-play games for today.',
  new_player_cap: 'We cannot add more new cross-play players today.',
  report_cap: 'That is a lot of reports in one hour. Try again later.',
  not_disputable: 'This result cannot be disputed: the players settled it, the staff of choom.gg have decided, or it is more than 48 hours ago.',
  bad_dispute: 'Say what went wrong, in 10 to 1000 characters.',
  dispute_cap: 'Too many disputes were sent today. Try again tomorrow.',
  unknown_match: 'We cannot find that game.',
  bad_match: 'We cannot find that game.',
  unknown_player: 'We cannot find that game.',
  rate_limited: 'Too busy. Try again in a moment.',
  table_paused: 'choom.gg has paused new games. Try again later.',
  closed: 'Cross-play is closed at the moment.',
  expired: 'Nobody was found in 15 minutes. Search again if you still want a game.',
  no_table: 'The table could not be set up. Search again.',
  unavailable: 'choom.gg does not answer. Try again in a moment.',
};
/** Nothing a player can do about these: one of us has to look at the dashboard. */
const FOR_US = new Set(['no_key', 'key_refused', 'partner_off', 'terms']);
const wordsFor = (code) => WORDS[code] ?? 'Cross-play is not working at the moment.';

async function call(method, path, body) {
  let response;
  let answer;
  try {
    response = await fetch(config.crossPlayUrl + path, {
      method,
      signal: AbortSignal.timeout(10_000),
      headers: { authorization: `Bearer ${readKey()}`, ...(body && { 'content-type': 'application/json' }) },
      body: body && JSON.stringify(body),
    });
    answer = await response.json();
  } catch {
    throw refusal(503, { error: 'unavailable' });
  }
  if (!response.ok) throw refusal(response.status, answer);
  return answer;
}

function refusal(status, { error: code, reason, problems, retryAt }) {
  if (FOR_US.has(code)) console.error(`Look at the dashboard: ${code}${reason ? ` (${reason})` : ''}`);
  else if (!WORDS[code]) console.error(`choom.gg answered something new: ${status} ${code}`);
  // A 401 is about our key. Passed on as it is, the page would think that its own player is unknown.
  const problem = new Problem(wordsFor(code), { status: FOR_US.has(code) ? 503 : status, problems, retryAt });
  return Object.assign(problem, { code });
}

// --- What choom.gg last told us ---

let live = { at: 0, stage: null, pollMs: 5000, searching: new Map(), matches: new Map() };
let trouble = null; // The code of the last GET /queue, when it failed.

/** Every answer of POST /queue and GET /queue comes here: both tell the whole story, and name an ended search only once. */
function take({ stage, pollMs, searching, matches, ended }) {
  live = { at: Date.now(), stage, pollMs, searching: new Map(searching.map((s) => [s.ref, s])), matches: new Map(matches.map((m) => [m.ref, m])) };
  trouble = null;
  for (const { ref, matchId, rival } of matches) noteMatch(byRef(ref), { matchId, rival: rival.name });
  for (const { ref, reason, retryAt } of ended) {
    const player = byRef(ref);
    if (player) player.notice = { text: wordsFor(reason), retryAt: retryAt ?? null };
  }
}

/** One call at a time, so that an older answer never replaces a newer one. */
let line = Promise.resolve();
const inLine = (work) => (line = line.then(work, work));
const ask = () => inLine(async () => take(await call('GET', '/queue')));
const wait = (ms) => new Promise((go) => setTimeout(go, ms).unref());

/** The one loop. It rests while nobody searches or plays. */
async function run() {
  for (;;) {
    let pause = 0;
    if (!live.at || trouble || live.searching.size || live.matches.size || waitingForResults()) {
      try {
        await ask();
        await tidy();
        await results();
      } catch (problem) {
        trouble = problem.code ?? 'unavailable';
        // Somebody has to act: ask slowly. Anything else passes by itself, and a search that is not asked about is lost.
        if (FOR_US.has(trouble) || trouble === 'closed') pause = SLOW_MS;
        if (problem.retryAt) pause = Math.max(1000, new Date(problem.retryAt) - Date.now());
      }
    }
    await wait(pause || live.pollMs); // Read after the call: the answer says how long to wait.
  }
}

async function tidy() {
  for (const ref of live.searching.keys()) {
    const player = byRef(ref);
    if (player && !player.deleting && Date.now() - (player.seenAt ?? live.at) < SILENT_MS) {
      player.seenAt ??= Date.now(); // We have just started: give the page time to come back.
      continue;
    }
    await stopSearch(ref);
  }
  for (const player of beingDeleted()) if (!live.matches.has(player.ref)) await forget(player);
}

const waitingForResults = () => unsettled().some(({ game }) => Date.now() - game.at < TOO_OLD_MS && Date.now() - (askedAt.get(game.matchId) ?? 0) >= ASK_AGAIN_MS);
const askedAt = new Map(); // matchId -> when we last asked how it ended.

/** How the games ended that are over, straight from choom.gg: a page can be closed too early, and can say what it likes. */
async function results() {
  for (const { player, game } of unsettled()) {
    if (live.matches.get(player.ref)?.matchId === game.matchId || Date.now() - game.at > TOO_OLD_MS) continue;
    if (Date.now() - (askedAt.get(game.matchId) ?? 0) < ASK_AGAIN_MS) continue;
    askedAt.set(game.matchId, Date.now());
    let result;
    try {
      result = resultFor(player, await call('GET', `/matches/${game.matchId}`));
    } catch (problem) {
      // Not a match of this key's project, such as a game from the sandbox: what we have stays.
      if (!['bad_match', 'unknown_match'].includes(problem.code)) {
        askedAt.delete(game.matchId);
        throw problem;
      }
      result = game.result ?? 'not seen';
    }
    if (result) {
      askedAt.delete(game.matchId);
      settle(game, result);
    }
  }
}

/** In the words of our own list. Null: not known yet. */
function resultFor(player, { state, result, players }) {
  if (state === 'not_started' || state === 'unfinished') return 'no game';
  if (state !== 'finished' || result === 'review') return null;
  if (result === 'draw') return 'draw';
  if (result === 'void' || result === 'unconfirmed') return 'does not count';
  return players.find(({ ref }) => ref === player.ref)?.seat === result ? 'won' : 'lost';
}

const stopSearch = (ref) => inLine(async () => {
  const { left } = await call('DELETE', `/queue/${ref}`);
  if (left) live.searching.delete(ref);
});

// --- The five functions ---

export async function seek(player, { deck, region }) {
  player.notice = null;
  const body = { ref: player.ref, name: player.name, deck, ...(region && { region }) };
  for (let tries = 1; ; tries++) {
    try {
      await inLine(async () => take(await call('POST', '/queue', body)));
      player.wants = true;
      return status(player);
    } catch (problem) {
      // For a few seconds after a game the table is still writing its result down.
      if (problem.code !== 'in_game' || tries === 4) throw problem;
      await wait(3000);
    }
  }
}

export async function status(player) {
  if (!live.at) await ask().catch(() => {});
  if (!live.at) throw new Problem(wordsFor(trouble ?? 'unavailable'), { status: 503 });

  const match = live.matches.get(player.ref);
  // Our newest answer may be a few seconds old: a game whose result we have is over, even if it is still in there.
  if (match && !gameOf(player, match.matchId)?.result) {
    const about = { matchId: match.matchId, seat: match.seat, rival: match.rival.name, via: match.rival.via };
    return match.table ? { state: 'ready', ...about, table: match.table } : { state: 'waiting', found: true, ...about };
  }
  const search = live.searching.get(player.ref);
  if (search) return { state: 'waiting', waitedMs: search.waitedMs + Date.now() - live.at, testing: live.stage === 'testing' };

  // Gone from the answer, and the player's page never saw the end.
  const last = player.games.at(-1);
  if (last && !last.result) return { state: 'over', matchId: last.matchId, rival: last.rival, ending: [] };
  if (player.wants && !player.notice) player.notice = { text: 'Your search has ended. Search again if you still want a game.' };
  return { state: 'none', notice: player.notice };
}

export async function leave(player) {
  player.wants = false;
  player.notice = null;
  if (live.searching.has(player.ref)) await stopSearch(player.ref);
  const last = player.games.at(-1);
  if (last && !last.result) keepResult(player, { matchId: last.matchId, result: live.matches.has(player.ref) ? 'left' : 'not seen' });
}

/** Works during a game and after it. The chat is not sent along: choom.gg has it. */
export async function report(player, { matchId, reason, details }) {
  await call('POST', '/reports', { ref: player.ref, matchId, reason, ...(details && { details }) });
  return { passedOn: true };
}

/** The table got the result wrong, says the player. The staff of choom.gg decide, so the result is open again until they have. */
export async function dispute(player, { matchId, details }) {
  await call('POST', `/matches/${encodeURIComponent(matchId)}/dispute`, { ref: player.ref, details });
  const game = gameOf(player, matchId);
  if (game) settle(game, null);
  askedAt.set(matchId, Date.now());
  return { passedOn: true };
}

/** Here and at choom.gg. During a game choom.gg says `in_game`: the wish is kept, and carried out when the game is over. */
export async function forget(player) {
  try {
    await call('DELETE', `/players/${player.ref}`);
  } catch (problem) {
    if (problem.code === 'in_game') {
      player.deleting = true;
      return save();
    }
    if (problem.code !== 'unknown_player') throw problem; // Never searched: choom.gg does not know this person.
  }
  live.searching.delete(player.ref);
  removePlayer(player);
}

run();

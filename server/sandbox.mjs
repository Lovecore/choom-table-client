// Where a player's `table` comes from in the sandbox: a room for two players who share an invite code.
//
// `cross-play.mjs` has the same six functions for live matches, and `server.mjs` picks one of the two by the key:
//
//   seek     look for a game               status   how it is going, with this player's own `table`
//   leave    stop looking, or stand up     report   pass on a report            forget   delete the player
//   dispute  say that the table got the result wrong
import { randomInt } from 'node:crypto';
import { config, readKey } from './config.mjs';
import { noteMatch, removePlayer } from './players.mjs';
import { Problem } from './problem.mjs';

const REMINT_MS = 3 * 60_000; // A pass lasts 10 minutes and the client asks every 4, so each time it gets a newer one.
const UNSTARTED_MS = 3 * 60 * 60_000; // The sandbox closes a room with no moves after 3 hours.

const games = new Map(); // code -> game
const gameOf = new Map(); // player ref -> game

async function call(path, { method = 'GET', body } = {}) {
  let response;
  try {
    response = await fetch(config.sandboxUrl + path, {
      method,
      signal: AbortSignal.timeout(10_000),
      headers: { authorization: `Bearer ${readKey()}`, ...(body && { 'content-type': 'application/json' }) },
      body: body && JSON.stringify(body),
    });
  } catch {
    throw new Problem('The table cannot be reached just now.', { status: 503 });
  }
  const answer = await response.json().catch(() => ({}));
  if (response.ok) return answer;
  // `message` is written for a person; `problems` says which card or rule a deck broke.
  const problem = new Problem(answer.message ?? 'The table refused.', {
    status: response.status === 401 ? 500 : response.status,
    problems: answer.problems ?? [],
  });
  problem.code = answer.error;
  throw problem;
}

function newCode() {
  const letters = 'BCDFGHJKLMNPQRSTVWXZ';
  let code;
  do code = Array.from({ length: 6 }, () => letters[randomInt(letters.length)]).join('');
  while (games.has(code));
  return code;
}

/** Without `code`: opens a game and waits for a rival. With one: sits down in it, and the room is made. */
export async function seek(player, { deck, code, flags }) {
  const old = gameOf.get(player.ref);
  if (old && !old.over && old.roomId) throw new Problem('You are still in a game. Go back to it, or leave it first.', { status: 409 });
  if (old) drop(old);

  if (!code) {
    const game = { code: newCode(), createdAt: Date.now(), flags, players: { a: { player, name: player.name, deck } } };
    games.set(game.code, game);
    gameOf.set(player.ref, game);
    return status(player);
  }

  const game = games.get(code);
  if (!game || game.over) throw new Problem('No game is waiting under that code.', { status: 404 });
  if (game.players.b) throw new Problem('That game already has two players.', { status: 409 });
  game.players.b = { player, name: player.name, deck };
  try {
    const { a, b } = game.players;
    const room = await call('/v1/rooms', {
      method: 'POST',
      body: { decks: { a: a.deck, b: b.deck }, names: { a: a.name, b: b.name }, flags: game.flags },
    });
    game.roomId = room.roomId;
    game.warnings = room.warnings;
    gameOf.set(player.ref, game);
    noteMatch(game.players.a.player, { matchId: room.roomId, rival: b.name });
    noteMatch(player, { matchId: room.roomId, rival: a.name });
  } catch (problem) {
    delete game.players.b;
    // The deck that was refused may be the one of the player who is waiting: tell that player too.
    game.problems = problem.problems?.filter((p) => p.seat === 'a');
    throw problem;
  }
  return status(player);
}

/** How this player's game is going, with a `table` that is fresh enough to last until the next time they ask. */
export async function status(player, { refused = false } = {}) {
  const game = gameOf.get(player.ref);
  if (!game) return { state: 'none' };
  if (!game.roomId) return { state: 'waiting', code: game.code, problems: game.problems ?? [] };
  const seat = game.players.a.player.ref === player.ref ? 'a' : 'b';
  const rival = game.players[seat === 'a' ? 'b' : 'a'].name;
  const about = { matchId: game.roomId, code: game.code, seat, rival, warnings: game.warnings };
  if (!game.over) {
    try {
      return { state: 'ready', ...about, table: await tableFor(game, seat, refused) };
    } catch (problem) {
      if (problem.code !== 'room_ended' && problem.code !== 'no_room') throw problem;
      game.over = true;
      // A pass is for one game: do not keep it once the game has ended.
      game.passes = {};
    }
  }
  return { state: 'over', ...about, table: null, ending: await lastWords(game) };
}

/** One seat's pass, and only ever handed to the player who holds that seat. Never log it. */
async function tableFor(game, seat, refused) {
  game.passes ??= {};
  const held = game.passes[seat];
  if (held && !refused && Date.now() - held.madeAt < REMINT_MS) return held.table;
  const { table } = await call(`/v1/rooms/${game.roomId}/credentials`, { method: 'POST', body: { seat } });
  game.passes[seat] = { table, madeAt: Date.now() };
  return table;
}

/** For a player whose line dropped at the very end: an ended room gives no new pass, so its public log has to do. */
async function lastWords(game) {
  if (!game.ending) {
    const log = await call(`/v1/rooms/${game.roomId}/events`).catch(() => null);
    if (!log?.complete) return [];
    game.ending = log.events.slice(-3).map(({ actor, text }) => (actor ? `${game.players[actor].name}: ${text}` : text));
  }
  return game.ending;
}

/** The player is not coming back to this game. Before it is made, that closes it. */
export function leave(player) {
  const game = gameOf.get(player.ref);
  gameOf.delete(player.ref);
  if (game && !game.roomId) drop(game);
}

/** The sandbox takes no reports, so this one goes no further than here. In cross-play you have to pass it on. */
export function report(player, { reason, details }) {
  if (!gameOf.get(player.ref)?.roomId) throw new Problem('There is no game to report.', { status: 404 });
  console.log(`a player reported their rival: ${reason}${details ? ' (with details)' : ''}`);
  return { passedOn: false };
}

/** Nor does it look at a result again. */
export function dispute(player) {
  if (!gameOf.get(player.ref)?.roomId) throw new Problem('There is no game to dispute.', { status: 404 });
  return { passedOn: false };
}

export function forget(player) {
  const game = gameOf.get(player.ref);
  if (game?.roomId && !game.over) throw new Problem('Finish or concede your game first.', { status: 409 });
  leave(player);
  removePlayer(player);
}

function drop(game) {
  games.delete(game.code);
  for (const { player } of Object.values(game.players)) if (gameOf.get(player.ref) === game) gameOf.delete(player.ref);
}

setInterval(() => {
  for (const game of games.values()) if (Date.now() - game.createdAt > 2 * UNSTARTED_MS) drop(game);
}, 10 * 60_000).unref();

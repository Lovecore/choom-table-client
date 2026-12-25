// Who is asking. A browser holds a secret in a cookie that scripts cannot read; the `ref` is the random id choom.gg sees.
// Keep the two apart: whoever has the secret can sit in the player's seat and see that hand.
//
// One small file keeps them, because a person has to keep the same `ref`. Use a database for more than a few players.
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { config } from './config.mjs';

const COOKIE = 'player';
const KEPT_GAMES = 20;

/** Hash of the secret -> { ref, name, games, deleting }. `seenAt` and `notice` are added while the server runs. */
const players = new Map(existsSync(config.playersFile) ? JSON.parse(readFileSync(config.playersFile, 'utf8')) : []);

const hash = (secret) => createHash('sha256').update(secret).digest('base64url');
const secretOf = (request) => /(?:^|;\s*)player=([\w-]+)/.exec(request.headers.cookie ?? '')?.[1];
const cookie = (value, maxAge) =>
  `${COOKIE}=${value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${config.secureCookie ? '; Secure' : ''}`;

export function save() {
  const kept = [...players].map(([key, { ref, name, games, deleting }]) => [key, { ref, name, games, deleting }]);
  mkdirSync(dirname(config.playersFile), { recursive: true });
  writeFileSync(`${config.playersFile}.new`, JSON.stringify(kept, null, 1), { mode: 0o600 });
  renameSync(`${config.playersFile}.new`, config.playersFile);
}

export function playerOf(request) {
  const secret = secretOf(request);
  const player = secret ? players.get(hash(secret)) : null;
  // One who asked to be deleted is a stranger here at once, also while choom.gg still waits for their game to end.
  if (!player || player.deleting) return null;
  player.seenAt = Date.now();
  return player;
}

export const byRef = (ref) => [...players.values()].find((player) => player.ref === ref) ?? null;
export const beingDeleted = () => [...players.values()].filter((player) => player.deleting);

/** Answers the cookie to set. */
export function newPlayer(name) {
  const secret = randomBytes(32).toString('base64url');
  players.set(hash(secret), { ref: `p-${randomBytes(8).toString('hex')}`, name, games: [] });
  save();
  return cookie(secret, 31_536_000);
}

export const noCookie = () => cookie('', 0);

export function removePlayer(player) {
  for (const [key, one] of players) if (one === player) players.delete(key);
  save();
}

// --- The player's own record of their games: the other name, and the result. Never the chat. ---

/** A match has begun. The result comes later: first from the player's own page, then from choom.gg, whose word counts. */
export function noteMatch(player, { matchId, rival }) {
  if (!player || gameOf(player, matchId)) return;
  player.games = [...player.games, { matchId, rival, result: null, at: Date.now() }].slice(-KEPT_GAMES);
  save();
}

export const gameOf = (player, matchId) => player.games.find((game) => game.matchId === matchId) ?? null;

const RESULTS = ['won', 'lost', 'draw', 'disputed', 'no game', 'left', 'not seen'];

/** What the player's own page saw. */
export function keepResult(player, { matchId, result }) {
  const game = gameOf(player, matchId);
  if (!game || game.settled || !RESULTS.includes(result)) return false;
  // `left` and `not seen` are only what we knew at the time: what the table said counts for more.
  if (game.result && !['left', 'not seen'].includes(game.result)) return false;
  game.result = result;
  save();
  return true;
}

/** What choom.gg says. It replaces anything a page told us. Null: open again, because somebody disputes it. */
export function settle(game, result) {
  Object.assign(game, result ? { result, settled: Date.now() } : { result: 'disputed', settled: null });
  save();
}

// A result can be disputed for two days, and the staff of choom.gg can then decide otherwise: so we ask once more after that.
const FINAL_MS = 50 * 3_600_000;
const isSettled = ({ at, settled }) => settled && (settled > at + FINAL_MS || Date.now() < at + FINAL_MS);

/** Everybody's games that we have to ask choom.gg about. */
export const unsettled = () => [...players.values()].flatMap((player) => player.games.filter((game) => !isSettled(game)).map((game) => ({ player, game })));

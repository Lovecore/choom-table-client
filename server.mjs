// The server: it hands out the page, holds the key, and gives each player the `table` of their own seat and no other.
// It never sees a move: every browser talks to the table by itself.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from './server/config.mjs';
import { cardFile } from './server/cards.mjs';
import { keepResult, newPlayer, noCookie, playerOf } from './server/players.mjs';
import { Problem } from './server/problem.mjs';

// The only difference between the sandbox and a live match. Everything the browser does is the same.
const tables = await import(config.mode === 'sandbox' ? './server/sandbox.mjs' : './server/cross-play.mjs');

const PUBLIC = fileURLToPath(new URL('./public/', import.meta.url));
const TYPES = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json' };
const REASONS = ['abusive_chat', 'cheating', 'stalling', 'other'];

const text = (value, most) => (typeof value === 'string' ? value.trim().slice(0, most) : '');

/** `METHOD /path` -> what it answers. `player` is null for somebody who has not said hello. */
const routes = {
  'POST /api/hello': async ({ body, response }) => {
    const name = text(body.name, 24);
    if (!name) throw new Problem('Choose a name.');
    // The cross-play terms: players are at least 13, and know who gets what before their first game.
    if (body.oldEnough !== true || body.understood !== true) throw new Problem('Tick both boxes to play.');
    response.setHeader('set-cookie', newPlayer(name));
    return { name };
  },
  'GET /api/game': async ({ player, query }) => {
    if (!player) return { state: 'stranger', mode: config.mode };
    const going = await tables.status(player, { refused: query.get('refused') === '1' });
    return { ...about(player), ...going };
  },
  'POST /api/game': async ({ player, body }) =>
    tables.seek(known(player), {
      deck: body.deck,
      code: text(body.code, 10).toUpperCase() || null,
      region: body.region || null,
      flags: body.flags,
    }),
  'DELETE /api/game': async ({ player }) => {
    await tables.leave(known(player));
    return { left: true };
  },
  // What the player's page saw, so that the list is right at once. In cross-play choom.gg's own word replaces it.
  'POST /api/result': async ({ player, body }) => ({ kept: keepResult(known(player), body) }),
  'POST /api/report': async ({ player, body }) => {
    if (!REASONS.includes(body.reason)) throw new Problem('Choose a reason.');
    return tables.report(known(player), { matchId: text(body.matchId, 64), reason: body.reason, details: text(body.details, 500) });
  },
  'POST /api/dispute': async ({ player, body }) => {
    const details = text(body.details, 1000);
    if (details.length < 10) throw new Problem('Say what went wrong, in at least 10 characters.');
    return tables.dispute(known(player), { matchId: text(body.matchId, 64), details });
  },
  'DELETE /api/me': async ({ player, response }) => {
    await tables.forget(known(player));
    response.setHeader('set-cookie', noCookie());
    return { forgotten: true };
  },
};

const about = ({ name, games }) => ({ mode: config.mode, name, games: games.toReversed().slice(0, 5) });

function known(player) {
  if (!player) throw new Problem('Say who you are first.', { status: 401 });
  return player;
}

async function readBody(request) {
  let raw = '';
  for await (const chunk of request) {
    raw += chunk;
    if (raw.length > 32_768) throw new Problem('That is too much.', { status: 413 });
  }
  try {
    const body = JSON.parse(raw || '{}');
    if (body && typeof body === 'object') return body;
  } catch {}
  throw new Problem('The body is not JSON.');
}

async function sendCards(request, response, query) {
  const file = await cardFile(query.get('behaviour'));
  response.setHeader('etag', file.etag);
  response.setHeader('cache-control', 'no-cache');
  if (request.headers['if-none-match'] === file.etag) return response.writeHead(304).end();
  response.writeHead(200, { 'content-type': 'application/json' }).end(file.body);
}

async function sendFile(response, path) {
  const file = join(PUBLIC, normalize(path === '/' ? '/index.html' : decodeURIComponent(path)));
  if (!file.startsWith(PUBLIC) || !TYPES[extname(file)]) return response.writeHead(404).end('Not found');
  const content = await readFile(file).catch(() => null);
  if (!content) return response.writeHead(404).end('Not found');
  response.writeHead(200, { 'content-type': `${TYPES[extname(file)]}; charset=utf-8`, 'cache-control': 'no-cache' }).end(content);
}

const server = createServer(async (request, response) => {
  // Names and chat come from strangers. The page never puts them in as HTML, and this stops a script that got in anyway.
  response.setHeader('content-security-policy', "default-src 'self'; img-src 'self' data:; connect-src 'self' ws: wss:; frame-ancestors 'none'");
  response.setHeader('referrer-policy', 'no-referrer');
  try {
    const { pathname, searchParams: query } = new URL(request.url, 'http://localhost');
    if (pathname === '/api/cards') return await sendCards(request, response, query);
    if (!pathname.startsWith('/api/')) return await sendFile(response, pathname);
    const route = routes[`${request.method} ${pathname}`];
    if (!route) throw new Problem('No such call.', { status: 404 });
    const body = request.method === 'POST' ? await readBody(request) : {};
    const answer = await route({ request, response, body, query, player: playerOf(request) });
    response.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(answer));
  } catch (error) {
    if (!(error instanceof Problem)) console.error(error);
    const status = error.status ?? 500;
    const message = error instanceof Problem ? error.message : 'Something went wrong here.';
    response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify({ message, problems: error.problems ?? [], retryAt: error.retryAt ?? null }));
  }
});

server.listen(config.port, config.host, () => console.log(`${config.mode}: http://${config.host}:${config.port}`));

// Our server against a stand-in for choom.gg: what it asks, what each player gets, and what it does on the bad days.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const PORT = 4391;
const home = mkdtempSync(join(tmpdir(), 'table-client-'));
const playersFile = join(home, 'players.json');
const says = { searching: [], matches: [], ended: [] }; // What the stand-in answers on /queue.
const ends = new Map(); // matchId -> what the stand-in answers on /matches/:matchId.
const refuse = new Map(); // `METHOD /path` -> [status, body], once.
const heard = [];
let standIn;
let ours;

const wait = (ms) => new Promise((go) => setTimeout(go, ms));

before(async () => {
  standIn = createServer(async (request, response) => {
    let raw = '';
    for await (const chunk of request) raw += chunk;
    const what = `${request.method} ${request.url}`;
    heard.push({ what, body: raw && JSON.parse(raw), key: request.headers.authorization });
    const no = refuse.get(what);
    refuse.delete(what);
    const asked = /^GET \/matches\/(.+)$/.exec(what)?.[1];
    const [status, body] = no ?? (asked && [200, ends.get(asked) ?? { matchId: asked, state: 'playing', result: null, players: [] }]) ?? [200, request.url === '/queue' ? { stage: 'testing', pollMs: 200, stoppedUntil: null, ...says } : { left: true, deleted: true, reported: true }];
    if (request.url === '/queue') says.ended = [];
    response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
  });
  await new Promise((go) => standIn.listen(0, '127.0.0.1', go));
  await startOurs();
});
after(() => {
  ours.kill();
  standIn.close();
  rmSync(home, { recursive: true });
});

async function startOurs() {
  ours = spawn(process.execPath, [fileURLToPath(new URL('../server.mjs', import.meta.url))], {
    env: { ...process.env, CHOOM_KEY: 'choom_test_standin', PORT: String(PORT), CROSS_PLAY_URL: `http://127.0.0.1:${standIn.address().port}`, PLAYERS_FILE: playersFile },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  await new Promise((go) => ours.stdout.once('data', go));
}

/** A browser: it keeps its cookie. */
async function player(name) {
  const me = { name };
  me.call = async (method, path, body) => {
    const response = await fetch(`http://127.0.0.1:${PORT}${path}`, { method, headers: { cookie: me.cookie ?? '', 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
    me.cookie = response.headers.get('set-cookie')?.split(';')[0] ?? me.cookie;
    return { status: response.status, ...(await response.json()) };
  };
  await me.call('POST', '/api/hello', { name, oldEnough: true, understood: true });
  me.search = () => me.call('POST', '/api/game', { deck: { legends: [], main: [] } });
  me.game = () => me.call('GET', '/api/game');
  me.ref = JSON.parse(readFileSync(playersFile, 'utf8')).at(-1)[1].ref;
  return me;
}
const searching = (one) => ({ ref: one.ref, waitedMs: 0, expiresAt: '' });
const matchFor = (one, matchId, rival) => ({ ref: one.ref, matchId, seat: 'a', state: 'ready', rival: { name: rival, via: null }, table: { socketUrl: 'ws://x', expires: 0, auth: { pass: `pass-of-${one.name}` } } });

test('a search, a match, a result', async () => {
  const [ann, ben] = [await player('Ann'), await player('Ben')];
  says.searching = [searching(ann)];
  assert.equal((await ann.search()).state, 'waiting');
  const sent = heard.findLast(({ what }) => what === 'POST /queue');
  assert.equal(sent.body.ref, ann.ref);
  assert.equal(sent.key, 'Bearer choom_test_standin');

  Object.assign(says, { searching: [], matches: [matchFor(ann, 'm-1', 'Cid')] });
  await wait(500);
  const game = await ann.game();
  assert.deepEqual([game.state, game.rival, game.table.auth.pass], ['ready', 'Cid', 'pass-of-Ann']);
  assert.equal((await ben.game()).state, 'none', "nobody else gets Ann's seat");

  await ann.call('POST', '/api/result', { matchId: 'm-1', result: 'won' });
  const later = await ann.game();
  assert.equal(later.state, 'none', 'over, even while the last answer still lists it');
  assert.deepEqual(later.games.map(({ rival, result }) => [rival, result]), [['Cid', 'won']]);
  says.matches = [];
});

test('the word of choom.gg on how a game ended replaces the word of a page', async () => {
  const [ida, joe] = [await player('Ida'), await player('Joe')];
  const list = async (one) => (await one.game()).games.map(({ rival, result }) => [rival, result]);
  says.matches = [matchFor(ida, 'm-8', 'Kim'), { ...matchFor(joe, 'm-9', 'Lou'), seat: 'b' }];
  says.searching = [searching(ida)]; // So that our server is asking already.
  await ida.search();
  says.searching = [];
  await wait(500);
  assert.equal(heard.filter(({ what }) => /matches\/m-[89]/.test(what)).length, 0, 'not before the game is over');

  // Ida's page claims a win. Joe's was closed before the end.
  await ida.call('POST', '/api/result', { matchId: 'm-8', result: 'won' });
  ends.set('m-8', { state: 'finished', result: 'b', players: [{ seat: 'a', ref: ida.ref }] });
  ends.set('m-9', { state: 'finished', result: 'b', players: [{ seat: 'b', ref: joe.ref }] });
  says.matches = [];
  await wait(700);
  assert.deepEqual([await list(ida), await list(joe)], [[['Kim', 'lost']], [['Lou', 'won']]]);
  await ida.call('POST', '/api/result', { matchId: 'm-8', result: 'won' });
  assert.deepEqual(await list(ida), [['Kim', 'lost']], 'and a page cannot take it back');
  await wait(500);
  assert.equal(heard.filter(({ what }) => what === 'GET /matches/m-8').length, 1, 'asked once');

  // A game choom.gg does not know keeps what the page said, and does not stand in the way of the next one.
  says.matches = [matchFor(ida, 'dt-1', 'Max'), matchFor(joe, 'm-10', 'Ned')];
  says.searching = [searching(ida)];
  await ida.search();
  says.searching = [];
  await wait(500);
  await ida.call('POST', '/api/result', { matchId: 'dt-1', result: 'won' });
  refuse.set('GET /matches/dt-1', [400, { error: 'bad_match', message: '' }]);
  ends.set('m-10', { state: 'finished', result: 'draw', players: [{ seat: 'a', ref: joe.ref }] });
  says.matches = [];
  await wait(700);
  assert.deepEqual([(await list(ida))[0], (await list(joe))[0]], [['Max', 'won'], ['Ned', 'draw']]);

  // A dispute goes to choom.gg, and opens the result again.
  await joe.call('POST', '/api/dispute', { matchId: 'm-10', details: 'It counted a Gig twice.' });
  assert.deepEqual(heard.findLast(({ what }) => what === 'POST /matches/m-10/dispute')?.body, { ref: joe.ref, details: 'It counted a Gig twice.' });
  assert.deepEqual((await list(joe))[0], ['Ned', 'disputed']);
});

test('says why a search ended, and notices one that is just gone', async () => {
  const dee = await player('Dee');
  says.searching = [searching(dee)];
  await dee.search();
  Object.assign(says, { searching: [], ended: [{ ref: dee.ref, reason: 'expired' }] });
  await wait(500);
  assert.match((await dee.game()).notice.text, /Nobody was found/);

  says.searching = [searching(dee)];
  await dee.search();
  says.searching = [];
  await wait(500);
  assert.match((await dee.game()).notice.text, /Your search has ended/);
});

test('tries again for a player whose last game has only just ended', async () => {
  const eve = await player('Eve');
  says.searching = [searching(eve)];
  refuse.set('POST /queue', [409, { error: 'in_game', message: '' }]);
  assert.equal((await eve.search()).state, 'waiting');
  says.searching = [];
});

test('our own trouble is never shown as the fault of the player', async () => {
  const fay = await player('Fay');
  refuse.set('POST /queue', [401, { error: 'key_refused', reason: 'testing_over', message: '' }]);
  assert.equal((await fay.search()).status, 503);
  refuse.set('POST /queue', [422, { error: 'deck_illegal', message: '', problems: [{ code: 'set_rotation' }] }]);
  const refused = await fay.search();
  assert.deepEqual([refused.status, refused.problems[0].code], [422, 'set_rotation']);
});

test('after a restart the match is still there, and a deletion waits for the end of the game', async () => {
  const gus = await player('Gus');
  says.matches = [matchFor(gus, 'm-2', 'Hal')];
  ours.kill();
  await startOurs();
  assert.equal((await gus.game()).state, 'ready');

  refuse.set(`DELETE /players/${gus.ref}`, [409, { error: 'in_game', message: '' }]);
  await gus.call('DELETE', '/api/me');
  assert.equal((await gus.game()).state, 'stranger');
  assert.ok(readFileSync(playersFile, 'utf8').includes(gus.ref), 'the wish is kept');
  says.matches = [];
  await wait(700);
  assert.equal(heard.filter(({ what }) => what === `DELETE /players/${gus.ref}`).length, 2);
  assert.ok(!readFileSync(playersFile, 'utf8').includes(gus.ref));
});

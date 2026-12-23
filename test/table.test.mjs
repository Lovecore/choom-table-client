// The connection, against a table made of a few lines.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Refused, Table } from '../public/js/table.js';

const settle = () => new Promise((go) => setTimeout(go, 90));

/** A socket whose other end the test plays. */
class FakeSocket extends EventTarget {
  static all = [];
  frames = [];
  constructor(url) {
    super();
    this.url = url;
    FakeSocket.all.push(this);
    setTimeout(() => this.dispatchEvent(new Event('open')));
  }
  send(text) {
    this.frames.push(JSON.parse(text));
  }
  close() {}
  say(message) {
    this.dispatchEvent(Object.assign(new Event('message'), { data: JSON.stringify({ v: 1, ...message }) }));
  }
  view(seq, more) {
    this.say({ type: 'SNAPSHOT', view: { seq, viewer: 'a', phase: 'playing', ledger: [], ...more }, connected: { a: true, b: true }, now: Date.now() });
  }
  drop(code, reason = '') {
    this.dispatchEvent(Object.assign(new Event('close'), { code, reason }));
  }
}

async function sitDown(t) {
  FakeSocket.all = [];
  const asked = [];
  const getTable = async (about) => {
    asked.push(about);
    return { socketUrl: 'ws://table', auth: { v: 1, type: 'AUTH', pass: `pass-${asked.length}` } };
  };
  const table = new Table({ getTable, WebSocket: FakeSocket });
  t.after(() => table.stop());
  table.start();
  await settle();
  const [socket] = FakeSocket.all;
  socket.view(5);
  return { table, socket, asked };
}

test('signs in first, and sends a command with the newest seq', async (t) => {
  const { table, socket } = await sitDown(t);
  assert.equal(socket.frames[0].type, 'AUTH');
  const sent = table.send({ type: 'KEEP' });
  await settle();
  const frame = socket.frames[1];
  assert.deepEqual([frame.v, frame.type, frame.seq, frame.command], [1, 'COMMAND', 5, { type: 'KEEP' }]);
  socket.say({ type: 'ACK', id: frame.id, seq: 6 });
  assert.equal(table.busy, true, 'waits for the view that holds the command');
  socket.view(8);
  assert.equal(await sent, 6);
  assert.equal(table.busy, false);
});

test('a refusal rejects with the words of the table', async (t) => {
  const { table, socket } = await sitDown(t);
  const sent = table.send({ type: 'KEEP' });
  await settle();
  socket.say({ type: 'ERROR', id: socket.frames[1].id, error: 'Not now. (rule 1.1)' });
  await assert.rejects(sent, new Refused('Not now. (rule 1.1)'));
});

test('a stale command rejects only once the newer view is here', async (t) => {
  const { table, socket } = await sitDown(t);
  const sent = table.send({ type: 'KEEP' });
  await settle();
  socket.say({ type: 'ERROR', id: socket.frames[1].id, error: 'State changed; try again' });
  assert.equal(table.busy, true);
  socket.view(6);
  await assert.rejects(sent, (error) => error.stale === true);
});

test('comes back after a dropped line and sends the same command id again', async (t) => {
  const { table, socket } = await sitDown(t);
  const sent = table.send({ type: 'KEEP' });
  await settle();
  socket.drop(1006);
  assert.equal(table.status, 'lost');
  await new Promise((go) => setTimeout(go, 900));
  const second = FakeSocket.all[1];
  second.view(5);
  await settle();
  assert.equal(second.frames[0].type, 'AUTH');
  assert.equal(second.frames[1].id, socket.frames[1].id);
  second.say({ type: 'ACK', id: second.frames[1].id, seq: 6 });
  second.view(6);
  await sent;
});

test('does not come back to a room that is gone', async (t) => {
  const { table, socket } = await sitDown(t);
  socket.drop(1000, 'Room expired');
  assert.equal(table.status, 'over');
});

test('ignores what it does not know', async (t) => {
  const { table, socket } = await sitDown(t);
  socket.say({ type: 'SOMETHING_NEW', view: null });
  assert.equal(table.view.seq, 5);
});

// The connection to the table, without any interface: it runs in a browser and in Node 22.
//
//   const table = new Table({ getTable });
//   table.addEventListener('change', () => draw(table.view));
//   table.start();
//   await table.send({ type: 'KEEP' });
//
// `getTable({ refused })` answers `{ socketUrl, auth, expires }`, the three fields a sandbox credential and a live match
// both have, or `null` when there is no table for this player any more. It is the only thing that differs between the two.

const PROTOCOL = 1;
const REFRESH_MS = 4 * 60_000; // A pass lasts 10 minutes. Two refreshes fit in one, so one may fail.
const ANSWER_MS = 10_000; // No answer for this long means a dead line that nobody has told us about.
const FRAME_GAP_MS = 60; // The table closes a socket that sends more than 20 frames a second.
const STALE = 'State changed; try again';
const TRY_AGAIN = 'The table hit an error; try again';

export class Refused extends Error {
  /** `stale`: nothing was wrong with the move, but the board moved on first. Look at the new view and decide again. */
  constructor(message, { stale = false } = {}) {
    super(message);
    this.name = 'Refused';
    this.stale = stale;
  }
}

const wait = (ms) => new Promise((go) => setTimeout(go, ms));

export class Table extends EventTarget {
  /** The newest view, whole. Replace what you drew; never merge. */
  view = null;
  /** Which seats have a live connection. */
  connected = {};
  /** `connecting`, `open`, `lost` (coming back by itself) or `over` (it will not come back). */
  status = 'connecting';
  /** The table's behaviour version. A new one means the card file may have changed. */
  behaviour = null;
  chat = [];
  /** Every log line this client has been sent, by `seq`. */
  log = new Map();
  /** The last entry that was already there when we first sat down: older ones are not news. */
  firstSeq = null;

  #getTable;
  #WebSocket;
  #socket = null;
  #ready = false; // True once the socket has answered its AUTH.
  #stopped = false;
  #failures = 0;
  #clockOffset = 0;
  #timers = {};
  #inFlight = null; // One command at a time.
  #saying = null; // One chat line at a time.
  #lastFrameAt = 0;
  #ids = 0;
  // Ids must be unique for the seat, across reloads and across two tabs of one player.
  #idPrefix = crypto.randomUUID().slice(0, 8);

  constructor({ getTable, WebSocket = globalThis.WebSocket }) {
    super();
    this.#getTable = getTable;
    this.#WebSocket = WebSocket;
  }

  get seat() {
    return this.view?.viewer ?? null;
  }

  /** True while a command waits for its answer. */
  get busy() {
    return this.#inFlight !== null;
  }

  /** The time on the table's clock. Every deadline in the view is on that clock, not on ours. */
  now() {
    return Date.now() + this.#clockOffset;
  }

  start() {
    this.#connect();
  }

  /** Closes for good, with a code: without one the closing takes many seconds. `leave: true` first tells the table that the player goes on purpose. */
  stop({ leave = false } = {}) {
    if (leave) this.#write({ type: 'LEAVE' });
    this.#stopped = true;
    this.#clearTimers();
    this.#fail(new Refused('You left the table'));
    this.#socket?.close(1000);
    this.#setStatus('over');
  }

  /**
   * Sends one command and resolves once the view that holds it has arrived, so the next command starts from the right
   * `seq`. Rejects with `Refused`, whose message is the table's own words for the player.
   */
  async send(command) {
    if (this.#inFlight) throw new Refused('One move at a time');
    if (!this.#ready) throw new Refused('Not connected just now');
    const id = `${this.#idPrefix}-${++this.#ids}`;
    const frame = { type: 'COMMAND', id, seq: this.view.seq, command };
    const answer = new Promise((resolve, reject) => {
      this.#inFlight = { frame, resolve, reject, ackSeq: null, stale: false };
    });
    this.#emit();
    await wait(Math.max(0, this.#lastFrameAt + FRAME_GAP_MS - Date.now()));
    this.#transmit();
    return answer;
  }

  /** `{ text }` for a typed line, `{ quick }` for a ready-made one. Rejects when the table refuses it. */
  say(line) {
    this.#saying?.resolve();
    const id = `${this.#idPrefix}-c${++this.#ids}`;
    return new Promise((resolve, reject) => {
      this.#saying = { id, resolve, reject };
      if (!this.#write({ type: 'CHAT', id, ...line })) reject(new Refused('Not connected just now'));
    });
  }

  /** Claims the win from a rival who has been away long enough. A claim made too early comes back as a `problem` event. */
  claimAbsent() {
    this.#write({ type: 'CLAIM_ABSENT' });
  }

  /** Closes a table where the game never started and the rival has gone. */
  closeSetup() {
    this.#write({ type: 'CLOSE_SETUP' });
  }

  /** Asks for a fresh view, after a gap (the page was asleep, the network came back). Also finds out a dead line. */
  sync() {
    if (this.#write({ type: 'SYNC' })) this.#expectAnswer();
  }

  // --- The connection ---

  async #connect({ refused = false } = {}) {
    let pass;
    try {
      pass = await this.#getTable({ refused });
    } catch {
      return this.#retry();
    }
    if (this.#stopped) return;
    if (!pass) return this.#setStatus('over');
    const socket = new this.#WebSocket(pass.socketUrl);
    this.#socket = socket;
    this.#ready = false;
    socket.addEventListener('open', () => socket.send(JSON.stringify(pass.auth)));
    socket.addEventListener('message', (event) => {
      if (socket === this.#socket) this.#receive(JSON.parse(event.data));
    });
    socket.addEventListener('close', (event) => {
      if (socket === this.#socket) this.#closed(event);
    });
  }

  #closed({ code, reason }) {
    this.#ready = false;
    this.#clearTimers();
    if (this.#stopped) return;
    // A finished game gives no new pass, and there is nothing more to hear.
    if (reason === 'Room expired' || isFinished(this.view)) return this.#setStatus('over');
    // 1008 is the table refusing us: the pass we hold is no use, so ask for another.
    this.#retry({ refused: code === 1008 });
  }

  #retry({ refused = false } = {}) {
    if (this.#stopped) return;
    this.#setStatus(this.view ? 'lost' : 'connecting');
    // Half a second, then doubling up to 15 s. The random part keeps a redeploy from bringing everybody back at once.
    // A refusal starts at 5 s, because trying the same thing again at once cannot help.
    const base = Math.max(refused ? 5000 : 500, Math.min(15_000, 500 * 2 ** this.#failures++));
    this.#timers.retry = setTimeout(() => this.#connect({ refused }), base * (1 + Math.random() / 2));
  }

  /** Sends a newer pass on the open socket. Without this the table closes it when the first one runs out. */
  async #refresh() {
    try {
      const pass = await this.#getTable({ refused: false });
      if (pass && this.#ready) this.#socket.send(JSON.stringify(pass.auth));
    } catch {
      // The next one will do: the pass in use has minutes left.
    }
    if (!this.#stopped && this.#ready) this.#timers.refresh = setTimeout(() => this.#refresh(), REFRESH_MS);
  }

  #clearTimers() {
    for (const timer of Object.values(this.#timers)) clearTimeout(timer);
    this.#timers = {};
  }

  #expectAnswer() {
    clearTimeout(this.#timers.answer);
    this.#timers.answer = setTimeout(() => {
      // Nothing came back. The socket may never report that itself, so stop listening to it and open another.
      const dead = this.#socket;
      this.#closed({ code: 1006, reason: '' });
      this.#socket = null;
      dead?.close(1000);
    }, ANSWER_MS);
  }

  #write(frame) {
    if (!this.#ready) return false;
    this.#lastFrameAt = Date.now();
    this.#socket.send(JSON.stringify({ v: PROTOCOL, ...frame }));
    return true;
  }

  #transmit() {
    if (this.#inFlight && this.#write(this.#inFlight.frame)) this.#expectAnswer();
  }

  // --- What the table says ---

  #receive(message) {
    clearTimeout(this.#timers.answer);
    if (message.type === 'SNAPSHOT') return this.#snapshot(message);
    if (message.type === 'ACK') {
      if (this.#inFlight?.frame.id === message.id) this.#inFlight.ackSeq = message.seq;
      return this.#settle();
    }
    if (message.type === 'ERROR') return this.#error(message);
    if (message.type === 'CHAT') {
      this.chat.push(message.message);
      if (message.message.seat === this.seat) this.#saying?.resolve();
      return this.#emit();
    }
    // Any other type is new, or made for choom.gg's own interface: ignore it.
  }

  #snapshot({ view, connected, now, behaviour, chat, history }) {
    this.view = view;
    this.connected = connected;
    this.#clockOffset = now - Date.now();
    if (behaviour) this.behaviour = behaviour;
    // `chat` and `history` come only with the answer to AUTH and SYNC, and not always then.
    if (chat) this.chat = [...chat];
    for (const entry of [...(history ?? []), ...view.ledger]) this.log.set(entry.seq, entry);
    this.firstSeq ??= view.seq;
    if (!this.#ready) {
      this.#ready = true;
      this.#failures = 0;
      this.#timers.refresh = setTimeout(() => this.#refresh(), REFRESH_MS);
      // The line dropped before the answer came. Sending the same id again is safe: the table never plays it twice.
      this.#transmit();
    }
    this.#setStatus('open');
    this.#settle();
    this.#emit();
  }

  #error({ id, error }) {
    if (id && id === this.#saying?.id) {
      this.#saying.reject(new Refused(error));
      this.#saying = null;
      return;
    }
    const mine = this.#inFlight;
    if (mine && (!id || id === mine.frame.id)) {
      if (error === TRY_AGAIN && !mine.again) {
        mine.again = true;
        return this.#transmit();
      }
      if (error !== STALE) return this.#fail(new Refused(error));
      // The newer view may be here already, or be the next frame.
      mine.stale = true;
      return this.#settle();
    }
    // About a frame that is not a command, such as a claim made too early.
    this.dispatchEvent(new CustomEvent('problem', { detail: error }));
  }

  /** Finishes the command in flight once the view has caught up with its answer. */
  #settle() {
    const mine = this.#inFlight;
    if (!mine) return;
    if (mine.stale) {
      if (this.view.seq > mine.frame.seq) this.#fail(new Refused('The board changed first. Look again.', { stale: true }));
    } else if (mine.ackSeq !== null && this.view.seq >= mine.ackSeq) {
      this.#inFlight = null;
      mine.resolve(mine.ackSeq);
      this.#emit();
    }
  }

  #fail(refusal) {
    const mine = this.#inFlight;
    this.#inFlight = null;
    mine?.reject(refusal);
    this.#emit();
  }

  #setStatus(status) {
    if (this.status === status) return;
    this.status = status;
    if (status === 'over') this.#fail(new Refused('The table is closed'));
    this.#emit();
  }

  #emit() {
    this.dispatchEvent(new Event('change'));
  }
}

export const isFinished = (view) => view?.phase === 'concluded' || view?.phase === 'abandoned';

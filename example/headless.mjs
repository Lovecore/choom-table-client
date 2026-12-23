// The table without a page: two seats in one program, up to the first turn. Start here if your interface is not this one.
//
//   CHOOM_KEY_FILE=sandbox-key.txt node example/headless.mjs
//
// It uses the same two parts as the page: `server/sandbox.mjs` says where the table is, `public/js/table.js` talks to it.
import { readFile } from 'node:fs/promises';
import { promptFor } from '../public/js/prompt.js';
import { Refused, Table } from '../public/js/table.js';
import { seek, status } from '../server/sandbox.mjs';

const [first, second] = JSON.parse(await readFile(new URL('../public/decks.json', import.meta.url)));
const ann = { ref: 'p-headless-ann', name: 'Ann', games: [] };
const ben = { ref: 'p-headless-ben', name: 'Ben', games: [] };

const { code } = await seek(ann, { deck: first });
const { matchId } = await seek(ben, { deck: second, code });
console.log('room', matchId);

/** A seat that presses the main button of whatever it is asked, until the game has begun. */
function sit(player) {
  const table = new Table({ getTable: async (about) => (await status(player, about)).table });
  const words = { nameOf: (seat) => table.view.names[seat], cardName: (handle) => handle };
  table.addEventListener('change', async () => {
    if (!table.view || table.busy || table.view.phase === 'playing') return;
    const [button] = promptFor(table.view, { ...words, now: table.now() }).buttons;
    if (!button) return;
    console.log(`${player.name}: ${button.label}`);
    await table.send(button.command).catch((error) => {
      // `stale` only means that the other seat was quicker. The next view asks again.
      if (!(error instanceof Refused && error.stale)) throw error;
    });
  });
  table.start();
  return table;
}

const tables = [sit(ann), sit(ben)];
while (!tables.every(({ view }) => view?.phase === 'playing')) await new Promise((go) => setTimeout(go, 100));

const { view } = tables[0];
console.log(`Turn ${view.dice.turn}, seat ${view.dice.active} begins. Ann holds:`);
for (const card of view.cards.filter(({ zone, controller }) => zone === 'hand' && controller === view.viewer)) console.log(' ', card.face.name);

await tables[0].send({ type: 'CONCEDE' });
console.log(tables[0].view.outcome);
for (const table of tables) table.stop();
process.exit();

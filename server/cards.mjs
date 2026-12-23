// The card file, fetched once and kept. It needs no key, but a browser cannot read it itself (no cross-origin headers).
import { config } from './config.mjs';

const DAY_MS = 24 * 60 * 60_000;
let file = null; // { etag, body, checkedAt }
const behaviours = new Set(); // The table's behaviour versions we have already asked under.

/** `behaviour` is what the player's table says it runs. One we have not seen may have brought new cards or new text. */
export async function cardFile(behaviour) {
  const isNew = behaviour && !behaviours.has(behaviour) && behaviours.size < 100;
  if (file && !isNew && Date.now() - file.checkedAt < DAY_MS) return file;
  const response = await fetch(`${config.sandboxUrl}/v1/cards`, { headers: file ? { 'if-none-match': file.etag } : {} });
  if (response.status === 200) file = { etag: response.headers.get('etag') ?? '""', body: await response.text() };
  else if (!file) throw new Error(`no card file: ${response.status}`);
  file.checkedAt = Date.now();
  if (behaviour) behaviours.add(behaviour);
  return file;
}

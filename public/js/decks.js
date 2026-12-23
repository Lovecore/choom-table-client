// Decks as people write them, one card a line, and as the table takes them.
//
//   Legends
//   Goro Takemura: Hands Unclean
//   Main
//   3 Mantis Blades

const plain = (text) => text.normalize('NFC').toLowerCase().replace(/[‘’]/g, "'").trim();

const nameOf = (card) => (card.subtitle ? `${card.name}: ${card.subtitle}` : card.name);

/** Reads a written deck. `problems` names the lines that match no card; the table checks everything else. */
export function readDeck(text, name, cards) {
  const byName = new Map();
  for (const card of cards.values()) byName.set(plain(card.key), card).set(plain(nameOf(card)), card);
  const deck = { name, legends: [], main: [] };
  const problems = [];
  for (const line of text.split('\n')) {
    const [, copies, written] = /^\s*(?:(\d+)\s*x?\s+)?(.*?)\s*$/i.exec(line);
    if (!written || /^(legends|main)( deck)?:?$/i.test(written)) continue;
    const card = byName.get(plain(written));
    if (!card) problems.push(`No card is called "${written}"`);
    else if (card.type === 'Legend') deck.legends.push(card.key);
    else deck.main.push([card.key, Number(copies ?? 1)]);
  }
  return { deck, problems };
}

export function writeDeck(deck, cards) {
  const line = (key) => (cards.has(key) ? nameOf(cards.get(key)) : key);
  return ['Legends', ...deck.legends.map(line), '', 'Main', ...deck.main.map(([key, copies]) => `${copies} ${line(key)}`)].join('\n');
}

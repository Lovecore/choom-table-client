// Everything that differs from one machine to the next. The key is read here, on the server, and goes nowhere else.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const env = process.env;

/** Read again for every call, so that a new key works without a restart. */
export function readKey() {
  if (env.CHOOM_KEY) return env.CHOOM_KEY.trim();
  if (env.CHOOM_KEY_FILE) return readFileSync(env.CHOOM_KEY_FILE, 'utf8').trim();
  console.error('Set CHOOM_KEY_FILE to the file that holds your key (or CHOOM_KEY to the key itself).');
  process.exit(1);
}

/** The key says where the games are: a sandbox key makes rooms, a testing or live key finds people to play. */
function modeOf(key) {
  if (key.startsWith('choom_sbx_')) return 'sandbox';
  if (key.startsWith('choom_test_') || key.startsWith('choom_live_')) return 'cross-play';
  console.error('That is not a choom.gg key. One begins with choom_sbx_, choom_test_ or choom_live_.');
  process.exit(1);
}

export const config = {
  mode: modeOf(readKey()),
  port: Number(env.PORT ?? 4310),
  // Only this machine can reach the server. Put a proxy with HTTPS in front before anybody else plays.
  host: env.HOST ?? '127.0.0.1',
  secureCookie: env.HTTPS === '1',
  sandboxUrl: env.SANDBOX_URL ?? 'https://choom-devtable-gateway.choomgg.workers.dev',
  crossPlayUrl: env.CROSS_PLAY_URL ?? 'https://choom.gg/api/partner/v1',
  playersFile: env.PLAYERS_FILE ?? fileURLToPath(new URL('../data/players.json', import.meta.url)),
};

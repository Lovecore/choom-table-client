// The page's calls to its own server. It never calls choom.gg's own HTTP routes, and never sees the key.

export class ApiProblem extends Error {
  constructor(message, status, { problems = [], retryAt = null } = {}) {
    super(message);
    Object.assign(this, { status, problems, retryAt });
  }
}

async function call(method, path, body) {
  let response;
  try {
    response = await fetch(path, {
      method,
      headers: body && { 'content-type': 'application/json' },
      body: body && JSON.stringify(body),
    });
  } catch {
    throw new ApiProblem('The server does not answer.', 0);
  }
  const answer = await response.json().catch(() => ({}));
  if (!response.ok) throw new ApiProblem(answer.message ?? 'Something went wrong.', response.status, answer);
  return answer;
}

export const hello = (body) => call('POST', '/api/hello', body);
export const game = ({ refused = false } = {}) => call('GET', `/api/game${refused ? '?refused=1' : ''}`);
export const seek = (body) => call('POST', '/api/game', body);
export const leaveGame = () => call('DELETE', '/api/game');
export const result = (body) => call('POST', '/api/result', body);
export const report = (body) => call('POST', '/api/report', body);
export const dispute = (body) => call('POST', '/api/dispute', body);
export const forgetMe = () => call('DELETE', '/api/me');

/** The card file as a map from identity key to card. The browser keeps it and asks only whether it changed. */
export async function cards(behaviour) {
  const file = await call('GET', `/api/cards${behaviour ? `?behaviour=${encodeURIComponent(behaviour)}` : ''}`);
  return new Map(file.cards.map((card) => [card.key, card]));
}

/**
 * What `Table` takes its passes from. A live match uses the same function: only our server knows where a `table` comes
 * from. `null` means there is no table for this player any more.
 */
export async function getTable({ refused }) {
  const answer = await game({ refused });
  return answer.state === 'ready' ? answer.table : null;
}

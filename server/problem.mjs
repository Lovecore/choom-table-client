/** Something to tell the player, with the HTTP status our own server gives it. */
export class Problem extends Error {
  constructor(message, { status = 400, problems = [], retryAt = null } = {}) {
    super(message);
    Object.assign(this, { status, problems, retryAt });
  }
}

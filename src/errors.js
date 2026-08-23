/**
 * A problem with what the caller asked for, not with us or with an upstream
 * API — the local server maps these onto 4xx instead of 500.
 */
export class UserError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.name = "UserError";
    this.status = status;
  }
}

/** Not connected / expired credentials: fixable by running the auth flow. */
export class NotConnectedError extends UserError {
  constructor(message) {
    super(message, 409);
    this.name = "NotConnectedError";
  }
}

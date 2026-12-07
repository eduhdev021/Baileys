import { DisconnectReason } from '../Types/index.js';
/** Status codes after which reconnecting cannot help: the session is gone or another client took over. */
const FATAL_STATUS_CODES = new Set([
    DisconnectReason.loggedOut,
    DisconnectReason.forbidden,
    DisconnectReason.connectionReplaced,
    DisconnectReason.multideviceMismatch
]);
const MAX_BACKOFF_MS = 30000;
/**
 * The reconnect policy sockets created with `autoConnect: false` use by default.
 * - restart required (515, sent after pairing): reconnect at once
 * - logged out, forbidden, replaced by another client, multi-device mismatch: stop
 * - closed by `disconnect()`, `destroy()` or `logout()`: stop
 * - not paired yet (e.g. the QR codes ran out): stop, so a QR loop does not run forever
 * - anything else: back off 1s, 2s, 4s ... up to 30s, plus up to 250ms of jitter
 */
export const defaultReconnectPolicy = ({ statusCode, initiatedBy, attempt, isLoggedIn }) => {
    if (statusCode === DisconnectReason.restartRequired) {
        return 0;
    }
    if (initiatedBy === 'local' || (statusCode !== undefined && FATAL_STATUS_CODES.has(statusCode))) {
        return false;
    }
    if (!isLoggedIn) {
        return false;
    }
    const backoff = Math.min(MAX_BACKOFF_MS, 1000 * 2 ** Math.min(Math.max(attempt - 1, 0), 5));
    return backoff + Math.floor(Math.random() * 250);
};

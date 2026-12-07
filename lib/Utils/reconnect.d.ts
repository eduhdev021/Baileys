import type { ReconnectContext } from '../Types/Socket.js';
/**
 * The reconnect policy sockets created with `autoConnect: false` use by default.
 * - restart required (515, sent after pairing): reconnect at once
 * - logged out, forbidden, replaced by another client, multi-device mismatch: stop
 * - closed by `disconnect()`, `destroy()` or `logout()`: stop
 * - not paired yet (e.g. the QR codes ran out): stop
 * - anything else: back off 1s, 2s, 4s ... up to 30s, plus up to 250ms of jitter
 */
export function defaultReconnectPolicy(context: ReconnectContext): number | false;

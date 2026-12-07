/**
 * Where a socket is in its life:
 * - `idle`: created with `autoConnect: false`, `connect()` not called yet
 * - `connecting`: connection being opened / logging in
 * - `open`: logged in
 * - `closing`: the connection is being closed
 * - `reconnecting`: closed, a reconnect is scheduled
 * - `closed`: closed, `connect()` can open it again
 * - `destroyed`: released for good; it cannot connect again
 */
export type SocketStatus = 'idle' | 'connecting' | 'open' | 'closing' | 'reconnecting' | 'closed' | 'destroyed';
/** Who ended a connection: this process, the WhatsApp server, or the network/WebSocket. */
export type DisconnectInitiator = 'local' | 'server' | 'transport';
export type ReconnectContext = {
    /** the error that closed the connection */
    error: Error | undefined;
    /** the Boom/HttpError status code of `error`, if any (see `DisconnectReason`) */
    statusCode: number | undefined;
    /** who ended the connection */
    initiatedBy: DisconnectInitiator;
    /** 1 for the first reconnect after a connection opened or `connect()` was called */
    attempt: number;
    /** whether the account is paired (`creds.me` is set) */
    isLoggedIn: boolean;
};
/** Returns the delay in ms before reconnecting, or `false` to stay disconnected. */
export type ReconnectPolicy = (context: ReconnectContext) => number | false;
/** Root key the server's Noise certificate chain must lead back to. */
export type NoiseCertificateRoot = {
    /** 32-byte Curve25519 public key that signs the intermediate certificate */
    publicKey: Uint8Array;
    /** serial of the root, which the intermediate names as its issuer. Defaults to 0 */
    serial?: number;
};
/** Lifecycle options added to the socket config. */
export type SocketLifecycleConfig = {
    /**
     * Root key the server's Noise certificate chain must lead back to.
     * Leave unset to trust only WhatsApp's own root. Set it only for a mock or test server.
     */
    noiseCertificateRoot?: NoiseCertificateRoot;
    /**
     * `true` (default): the socket connects as soon as it is created and every close
     * destroys it (create a new one to reconnect), as in every release so far.
     * `false`: creating the socket does not connect — call `sock.connect()`. A closed socket
     * can connect again, caches/listeners survive, and it reconnects by itself according to `reconnect`.
     */
    autoConnect?: boolean;
    /**
     * Reconnect policy for sockets created with `autoConnect: false` (ignored otherwise).
     * - `true` or omitted: `defaultReconnectPolicy`
     * - `false`: never reconnect by itself
     * - a function: return the delay in ms before the next attempt, or `false` to stop
     */
    reconnect?: boolean | ReconnectPolicy;
};

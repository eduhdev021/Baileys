export class AbstractSocketClient {
    constructor(url: any, config: any);
    url: any;
    config: any;
    /** called when an async listener on this client rejects (instead of an unhandled rejection) */
    onListenerError?: (err: unknown, event: string | symbol) => void;
}

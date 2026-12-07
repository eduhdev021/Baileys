export function makeSocket(config: any): {
    type: string;
    ws: WebSocketClient;
    ev: {
        process(handler: any): () => void;
        emit(event: any, evData: any): any;
        isBuffering(): boolean;
        buffer: () => void;
        flush: () => boolean;
        createBufferedFunction(work: any): (...args: any[]) => Promise<any>;
        on: (...args: any[]) => any;
        off: (...args: any[]) => any;
        removeAllListeners: (...args: any[]) => any;
        destroy(): void;
    };
    authState: {
        creds: any;
        keys: {
            get: (type: any, ids: any) => Promise<any>;
            set: (data: any) => Promise<void>;
            isInTransaction: () => boolean;
            transactWith: <T>(scope: import("../Utils/auth-utils.js").TransactionScope, work: () => Promise<T>) => Promise<T>;
            /** @deprecated use transactWith */
            transaction: <T>(work: () => Promise<T>, key: string) => Promise<T>;
            disposeTransactionStorage: () => void;
        };
    };
    signalRepository: any;
    readonly user: any;
    generateMessageTag: () => string;
    query: (node: any, timeoutMs: any) => Promise<any>;
    waitForMessage: (msgId: any, timeoutMs?: any) => Promise<any>;
    waitForSocketOpen: () => Promise<void>;
    sendRawMessage: (data: any) => Promise<void>;
    sendNode: (frame: any) => Promise<void>;
    logout: (msg?: any) => Promise<void>;
    /** @param initiatedBy who ended the connection (default 'local') */
    end: (error?: any, initiatedBy?: import("../Types/Socket.js").DisconnectInitiator) => Promise<void>;
    getStatus: () => import("../Types/Socket.js").SocketStatus;
    /** Opens the connection (autoConnect: false). Resolves once logged in. */
    connect: () => Promise<void>;
    /** Closes the connection and keeps the socket for a later connect(). */
    disconnect: (error?: Error) => Promise<void>;
    /** Releases the socket for good. */
    destroy: (error?: Error) => Promise<void>;
    /** Runs once, when the socket is destroyed. */
    registerSocketEndHandler: (handler: (error: Error | undefined) => void | Promise<void>) => void;
    /** Runs every time a connection ends, before `connection: 'close'` is emitted. */
    registerConnectionEndHandler: (handler: (error: Error | undefined) => void | Promise<void>) => void;
    onUnexpectedError: (err: any, msg: any) => void;
    uploadPreKeys: (count?: number) => Promise<void>;
    uploadPreKeysToServerIfRequired: () => Promise<void>;
    digestKeyBundle: () => Promise<void>;
    rotateSignedPreKey: () => Promise<void>;
    requestPairingCode: (phoneNumber: any, customPairingCode: any) => Promise<any>;
    updateServerTimeOffset: ({ attrs }: {
        attrs: any;
    }) => void;
    sendUnifiedSession: () => Promise<void>;
    wamBuffer: BinaryInfo;
    /** Waits for the connection to WA to reach a state */
    waitForConnectionUpdate: (check: any, timeoutMs: any) => Promise<void>;
    sendWAMBuffer: (wamBuffer: any) => Promise<any>;
    executeUSyncQuery: (usyncQuery: any) => Promise<any>;
    onWhatsApp: (...phoneNumber: any[]) => Promise<any>;
    fetchAccountReachoutTimelock: () => Promise<{
        isActive: boolean;
        timeEnforcementEnds: Date | undefined;
        enforcementType: any;
    }>;
    fetchNewChatMessageCap: () => Promise<any>;
};
import { WebSocketClient } from './Client/index.js';
import { BinaryInfo } from '../WAM/BinaryInfo.js';

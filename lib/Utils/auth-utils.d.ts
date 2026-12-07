/**
 * Adds caching capability to a SignalKeyStore
 * @param store the store to add caching to
 * @param logger to log trace events
 * @param _cache cache store to use
 */
export function makeCacheableSignalKeyStore(store: any, logger: any, _cache?: any): {
    get(type: any, ids: any): Promise<any>;
    set(data: any): Promise<any>;
    clear(): Promise<void>;
    /** present when the wrapped store implements it; bypasses the cache */
    list?: (type: string) => AsyncIterable<readonly [string, any]>;
    listIds?: (type: string) => AsyncIterable<string>;
};
/** Marks a key store that already went through addTransactionCapability. */
export const TRANSACTION_CAPABLE: unique symbol;
/** Identifies one (type, id) record in the key store — the unit of locking. */
export type RecordRef = {
    type: string;
    id: string;
};
/** Every (type, id) the transaction reads or writes; locks are taken in sorted order. */
export type TransactionScope = {
    records: readonly RecordRef[];
};
export function addTransactionCapability(state: any, logger: any, { maxCommitRetries, delayBetweenTriesMs }: {
    maxCommitRetries: any;
    delayBetweenTriesMs: any;
}): {
    get: (type: any, ids: any) => Promise<any>;
    set: (data: any) => Promise<void>;
    isInTransaction: () => boolean;
    /** Run `work` in one transaction holding a lock on every record of `scope.records`. */
    transactWith: <T>(scope: TransactionScope, work: () => Promise<T>) => Promise<T>;
    /** @deprecated use `transactWith({ records: [{ type, id }] }, work)` */
    transaction: <T>(work: () => Promise<T>, key: string) => Promise<T>;
    list?: (type: string) => AsyncIterable<readonly [string, any]>;
    listIds?: (type: string) => AsyncIterable<string>;
    clear?: (type?: string) => any;
    disposeTransactionStorage: () => void;
    readonly [TRANSACTION_CAPABLE]: true;
};
export function assertMeId(creds: any): any;
export function initAuthCreds(): {
    noiseKey: {
        private: any;
        public: any;
    };
    pairingEphemeralKeyPair: {
        private: any;
        public: any;
    };
    signedIdentityKey: {
        private: any;
        public: any;
    };
    signedPreKey: {
        keyPair: {
            private: any;
            public: any;
        };
        signature: any;
        keyId: any;
    };
    registrationId: number;
    advSecretKey: any;
    processedHistoryMessages: never[];
    nextPreKeyId: number;
    firstUnuploadedPreKeyId: number;
    accountSyncCounter: number;
    accountSettings: {
        unarchiveChats: boolean;
    };
    registered: boolean;
    pairingCode: undefined;
    lastPropHash: undefined;
    routingInfo: undefined;
    additionalData: undefined;
};

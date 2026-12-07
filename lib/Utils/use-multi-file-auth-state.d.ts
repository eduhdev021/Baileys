export type SignalDataType = 'pre-key' | 'session' | 'sender-key' | 'sender-key-memory' | 'app-state-sync-key' | 'app-state-sync-version' | 'lid-mapping' | 'device-list' | 'tctoken' | 'identity-key';
/** Every record type a SignalKeyStore holds. */
export const SIGNAL_DATA_TYPES: readonly SignalDataType[];
/**
 * Thrown when an auth file exists but cannot be parsed and no valid `.bak` copy exists.
 * `path` is the offending file, `cause` the parse error.
 */
export class AuthFileCorruptError extends Error {
    constructor(path: string, cause: unknown);
    readonly name: 'AuthFileCorruptError';
    readonly code: 'AUTH_FILE_CORRUPT';
    readonly path: string;
    readonly cause: unknown;
}
/** Key store with enumeration — what every built-in auth state returns. */
export type EnumerableSignalKeyStore = {
    get: (type: SignalDataType | string, ids: string[]) => any;
    set: (data: any) => any;
    /** stream every [id, value] of a type */
    list: (type: SignalDataType) => AsyncIterable<readonly [string, any]>;
    /** stream every id of a type */
    listIds: (type: SignalDataType) => AsyncIterable<string>;
    /** delete every key (optionally only one type); creds are kept */
    clear: (type?: SignalDataType) => any;
};
/**
 * Stores the auth state in a folder, one file per key.
 * @deprecated For production prefer `useSqliteAuthState`; move a folder with `migrateAuthState`.
 */
export function useMultiFileAuthState(folder: string, logger?: any, opts?: {
    /** corrupt key file without a valid backup: 'throw' (default) or 'quarantine' (rename to .corrupt) */
    corruptKeys?: 'throw' | 'quarantine';
}): Promise<{
    state: {
        creds: any;
        keys: EnumerableSignalKeyStore;
    };
    saveCreds: () => Promise<any>;
}>;

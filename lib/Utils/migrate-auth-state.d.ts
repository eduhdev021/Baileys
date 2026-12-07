import type { SignalDataType } from './use-multi-file-auth-state.js';
type AuthLike = {
    creds: any;
    keys: any;
} | {
    state: {
        creds: any;
        keys: any;
    };
    saveCreds?: () => any;
};
export type MigrateAuthStateOptions = {
    /** source: AuthenticationState or the result of useXxxAuthState(); its keys must implement `list(type)` */
    from: AuthLike;
    /** destination: AuthenticationState or the result of useXxxAuthState() (its saveCreds() is called) */
    to: AuthLike;
    /** records buffered between a `list` pull and a `set` push (default 100) */
    batchSize?: number;
    /** skip ids already in the destination, so a failed run can resume (default true) */
    skipExisting?: boolean;
    /** compare the id sets of both sides after copying (default true) */
    verify?: boolean;
    logger?: any;
};
export type MigrateAuthStateResult = {
    creds: {
        copied: boolean;
        saved: boolean;
    };
    counts: Partial<Record<SignalDataType, number>>;
    verified: boolean;
    warnings: string[];
};
/**
 * Copies creds + every signal key record from one auth store to another without
 * re-pairing (e.g. useMultiFileAuthState → useSqliteAuthState).
 */
export function migrateAuthState(options: MigrateAuthStateOptions): Promise<MigrateAuthStateResult>;
export {};

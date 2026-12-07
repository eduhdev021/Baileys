import type { EnumerableSignalKeyStore } from './use-multi-file-auth-state.js';
export function useSqliteAuthState(dbPath: string | null, ownedDatabase?: any): Promise<{
    state: {
        creds: any;
        keys: EnumerableSignalKeyStore;
    };
    saveCreds: () => void;
    close: () => any;
}>;

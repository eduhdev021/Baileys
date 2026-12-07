import type { EnumerableSignalKeyStore } from './use-multi-file-auth-state.js';
export function useSingleFileAuthState(fileName: string): Promise<{
    state: {
        creds: any;
        keys: EnumerableSignalKeyStore;
    };
    saveCreds: () => any;
    flush: () => any;
}>;

export function makeMutex(): {
    mutex<T>(code: () => Promise<T> | T): Promise<T>;
};
export type Mutex = ReturnType<typeof makeMutex>;
export type KeyedMutex = {
    /** Run `task` after earlier tasks with the same key, and after any earlier unkeyed call. */
    mutex<T>(key: string, task: () => Promise<T> | T): Promise<T>;
    /**
     * @deprecated Pass a key. Without one the task runs exclusively against every key
     * (the single-lock behaviour these mutexes had before) and `BAILEYS_UNKEYED_MUTEX` is emitted once.
     */
    mutex<T>(task: () => Promise<T> | T): Promise<T>;
    /** number of keys with queued or running work (diagnostics) */
    readonly size: number;
};
export function makeKeyedMutex(opts?: {
    /** emit BAILEYS_UNKEYED_MUTEX on unkeyed calls (default true) */
    warnUnkeyed?: boolean;
}): KeyedMutex;

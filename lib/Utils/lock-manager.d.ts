/** One unit of locking — a (namespace, id) pair. */
export type LockRef = {
    namespace: string;
    id: string;
};
export type LockManager = {
    /** Run `work` while holding the lock on a single ref. */
    withLock<T>(ref: LockRef, work: () => Promise<T> | T): Promise<T>;
    /** Run `work` holding every ref; acquired in sorted order, so overlapping sets never deadlock. */
    withLocks<T>(refs: readonly LockRef[], work: () => Promise<T> | T): Promise<T>;
    /** diagnostics only */
    isLocked(ref: LockRef): boolean;
    readonly size: number;
};
export function makeLockManager(): LockManager;

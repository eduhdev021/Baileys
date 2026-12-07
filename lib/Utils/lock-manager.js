import { makeKeyedMutex } from './make-mutex.js';
const refKey = (r) => `${r.namespace}\0${r.id}`;
/**
 * Lock manager on top of the keyed mutex. Canonical lock-acquisition surface of the
 * auth/transaction layer: `withLocks` acquires in a deterministic sorted order, so
 * two callers asking for overlapping sets in different orders can never deadlock.
 */
export const makeLockManager = () => {
    const km = makeKeyedMutex({ warnUnkeyed: false });
    const heldCounts = new Map();
    const noteHeld = (key) => heldCounts.set(key, (heldCounts.get(key) ?? 0) + 1);
    const noteReleased = (key) => {
        const next = (heldCounts.get(key) ?? 1) - 1;
        if (next <= 0)
            heldCounts.delete(key);
        else
            heldCounts.set(key, next);
    };
    const withSingleLock = (key, work) => km.mutex(key, async () => {
        noteHeld(key);
        try {
            return await work();
        }
        finally {
            noteReleased(key);
        }
    });
    return {
        withLock: (ref, work) => withSingleLock(refKey(ref), work),
        withLocks(refs, work) {
            if (!refs.length)
                return Promise.resolve().then(work);
            const keys = [...new Set(refs.map(refKey))].sort();
            const acquire = (i) => withSingleLock(keys[i], i === keys.length - 1 ? work : () => acquire(i + 1));
            return acquire(0);
        },
        isLocked: (ref) => heldCounts.has(refKey(ref)),
        get size() {
            return heldCounts.size;
        }
    };
};

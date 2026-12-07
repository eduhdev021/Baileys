import { createMutex } from '../Addon/index.js';
import { emitBaileysWarning } from './deprecation.js';
export const makeMutex = () => {
    const mutex = createMutex();
    return {
        mutex(code) {
            return mutex.runExclusive(code);
        }
    };
};
/**
 * Mutex with one lock per key (e.g. one per chat jid).
 * - `mutex(key, task)` runs `task` after earlier tasks with the same key, and after
 *   any earlier unkeyed call. Different keys run in parallel.
 * - `mutex(task)` (deprecated) runs `task` exclusively against every key — the single
 *   lock behaviour these mutexes had before. Emits `BAILEYS_UNKEYED_MUTEX` once.
 */
export const makeKeyedMutex = (opts = {}) => {
    const { warnUnkeyed = true } = opts;
    const tails = new Map();
    // tail of the latest unkeyed call; keyed calls that arrive after it wait for it
    let exclusiveTail;
    const runKeyed = async (key, task) => {
        const previous = tails.get(key);
        const gate = exclusiveTail;
        let release;
        const tail = new Promise(resolve => {
            release = resolve;
        });
        tails.set(key, tail);
        try {
            await previous;
            await gate;
            return await task();
        }
        finally {
            // keep a later caller's tail so new arrivals queue behind it
            if (tails.get(key) === tail)
                tails.delete(key);
            release();
        }
    };
    const runExclusive = async (task) => {
        if (warnUnkeyed) {
            emitBaileysWarning('BAILEYS_UNKEYED_MUTEX', 'Calling a keyed mutex (sock.messageMutex, receiptMutex, appStatePatchMutex) without a key is deprecated. It now locks every key at once; pass a key, e.g. mutex(jid, task).');
        }
        // everything that arrived before this call, keyed or not
        const earlier = [...tails.values(), exclusiveTail];
        let release;
        const tail = new Promise(resolve => {
            release = resolve;
        });
        exclusiveTail = tail;
        try {
            await Promise.all(earlier);
            return await task();
        }
        finally {
            if (exclusiveTail === tail)
                exclusiveTail = undefined;
            release();
        }
    };
    return {
        mutex(keyOrTask, task) {
            if (typeof keyOrTask === 'function')
                return runExclusive(keyOrTask);
            return runKeyed(String(keyOrTask), task);
        },
        /** number of keys with queued or running work (diagnostics) */
        get size() {
            return tails.size;
        }
    };
};

import { SIGNAL_DATA_TYPES } from './use-multi-file-auth-state.js';
/**
 * Accepts an AuthenticationState (`{ creds, keys }`) or the object returned by the
 * auth-state helpers (`{ state, saveCreds }`).
 */
const unwrap = (input, side) => {
    const state = input?.state && input.state.creds ? input.state : input;
    if (!state?.creds || !state?.keys) {
        throw new TypeError(`migrateAuthState: "${side}" must be an AuthenticationState ({ creds, keys }) or the result of useXxxAuthState()`);
    }
    return { state, saveCreds: typeof input?.saveCreds === 'function' ? input.saveCreds : undefined };
};
/**
 * Copies a full authentication state (creds + every signal key record) from one store to
 * another without re-pairing — e.g. from the deprecated `useMultiFileAuthState` to
 * `useSqliteAuthState`.
 *
 * ```js
 * const from = await useMultiFileAuthState('auth_info')
 * const to = await useSqliteAuthState('auth.db')
 * const result = await migrateAuthState({ from, to })
 * // result → { creds: { copied, saved }, counts: { session: 120, ... }, verified, warnings }
 * ```
 *
 * - `from.keys` must implement `list(type)` (every built-in store does).
 * - The source is never mutated.
 * - Writes are upserts; with `skipExisting` (default) a failed run can simply be re-run.
 * - If `to` is the `{ state, saveCreds }` wrapper, `saveCreds()` is called after the creds copy.
 */
export async function migrateAuthState({ from: fromInput, to: toInput, batchSize = 100, skipExisting = true, verify = true, logger }) {
    const { state: from } = unwrap(fromInput, 'from');
    const { state: to, saveCreds } = unwrap(toInput, 'to');
    if (!from.keys.list) {
        throw new Error('migrateAuthState: source store does not implement `list(type)`. Upgrade the source adapter or supply the records manually.');
    }
    const result = {
        creds: { copied: false, saved: false },
        counts: {},
        verified: false,
        warnings: []
    };
    // 1. creds: copy in place so references held by the destination stay valid
    Object.assign(to.creds, from.creds);
    result.creds.copied = true;
    if (saveCreds) {
        await saveCreds();
        result.creds.saved = true;
    }
    logger?.info?.('migrateAuthState: creds copied');
    // 2. per-type record migration
    for (const type of SIGNAL_DATA_TYPES) {
        let batch = {};
        let batchCount = 0;
        let total = 0;
        // destination errors must reject the migration, so flush is not inside the listing try/catch
        const flush = async () => {
            if (!batchCount)
                return;
            await to.keys.set({ [type]: batch });
            total += batchCount;
            batch = {};
            batchCount = 0;
        };
        let existingIds = null;
        if (skipExisting && to.keys.listIds) {
            existingIds = new Set();
            try {
                for await (const id of to.keys.listIds(type))
                    existingIds.add(id);
            }
            catch (e) {
                result.warnings.push(`failed to enumerate existing destination ids for ${type}: ${String(e)}`);
                existingIds = null;
            }
        }
        // source-side errors are recoverable: warn and continue with the next type
        let pendingFlushError;
        try {
            for await (const [id, value] of from.keys.list(type)) {
                if (existingIds?.has(id))
                    continue;
                batch[id] = value;
                batchCount++;
                if (batchCount >= batchSize) {
                    try {
                        await flush();
                    }
                    catch (err) {
                        pendingFlushError = err;
                        break;
                    }
                }
            }
        }
        catch (e) {
            result.warnings.push(`failed to enumerate source records for ${type}: ${String(e)}`);
        }
        if (pendingFlushError)
            throw pendingFlushError;
        await flush();
        result.counts[type] = total;
        logger?.info?.({ type, count: total }, 'migrateAuthState: copied type');
    }
    // 3. verify (best effort)
    if (verify) {
        result.verified = await verifyMigration(from, to, logger, result.warnings);
    }
    logger?.info?.({ counts: result.counts, verified: result.verified, warnings: result.warnings.length }, 'migrateAuthState: done');
    return result;
}
async function verifyMigration(from, to, logger, warnings) {
    if (!from.keys.listIds && !from.keys.list)
        return false;
    if (!to.keys.listIds && !to.keys.list)
        return false;
    let ok = true;
    for (const type of SIGNAL_DATA_TYPES) {
        const fromIds = await collectIds(from, type);
        const toIds = await collectIds(to, type);
        if (fromIds === null || toIds === null) {
            warnings.push(`verification skipped for ${type}: unable to enumerate one side`);
            ok = false;
            continue;
        }
        for (const id of fromIds) {
            if (!toIds.has(id)) {
                warnings.push(`destination missing ${type}:${id}`);
                ok = false;
            }
        }
        for (const id of toIds) {
            if (!fromIds.has(id)) {
                warnings.push(`destination has unexpected ${type}:${id}`);
                ok = false;
            }
        }
    }
    logger?.info?.({ ok }, 'migrateAuthState: verification complete');
    return ok;
}
async function collectIds(state, type) {
    const out = new Set();
    try {
        if (state.keys.listIds) {
            for await (const id of state.keys.listIds(type))
                out.add(id);
        }
        else if (state.keys.list) {
            for await (const [id] of state.keys.list(type))
                out.add(id);
        }
        else {
            return null;
        }
        return out;
    }
    catch {
        return null;
    }
}

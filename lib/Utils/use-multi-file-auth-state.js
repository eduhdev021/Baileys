import { mkdir, open, readdir, readFile, rename, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { proto } from '../../WAProto/index.js';
import { createMutex } from '../Addon/index.js';
import { initAuthCreds } from './auth-utils.js';
import { emitBaileysWarning } from './deprecation.js';
import { BufferJSON, serializeAuthValue } from './generics.js';
/**
 * Thrown when an auth file exists but cannot be parsed and no valid `.bak` copy exists
 * (usually a torn write from a crash). Previously such a file was silently treated as
 * missing, which for creds.json meant starting a brand new (unpaired) session.
 * The parse error is in `cause`, the offending file in `path`.
 */
export class AuthFileCorruptError extends Error {
    constructor(path, cause) {
        super(`Auth file is corrupt or unreadable: ${path}`, { cause });
        this.name = 'AuthFileCorruptError';
        this.code = 'AUTH_FILE_CORRUPT';
        this.path = path;
        this.cause = cause;
    }
}
/** Every record type a SignalKeyStore holds (used for enumeration / migration). */
export const SIGNAL_DATA_TYPES = Object.freeze([
    'pre-key',
    'session',
    'sender-key',
    'sender-key-memory',
    'app-state-sync-key',
    'app-state-sync-version',
    'lid-mapping',
    'device-list',
    'tctoken',
    'identity-key'
]);
// Refactored useMultiFileAuthState with atomic writes and per-file mutex for better stability and RAM consumption
const WRITE_BATCH = 32;
const locks = new Map();
const noop = () => { };
/**
 * Report a value that cannot be persisted. Skipping it (instead of throwing) keeps the
 * whole commit alive: a single bad entry must never abort message sends or crash the
 * socket with ERR_INVALID_ARG_TYPE. The log includes the write origin so the culprit
 * writer can be identified from the user's logs.
 */
const warnedUnpersistable = new Set();
const warnUnpersistable = (logger, category, id, value, path, reason) => {
    // warn once per category/id/reason — a repeated value would otherwise spam
    // the user's console on every send
    const dedupeKey = `${category}|${id}|${reason}`;
    if (warnedUnpersistable.size > 500)
        warnedUnpersistable.clear();
    if (warnedUnpersistable.has(dedupeKey))
        return;
    warnedUnpersistable.add(dedupeKey);
    let origin = '';
    try {
        origin = new Error().stack
            ?.split('\n')
            .slice(4, 8)
            .map((l) => l.trim())
            .join(' <- ') || '';
    }
    catch { }
    const info = {
        category,
        id: String(id),
        valueType: typeof value,
        isProtoInstance: !!value?.toJSON && !!value?.$type,
        file: path,
        reason,
        origin
    };
    try {
        if (logger?.warn) {
            logger.warn(info, 'skipping unpersistable auth-state value');
        }
        else {
            console.warn('[baileys:auth-state] skipping unpersistable value:', info);
        }
    }
    catch { }
};
const withLock = async (path, fn) => {
    let entry = locks.get(path);
    if (!entry)
        locks.set(path, entry = { mutex: createMutex(), refs: 0 });
    entry.refs++;
    try {
        return await entry.mutex.runExclusive(fn);
    }
    finally {
        if (!--entry.refs)
            locks.delete(path);
    }
};
const writeAtomic = async (path, json, durable) => {
    // last-resort guard: a non-string can never reach fs.writeFile here, otherwise it
    // would throw ERR_INVALID_ARG_TYPE and kill the surrounding send/receive flow
    if (typeof json !== 'string')
        return;
    const tmp = path + '.tmp';
    const fh = await open(tmp, 'w');
    try {
        await fh.writeFile(json);
        if (durable)
            await fh.datasync();
    }
    finally {
        await fh.close();
    }
    // rotate the previous good file to .bak; a crash between the two renames leaves
    // the .bak in place and readJson recovers from it
    await rename(path, path + '.bak').catch((err) => {
        if (err.code !== 'ENOENT')
            throw err;
    });
    await rename(tmp, path);
};
const unlinkIgnoreMissing = (path) => unlink(path).catch((err) => {
    if (err.code !== 'ENOENT')
        throw err;
});
/** read + parse with explicit outcomes: only a JSON failure is "corrupt", other I/O errors are rethrown */
const tryReadAndParse = async (path) => {
    let raw;
    try {
        raw = await readFile(path, 'utf-8');
    }
    catch (err) {
        if (err.code === 'ENOENT')
            return { kind: 'missing' };
        throw err;
    }
    try {
        if (!raw.trim())
            throw new SyntaxError('empty file');
        return { kind: 'ok', value: JSON.parse(raw, BufferJSON.reviver) };
    }
    catch (cause) {
        return { kind: 'corrupt', cause };
    }
};
/**
 * @param onCorrupt 'throw' → AuthFileCorruptError; 'quarantine' → rename to .corrupt and return null
 */
const readJson = (path, onCorrupt = 'throw', logger) => withLock(path, async () => {
    const bak = path + '.bak';
    const primary = await tryReadAndParse(path);
    if (primary.kind === 'ok')
        return primary.value;
    const backup = await tryReadAndParse(bak);
    if (backup.kind === 'ok') {
        logger?.warn?.({ path, reason: primary.kind }, 'auth file unreadable, recovered from .bak');
        return backup.value;
    }
    if (primary.kind === 'missing' && backup.kind === 'missing')
        return null;
    const badPath = primary.kind === 'corrupt' ? path : bak;
    const cause = primary.kind === 'corrupt' ? primary.cause : backup.cause;
    if (onCorrupt === 'quarantine') {
        logger?.warn?.({ path: badPath }, 'auth file corrupt, quarantined as .corrupt');
        await rename(badPath, badPath + '.corrupt').catch(noop);
        return null;
    }
    throw new AuthFileCorruptError(badPath, cause);
});
const fixFileName = (file) => file.replace(/\//g, '__').replace(/\\/g, '__').replace(/:/g, '-');
/**
 * Reverse fixFileName for the only id spaces that use the mangled characters:
 * - sender-key ids are `${groupId}::${signalAddr}` — group ids carry at most one literal
 *   `-`, so `--` is unambiguously the mangled `::`
 * - app-state-sync-key ids are standard base64 (no `_`), so `__` is the mangled `/`
 * Every other type is identity (tctoken's `__index` sentinel must stay intact).
 */
const decodeIdForType = (type, encodedId) => {
    if (type === 'sender-key')
        return encodedId.replace(/--/g, '::');
    if (type === 'app-state-sync-key')
        return encodedId.replace(/__/g, '/');
    return encodedId;
};
/**
 * Stores the full authentication state in a folder, one file per key.
 *
 * @deprecated For production prefer `useSqliteAuthState` (atomic transactions, cross-process
 * safe, faster cold start). Migrate an existing folder with `migrateAuthState`.
 * Still supported and hardened:
 *   - writes go through `*.tmp` + rename, rotating the previous good file to `.bak`;
 *   - an unparseable file falls back to its `.bak`; if that also fails an
 *     `AuthFileCorruptError` is thrown (instead of silently starting a fresh session);
 *   - `keys.list` / `keys.listIds` / `keys.clear` so `migrateAuthState` can enumerate it.
 *
 * @param opts.corruptKeys what to do with a corrupt *key* file without a valid backup:
 *   'throw' (default) or 'quarantine' (rename to .corrupt, treat as missing). creds.json always throws.
 */
export const useMultiFileAuthState = async (folder, logger, opts = {}) => {
    emitBaileysWarning('BAILEYS_MULTI_FILE_AUTH_STATE', 'useMultiFileAuthState is deprecated for production use. Prefer useSqliteAuthState; move an existing folder with migrateAuthState({ from, to }).');
    const corruptKeys = opts.corruptKeys === 'quarantine' ? 'quarantine' : 'throw';
    try {
        await mkdir(folder, { recursive: true });
    }
    catch (err) {
        if (err.code === 'EEXIST' || err.code === 'ENOTDIR')
            throw new Error(`Found something that is not a directory at ${folder}, either delete it or specify a different location`);
        throw err;
    }
    const pathOf = (file) => join(folder, fixFileName(file));
    const credsPath = pathOf('creds.json');
    const creds = await readJson(credsPath, 'throw', logger) ?? initAuthCreds();
    async function* iterateType(type) {
        const entries = await readdir(folder);
        const prefix = `${fixFileName(type)}-`;
        // a type whose name extends this one (sender-key-memory for sender-key) shares the prefix
        const longerPrefixes = SIGNAL_DATA_TYPES
            .filter(other => other !== type && other.startsWith(`${type}-`))
            .map(other => `${fixFileName(other)}-`);
        for (const filename of entries) {
            // .tmp / .bak / .corrupt artifacts do not end with .json
            if (!filename.startsWith(prefix) || !filename.endsWith('.json'))
                continue;
            if (longerPrefixes.some(p => filename.startsWith(p)))
                continue;
            const encodedId = filename.slice(prefix.length, -'.json'.length);
            yield { id: decodeIdForType(type, encodedId), path: join(folder, filename) };
        }
    }
    const parseValue = (type, value) => (type === 'app-state-sync-key' && value
        ? proto.Message.AppStateSyncKeyData.fromObject(value)
        : value);
    let lastCreds;
    return {
        state: {
            creds,
            keys: {
                get: async (type, ids) => {
                    const data = {};
                    await Promise.all(ids.map(async (id) => {
                        const value = parseValue(type, await readJson(pathOf(`${type}-${id}.json`), corruptKeys, logger));
                        if (value !== null && value !== undefined) {
                            data[id] = value;
                        }
                    }));
                    return data;
                },
                set: async (data) => {
                    const tasks = [];
                    for (const category in data) {
                        const items = data[category];
                        for (const id in items) {
                            const value = items[id];
                            const path = pathOf(`${category}-${id}.json`);
                            // a function/symbol is truthy but can never be serialized (JSON.stringify
                            // returns undefined for it) — it used to crash the whole commit with
                            // ERR_INVALID_ARG_TYPE. Skip it and warn; deleting the file would
                            // silently destroy valid state.
                            if (value === undefined || typeof value === 'function' || typeof value === 'symbol') {
                                warnUnpersistable(logger, category, id, value, path, value === undefined ? 'value is undefined' : 'value is a function/symbol');
                                continue;
                            }
                            tasks.push(value
                                ? () => withLock(path, () => writeAtomic(path, serializeAuthValue(value, (reason) => warnUnpersistable(logger, category, id, value, path, reason)), false))
                                // remove the companions too, otherwise readJson would resurrect
                                // the deleted value from its .bak on the next get
                                : () => withLock(path, () => Promise.all([
                                    unlinkIgnoreMissing(path),
                                    unlinkIgnoreMissing(path + '.tmp'),
                                    unlinkIgnoreMissing(path + '.bak')
                                ])));
                        }
                    }
                    for (let i = 0; i < tasks.length; i += WRITE_BATCH) {
                        await Promise.all(tasks.slice(i, i + WRITE_BATCH).map((run) => run()));
                    }
                },
                /** delete every key file (optionally of one type) — creds.json is kept */
                clear: async (type) => {
                    const entries = await readdir(folder).catch(() => []);
                    const prefix = type ? `${fixFileName(type)}-` : '';
                    const longerPrefixes = type
                        ? SIGNAL_DATA_TYPES.filter(o => o !== type && o.startsWith(`${type}-`)).map(o => `${fixFileName(o)}-`)
                        : [];
                    await Promise.all(entries
                        .filter(f => !f.startsWith('creds.json') &&
                        (f.endsWith('.json') || f.endsWith('.json.tmp') || f.endsWith('.json.bak')) &&
                        f.startsWith(prefix) &&
                        !longerPrefixes.some(p => f.startsWith(p)))
                        .map(f => withLock(join(folder, f.replace(/\.(tmp|bak)$/, '')), () => unlinkIgnoreMissing(join(folder, f)))));
                },
                list: async function* (type) {
                    for await (const entry of iterateType(type)) {
                        const value = parseValue(type, await readJson(entry.path, corruptKeys, logger));
                        if (value !== null && value !== undefined) {
                            yield [entry.id, value];
                        }
                    }
                },
                listIds: async function* (type) {
                    for await (const entry of iterateType(type)) {
                        yield entry.id;
                    }
                }
            }
        },
        saveCreds: () => {
            const json = serializeAuthValue(creds, (reason) => warnUnpersistable(logger, 'creds', 'creds', creds, credsPath, reason));
            if (json === undefined || json === lastCreds)
                return Promise.resolve();
            return withLock(credsPath, async () => {
                await writeAtomic(credsPath, json, true);
                lastCreds = json;
            });
        }
    };
};

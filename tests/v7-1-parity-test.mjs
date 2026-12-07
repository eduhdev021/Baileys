/**
 * Behavioral tests for the features ported from Baileys 7.1.0:
 *  - keyed mutexes (+ BAILEYS_UNKEYED_MUTEX), lock manager
 *  - record-scoped transactions: keys.transactWith({ records }, work)
 *  - SignalKeyStore list / listIds / clear (multi-file, single-file, sqlite)
 *  - useMultiFileAuthState hardening: .bak rotation, AuthFileCorruptError
 *  - migrateAuthState
 *  - query timeouts → 408, duplicate pending id → 409
 *  - connection lifecycle: autoConnect: false, connect() / disconnect() / destroy(), reconnect policy
 *
 * No WhatsApp connection required: the socket tests use a local WebSocket server.
 * SQLite tests run when node:sqlite (Node >= 22.13), bun or better-sqlite3 is available
 * (BETTER_SQLITE3_PATH=/path/to/node_modules/better-sqlite3 also works).
 *
 * Run: node tests/v7-1-parity-test.mjs
 */
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { WebSocketServer } from 'ws';
import makeWASocketImport, {
    AuthFileCorruptError,
    DisconnectReason,
    SIGNAL_DATA_TYPES,
    TRANSACTION_CAPABLE,
    addTransactionCapability,
    defaultReconnectPolicy,
    initAuthCreds,
    makeKeyedMutex,
    makeLockManager,
    migrateAuthState,
    useMultiFileAuthState,
    useSingleFileAuthState,
    useSqliteAuthState
} from '../lib/index.js';

const require = createRequire(import.meta.url);
// ESM default export, or module.exports when this file is pointed at the CJS build
const makeWASocket = makeWASocketImport.default ?? makeWASocketImport;
let pass = 0, fail = 0, skip = 0;
const ok = (name, cond, detail = '') => {
    if (cond) { pass++; console.log(`  PASS ${name}`); }
    else { fail++; console.log(`  FAIL ${name} ${detail}`); }
};
const skipped = (name, why) => { skip++; console.log(`  SKIP ${name} (${why})`); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const rejects = async (p) => { try { await p; return undefined; } catch (e) { return e; } };
const collect = async (it) => { const out = []; for await (const x of it) out.push(x); return out; };
const silentLogger = { level: 'silent', child() { return this; }, trace() {}, debug() {}, info() {}, warn() {}, error() {}, fatal() {} };
const warnings = [];
process.on('warning', w => warnings.push(w));
const memoryStore = () => {
    const data = {};
    return {
        data,
        get: async (type, ids) => Object.fromEntries(ids.filter(id => data[type]?.[id] != null).map(id => [id, data[type][id]])),
        set: async (set) => {
            for (const type in set) for (const id in set[type]) {
                data[type] ??= {};
                if (set[type][id] == null) delete data[type][id];
                else data[type][id] = set[type][id];
            }
        },
        list: async function* (type) { for (const [id, v] of Object.entries(data[type] || {})) yield [id, v]; },
        listIds: async function* (type) { for (const id of Object.keys(data[type] || {})) yield id; }
    };
};
const dir = await mkdtemp(join(tmpdir(), 'baileys-v71-'));

console.log('== keyed mutex ==');
{
    const m = makeKeyedMutex();
    const log = [];
    const task = (name, ms) => async () => { log.push(`${name}:start`); await sleep(ms); log.push(`${name}:end`); };
    await Promise.all([m.mutex('a', task('a1', 30)), m.mutex('a', task('a2', 1)), m.mutex('b', task('b1', 1))]);
    ok('same key serializes', log.indexOf('a1:end') < log.indexOf('a2:start'));
    ok('different keys run in parallel', log.indexOf('b1:end') < log.indexOf('a1:end'));
    log.length = 0;
    const p1 = m.mutex('x', task('x', 20));
    const p2 = m.mutex(task('global', 1));
    const p3 = m.mutex('y', task('y', 1));
    await Promise.all([p1, p2, p3]);
    ok('unkeyed call waits for every earlier key', log.indexOf('x:end') < log.indexOf('global:start'));
    ok('keyed call after unkeyed waits for it', log.indexOf('global:end') < log.indexOf('y:start'));
    await sleep(5);
    ok('BAILEYS_UNKEYED_MUTEX emitted once', warnings.filter(w => w.code === 'BAILEYS_UNKEYED_MUTEX').length === 1);
    ok('map pruned after work', m.size === 0);
}

console.log('== lock manager ==');
{
    const lm = makeLockManager();
    const a = { namespace: 'session', id: 'a' }, b = { namespace: 'session', id: 'b' };
    const res = await Promise.race([
        Promise.all([
            lm.withLocks([a, b], async () => { await sleep(10); return 1; }),
            lm.withLocks([b, a], async () => { await sleep(10); return 2; })
        ]),
        sleep(1000).then(() => 'deadlock')
    ]);
    ok('opposite acquisition order does not deadlock', Array.isArray(res));
    ok('isLocked false when idle', !lm.isLocked(a));
}

console.log('== transactWith / transaction ==');
{
    const store = memoryStore();
    const keys = addTransactionCapability(store, silentLogger, { maxCommitRetries: 1, delayBetweenTriesMs: 1 });
    ok('marked TRANSACTION_CAPABLE', keys[TRANSACTION_CAPABLE] === true);
    await keys.transactWith({ records: [{ type: 'session', id: 'u1.0' }] }, async () => {
        await keys.set({ session: { 'u1.0': Buffer.from('s1') } });
        ok('read-your-writes inside tx', (await keys.get('session', ['u1.0']))['u1.0']?.toString() === 's1');
        ok('not committed before the end', store.data.session?.['u1.0'] === undefined);
    });
    ok('committed after transactWith', store.data.session['u1.0'].toString() === 's1');
    await rejects(keys.transactWith({ records: [{ type: 'session', id: 'u2.0' }] }, async () => {
        await keys.set({ session: { 'u2.0': Buffer.from('x') } });
        throw new Error('boom');
    }));
    ok('rolled back on error', store.data.session['u2.0'] === undefined);
    // same record from two concurrent transactions → serialized
    const order = [];
    await Promise.all([
        keys.transactWith({ records: [{ type: 'session', id: 'r' }] }, async () => { order.push('t1'); await sleep(20); order.push('t1-end'); }),
        keys.transactWith({ records: [{ type: 'session', id: 'r' }] }, async () => { order.push('t2'); })
    ]);
    ok('same record serializes', order.join() === 't1,t1-end,t2');
    // nested: same record re-entry is allowed, a new record is acquired, everything commits together
    await keys.transactWith({ records: [{ type: 'session', id: 'n1' }] }, async () => {
        await keys.transactWith({ records: [{ type: 'session', id: 'n1' }, { type: 'sender-key', id: 'g::n::0' }] }, async () => {
            await keys.set({ 'sender-key': { 'g::n::0': Buffer.from('sk') } });
        });
        ok('nested writes wait for the outermost commit', store.data['sender-key']?.['g::n::0'] === undefined);
    });
    ok('nested writes committed with the outer tx', store.data['sender-key']['g::n::0'].toString() === 'sk');
    // legacy string-keyed API still works
    const legacy = await keys.transaction(async () => { await keys.set({ tctoken: { j: { token: Buffer.from('t') } } }); return 42; }, 'some-key');
    ok('legacy transaction(work, key) still works', legacy === 42 && store.data.tctoken.j);
    // detached write after the transaction ended is ignored (not leaked into the store)
    let late;
    await keys.transactWith({ records: [{ type: 'session', id: 'late' }] }, async () => {
        late = (async () => { await sleep(20); await keys.set({ session: { late: Buffer.from('zombie') } }); })();
    });
    await late;
    ok('write after the tx ended is ignored', store.data.session.late === undefined);
    ok('list / listIds pass through', (await collect(keys.listIds('session'))).includes('u1.0') && (await collect(keys.list('session'))).length >= 1);
    await rejects(keys.transactWith({ records: [{ type: 'session' }] }, async () => {})).then(e => ok('records must be { type, id }', e instanceof TypeError));
}

console.log('== useMultiFileAuthState: list / .bak / AuthFileCorruptError ==');
const multiDir = join(dir, 'multi');
{
    const { state, saveCreds } = await useMultiFileAuthState(multiDir);
    await sleep(5);
    ok('deprecation warning emitted', warnings.some(w => w.code === 'BAILEYS_MULTI_FILE_AUTH_STATE'));
    state.creds.me = { id: '5511999999999:2@s.whatsapp.net', name: 'test' };
    await saveCreds();
    await state.keys.set({
        session: { '5511999999999.0': Buffer.from('sess-a'), '123_1.3': Buffer.from('sess-b') },
        'sender-key': { '120363000000000000@g.us::5511999999999::0': Buffer.from('sk') },
        'sender-key-memory': { '120363000000000000@g.us': { '5511@s.whatsapp.net': true } },
        'app-state-sync-key': { 'AAAA/bb+=': { keyData: Buffer.from('k'), timestamp: 1 } },
        'pre-key': { 1: { public: Buffer.alloc(32, 1), private: Buffer.alloc(32, 2) } },
        'lid-mapping': { '5511999999999': '123', '123_reverse': '5511999999999' }
    });
    ok('listIds(session)', (await collect(state.keys.listIds('session'))).sort().join() === '123_1.3,5511999999999.0');
    ok('listIds(sender-key) decodes :: and skips sender-key-memory', (await collect(state.keys.listIds('sender-key'))).join() === '120363000000000000@g.us::5511999999999::0');
    ok('listIds(app-state-sync-key) decodes /', (await collect(state.keys.listIds('app-state-sync-key'))).join() === 'AAAA/bb+=');
    const listed = await collect(state.keys.list('sender-key-memory'));
    ok('list(type) yields [id, value]', listed.length === 1 && listed[0][1]['5511@s.whatsapp.net'] === true);
    // rewrite → previous version rotated to .bak
    await state.keys.set({ session: { '5511999999999.0': Buffer.from('sess-a2') } });
    const files = await readdir(multiDir);
    ok('.bak created on rewrite', files.includes('session-5511999999999.0.json.bak'));
    // corrupt the main file → recovered from .bak
    await writeFile(join(multiDir, 'session-5511999999999.0.json'), '{"type":"Buf');
    const rec = await state.keys.get('session', ['5511999999999.0']);
    ok('corrupt file recovered from .bak', rec['5511999999999.0']?.toString() === 'sess-a');
    // corrupt both → AuthFileCorruptError
    await writeFile(join(multiDir, 'session-5511999999999.0.json.bak'), '');
    const err = await rejects(state.keys.get('session', ['5511999999999.0']));
    ok('corrupt + no valid backup → AuthFileCorruptError', err instanceof AuthFileCorruptError && err.path.endsWith('session-5511999999999.0.json'));
    // deleting removes the companions too (no resurrection from .bak)
    await state.keys.set({ session: { '5511999999999.0': null } });
    ok('delete removes .json + .bak', !(await readdir(multiDir)).some(f => f.startsWith('session-5511999999999.0')));
    // clear(type)
    await state.keys.clear('lid-mapping');
    ok('clear(type) only clears that type', (await collect(state.keys.listIds('lid-mapping'))).length === 0 && (await collect(state.keys.listIds('session'))).length === 1);
}
{
    // corrupt creds without a backup must throw instead of silently starting a fresh session
    const d = join(dir, 'multi-corrupt');
    const { state, saveCreds } = await useMultiFileAuthState(d);
    await saveCreds();
    state.creds.me = { id: '1@s.whatsapp.net' };
    await saveCreds(); // creds.json.bak = first version
    await writeFile(join(d, 'creds.json'), '{broken');
    const r = await useMultiFileAuthState(d);
    ok('corrupt creds.json recovered from .bak', !!r.state.creds.noiseKey && r.state.creds.me === undefined);
    await writeFile(join(d, 'creds.json.bak'), '{broken');
    const e = await rejects(useMultiFileAuthState(d));
    ok('corrupt creds.json + bad .bak → AuthFileCorruptError', e instanceof AuthFileCorruptError);
    // quarantine mode for key files
    const q = await useMultiFileAuthState(join(dir, 'multi-q'), undefined, { corruptKeys: 'quarantine' });
    await writeFile(join(dir, 'multi-q', 'session-9.0.json'), 'nope');
    const got = await q.state.keys.get('session', ['9.0']);
    ok("corruptKeys: 'quarantine' → treated as missing", got['9.0'] === undefined && (await readdir(join(dir, 'multi-q'))).includes('session-9.0.json.corrupt'));
}

console.log('== useSingleFileAuthState: list / clear / corrupt ==');
{
    const f = join(dir, 'single.json');
    const s = await useSingleFileAuthState(f);
    s.state.keys.set({ 'sender-key': { 'g@g.us::1::0': Buffer.from('a') }, 'sender-key-memory': { 'g@g.us': { x: true } }, session: { '1.0': Buffer.from('s') } });
    ok('listIds disambiguates sender-key / sender-key-memory', (await collect(s.state.keys.listIds('sender-key'))).join() === 'g@g.us::1::0' && (await collect(s.state.keys.listIds('sender-key-memory'))).join() === 'g@g.us');
    s.state.keys.clear('session');
    ok('clear(type)', (await collect(s.state.keys.listIds('session'))).length === 0);
    await s.saveCreds();
    await s.saveCreds();
    await writeFile(f, '{bad');
    await writeFile(f + '.bak', '{bad');
    const e = await rejects(useSingleFileAuthState(f));
    ok('corrupt single file → AuthFileCorruptError', e instanceof AuthFileCorruptError);
}

console.log('== useSqliteAuthState: list / listIds / clear ==');
let sqliteDb;
{
    let Database;
    try { Database = (await import('node:sqlite')).DatabaseSync; } catch {}
    if (!Database) {
        for (const p of [process.env.BETTER_SQLITE3_PATH, 'better-sqlite3'].filter(Boolean)) {
            try { Database = require(p); break; } catch {}
        }
    }
    if (Database) {
        sqliteDb = () => new Database(join(dir, `auth-${Math.random().toString(36).slice(2)}.db`));
        const db = sqliteDb();
        const s = await useSqliteAuthState(null, db);
        s.state.keys.set({ session: { a: Buffer.from('1'), b: Buffer.from('2') }, 'app-state-sync-key': { 'K/1=': { keyData: Buffer.from('k') } } });
        ok('sqlite listIds', (await collect(s.state.keys.listIds('session'))).sort().join() === 'a,b');
        const l = await collect(s.state.keys.list('app-state-sync-key'));
        ok('sqlite list parses app-state-sync-key proto', l.length === 1 && Buffer.from(l[0][1].keyData).toString() === 'k');
        s.state.keys.clear('session');
        ok('sqlite clear(type)', (await collect(s.state.keys.listIds('session'))).length === 0 && (await collect(s.state.keys.listIds('app-state-sync-key'))).length === 1);
        db.close();
    }
    else {
        skipped('sqlite store tests', 'no SQLite driver (Node >= 22.13, bun or better-sqlite3)');
    }
}

console.log('== migrateAuthState ==');
{
    const from = await useMultiFileAuthState(join(dir, 'mig-src'));
    from.state.creds.me = { id: '5511888888888:1@s.whatsapp.net' };
    await from.saveCreds();
    await from.state.keys.set({
        session: { '5511888888888.0': Buffer.from('s0'), '5511888888888.1': Buffer.from('s1') },
        'sender-key': { 'grp@g.us::5511888888888::0': Buffer.from('sk') },
        'pre-key': { 7: { public: Buffer.alloc(32, 7), private: Buffer.alloc(32, 8) } },
        'app-state-sync-key': { 'AQID/w==': { keyData: Buffer.from('ask'), timestamp: 5 } }
    });
    const to = sqliteDb ? await useSqliteAuthState(null, sqliteDb()) : await useSingleFileAuthState(join(dir, 'mig-dst.json'));
    const target = sqliteDb ? 'sqlite' : 'single-file';
    const res = await migrateAuthState({ from, to });
    ok(`creds copied + saved (→ ${target})`, res.creds.copied && res.creds.saved && to.state.creds.me.id === '5511888888888:1@s.whatsapp.net');
    ok('counts per type', res.counts.session === 2 && res.counts['sender-key'] === 1 && res.counts['pre-key'] === 1 && res.counts['app-state-sync-key'] === 1);
    ok('verified', res.verified === true, JSON.stringify(res.warnings));
    const sk = await to.state.keys.get('sender-key', ['grp@g.us::5511888888888::0']);
    ok('values survive (Buffer round-trip)', Buffer.from(sk['grp@g.us::5511888888888::0']).toString() === 'sk');
    const res2 = await migrateAuthState({ from, to });
    ok('re-run skips existing records', Object.values(res2.counts).every(n => n === 0) && res2.verified);
    const bad = await rejects(migrateAuthState({ from: { creds: {}, keys: { get() {}, set() {} } }, to }));
    ok('source without list() → clear error', bad instanceof Error && /list/.test(bad.message));
    ok('SIGNAL_DATA_TYPES has 10 types', SIGNAL_DATA_TYPES.length === 10);
}

console.log('== defaultReconnectPolicy ==');
{
    const p = (o) => defaultReconnectPolicy({ attempt: 1, isLoggedIn: true, initiatedBy: 'transport', ...o });
    ok('515 restartRequired → reconnect at once', p({ statusCode: DisconnectReason.restartRequired }) === 0);
    ok('401 loggedOut → stop', p({ statusCode: DisconnectReason.loggedOut }) === false);
    ok('440 connectionReplaced → stop', p({ statusCode: DisconnectReason.connectionReplaced }) === false);
    ok("initiatedBy 'local' → stop", p({ statusCode: 428, initiatedBy: 'local' }) === false);
    ok('not paired → stop', p({ statusCode: 408, isLoggedIn: false }) === false);
    const d1 = p({ statusCode: 408, attempt: 1 }), d4 = p({ statusCode: 408, attempt: 4 }), d9 = p({ statusCode: 408, attempt: 9 });
    ok('exponential backoff capped at 30s', d1 >= 1000 && d1 < 1250 && d4 >= 8000 && d4 < 8250 && d9 >= 30000 && d9 < 30250);
}

// ---------------------------------------------------------------------------------------
// socket tests against a local WebSocket server (no WhatsApp involved)
// ---------------------------------------------------------------------------------------
const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 });
await new Promise(r => wss.once('listening', r));
const url = `ws://127.0.0.1:${wss.address().port}`;
let serverMode = 'silent'; // 'silent' keeps the socket open, 'close' hangs up right away
let connections = 0;
/** first frame each connection sent (the noise hello, carrying that connection's ephemeral key) */
const firstFrames = [];
wss.on('connection', (ws) => {
    connections++;
    ws.on('error', () => {});
    ws.once('message', (d) => firstFrames.push(Buffer.from(d).toString('hex')));
    if (serverMode === 'close') setTimeout(() => ws.close(1011, 'test hangup'), 30);
});
const baseConfig = (auth, extra = {}) => ({
    auth,
    logger: silentLogger,
    waWebSocketUrl: url,
    connectTimeoutMs: 20000,
    keepAliveIntervalMs: 60000,
    defaultQueryTimeoutMs: 400,
    markOnlineOnConnect: false,
    fireInitQueries: false,
    ...extra
});
const freshAuth = () => ({ creds: initAuthCreds(), keys: memoryStore() });

console.log('== query timeouts (408) / duplicate id (409) ==');
{
    serverMode = 'silent';
    const sock = makeWASocket(baseConfig(freshAuth()));
    await sock.waitForSocketOpen();
    const node = () => ({ tag: 'iq', attrs: { id: 'dup-1', to: 's.whatsapp.net', type: 'get', xmlns: 'w:p' }, content: [{ tag: 'ping', attrs: {} }] });
    const first = rejects(sock.query(node(), 300));
    const second = await rejects(sock.query(node(), 300));
    ok('reusing a pending query id → 409', second?.output?.statusCode === 409);
    const e = await first;
    ok('query timeout rejects (no more undefined) with 408', e?.output?.statusCode === 408 && e.output.statusCode === DisconnectReason.timedOut);
    const e2 = await rejects(sock.query({ tag: 'iq', attrs: { to: 's.whatsapp.net', type: 'get', xmlns: 'w:p' }, content: [{ tag: 'ping', attrs: {} }] }));
    ok('default timeout (defaultQueryTimeoutMs) also → 408', e2?.output?.statusCode === 408);
    ok('legacy socket exposes live status', sock.status === 'connecting');
    const closed = new Promise(r => sock.ev.on('connection.update', u => u.connection === 'close' && r(u)));
    await sock.end(undefined);
    const u = await closed;
    ok("lastDisconnect.initiatedBy = 'local' on end()", u.lastDisconnect.initiatedBy === 'local');
    ok("legacy socket status 'destroyed' after end()", sock.status === 'destroyed');
}

console.log('== lifecycle: autoConnect: false ==');
{
    serverMode = 'silent';
    const before = connections;
    const auth = freshAuth();
    const sock = makeWASocket(baseConfig(auth, { autoConnect: false }));
    const updates = [];
    sock.ev.on('connection.update', u => updates.push({ ...u, status: sock.status }));
    await sleep(150);
    ok('creating the socket does not connect', connections === before && sock.status === 'idle');
    const connectPromise = sock.connect();
    await sleep(150);
    ok('connect() opens the connection', connections === before + 1 && sock.status === 'connecting');
    ok("listeners attached before connect() get 'connecting'", updates.some(u => u.connection === 'connecting'));
    // destructured functions resolve the current connection on every call
    const { query } = sock;
    const qe = await rejects(query({ tag: 'iq', attrs: { to: 's.whatsapp.net', type: 'get', xmlns: 'w:p' }, content: [{ tag: 'ping', attrs: {} }] }, 200));
    ok('destructured fn works while connected (→ 408)', qe?.output?.statusCode === 408);
    await sock.disconnect();
    const ce = await rejects(connectPromise);
    ok('disconnect(): status closed, pending connect() rejects', sock.status === 'closed' && ce?.output?.statusCode === DisconnectReason.connectionClosed);
    const last = updates.filter(u => u.connection === 'close').at(-1);
    ok("disconnect(): close event with initiatedBy 'local'", last?.lastDisconnect?.initiatedBy === 'local');
    const qd = await rejects(query({ tag: 'iq', attrs: {} }));
    ok('destructured fn while disconnected rejects 428', qd?.output?.statusCode === DisconnectReason.connectionClosed);
    // connect again on the very same object
    const n0 = connections;
    void sock.connect();
    await sleep(150);
    ok('connect() again reuses the same socket object', connections === n0 + 1 && sock.status === 'connecting');
    const qe2 = await rejects(query({ tag: 'iq', attrs: { to: 's.whatsapp.net', type: 'get', xmlns: 'w:p' }, content: [{ tag: 'ping', attrs: {} }] }, 200));
    ok('same destructured fn works after reconnecting', qe2?.output?.statusCode === 408);
    // unpaired + transport drop → default policy does not loop
    serverMode = 'close';
    await sock.disconnect();
    const p = sock.connect();
    const e = await rejects(p);
    ok("unpaired + server hangup → no reconnect, connect() rejects, initiatedBy 'transport'", sock.status === 'closed' && !!e && updates.filter(u => u.connection === 'close').at(-1)?.lastDisconnect?.initiatedBy === 'transport');
    // paired account → automatic reconnect with backoff
    auth.creds.me = { id: '5511999999999:7@s.whatsapp.net', name: 'x' };
    const n1 = connections;
    void sock.connect();
    await sleep(400);
    ok("paired + drop → status 'reconnecting'", sock.status === 'reconnecting', sock.status);
    const lastClose = updates.filter(u => u.connection === 'close').at(-1);
    ok("close listeners already read status 'reconnecting'", lastClose?.status === 'reconnecting', lastClose?.status);
    await sleep(1500);
    ok('reconnected by itself after backoff', connections >= n1 + 2, `connections=${connections - n1}`);
    await sock.disconnect();
    const n2 = connections;
    await sleep(1500);
    ok('disconnect() stops the reconnect loop', connections === n2 && sock.status === 'closed', `${connections - n2} ${sock.status}`);
    // custom policy
    const seen = [];
    const sock2 = makeWASocket(baseConfig(auth, { autoConnect: false, reconnect: (ctx) => { seen.push(ctx); return false; } }));
    await rejects(sock2.connect());
    ok('custom reconnect policy receives the context', seen.length === 1 && seen[0].attempt === 1 && seen[0].isLoggedIn === true && seen[0].initiatedBy === 'transport');
    // reconnect: false
    const n3 = connections;
    const sock3 = makeWASocket(baseConfig(auth, { autoConnect: false, reconnect: false }));
    await rejects(sock3.connect());
    await sleep(1300);
    ok('reconnect: false → never reconnects by itself', connections === n3 + 1 && sock3.status === 'closed');
    // destroy
    await sock.destroy();
    ok("destroy(): status 'destroyed'", sock.status === 'destroyed');
    const de = await rejects(sock.connect());
    ok('connect() after destroy() rejects', /destroyed/.test(de?.message || ''));
    await sock2.destroy();
    await sock3.destroy();
}

console.log('== lifecycle: one socket for every connection ==');
{
    serverMode = 'silent';
    const auth = freshAuth();
    const sock = makeWASocket(baseConfig(auth, { autoConnect: false, reconnect: false }));
    let connEnds = 0;
    let sockEnds = 0;
    sock.registerConnectionEndHandler(() => { connEnds++; });
    sock.registerSocketEndHandler(() => { sockEnds++; });
    const ws0 = sock.ws;
    const ev0 = sock.ev;
    const frames0 = firstFrames.length;
    const cycle = async () => {
        void sock.connect();
        await sock.waitForSocketOpen();
        await sleep(60);
        await sock.disconnect();
    };
    await cycle();
    const listeners1 = ws0.listenerCount('close') + ws0.listenerCount('message') + ws0.listenerCount('open') + ws0.listenerCount('error');
    for (let i = 0; i < 4; i++) await cycle();
    const listeners5 = ws0.listenerCount('close') + ws0.listenerCount('message') + ws0.listenerCount('open') + ws0.listenerCount('error');
    ok('sock.ws and sock.ev are the same objects after 5 connections', sock.ws === ws0 && sock.ev === ev0);
    ok('no listener leak across reconnects', listeners1 === listeners5, `${listeners1} → ${listeners5}`);
    ok('connection end handlers ran once per connection', connEnds === 5, String(connEnds));
    ok('socket end handlers did not run on disconnect()', sockEnds === 0, String(sockEnds));
    const hellos = firstFrames.slice(frames0);
    ok('every connection handshakes with fresh noise keys', hellos.length === 5 && new Set(hellos).size === 5, `${hellos.length} hellos, ${new Set(hellos).size} distinct`);
    // disconnect() immediately followed by connect(): ends up connecting, once
    void sock.connect();
    await sock.waitForSocketOpen();
    const n0 = connections;
    const d = sock.disconnect();
    const c = sock.connect();
    await d;
    await sleep(150);
    ok('disconnect() then connect() right away → connects again', sock.status === 'connecting' && connections === n0 + 1, `${sock.status} +${connections - n0}`);
    // logout never reconnects, whatever the policy says
    auth.creds.me = { id: '5511999999999:7@s.whatsapp.net', name: 'x' };
    await sock.destroy();
    await rejects(c);
    ok('destroy(): socket end handlers ran exactly once', sockEnds === 1 && connEnds === 7, `sock=${sockEnds} conn=${connEnds}`);
    const always = makeWASocket(baseConfig(auth, { autoConnect: false, reconnect: () => 0 }));
    void always.connect();
    await always.waitForSocketOpen();
    const closeEvt = new Promise(r => always.ev.on('connection.update', u => u.connection === 'close' && r(u)));
    const n1 = connections;
    await always.logout();
    const u = await closeEvt;
    await sleep(300);
    ok('logout() never reconnects (even with a policy that always says 0 ms)', connections === n1 && always.status === 'closed' && u.lastDisconnect.error?.output?.statusCode === DisconnectReason.loggedOut, `+${connections - n1} ${always.status}`);
    // end() on a managed socket destroys it
    await always.end(undefined);
    ok("end() with autoConnect: false destroys the socket", always.status === 'destroyed');
}

console.log('== classic mode (autoConnect default) is unchanged ==');
{
    serverMode = 'close';
    let connEnds = 0, sockEnds = 0;
    const n0 = connections;
    const sock = makeWASocket(baseConfig(freshAuth()));
    sock.registerConnectionEndHandler(() => { connEnds++; });
    sock.registerSocketEndHandler(() => { sockEnds++; });
    const u = await new Promise(r => sock.ev.on('connection.update', x => x.connection === 'close' && r(x)));
    await sleep(1300);
    ok('server hangup destroys the classic socket (no reconnect, both handler kinds ran once)', sock.status === 'destroyed' && connections === n0 + 1 && connEnds === 1 && sockEnds === 1 && u.lastDisconnect.initiatedBy === 'transport', `${sock.status} +${connections - n0} ${connEnds}/${sockEnds}`);
    serverMode = 'silent';
}

wss.close();
await rm(dir, { recursive: true, force: true });
console.log(`\n=== RESULT: ${pass} PASS, ${fail} FAIL${skip ? `, ${skip} SKIP` : ''} ===`);
process.exit(fail === 0 ? 0 : 1);

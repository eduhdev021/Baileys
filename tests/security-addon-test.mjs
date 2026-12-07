// 2.1.0 — official Baileys v7.0.2 security fixes + message-secret addon decryption.
// Runs against the ESM build, or the CJS build with `CJS=1`.
//   node tests/security-addon-test.mjs
//   CJS=1 node tests/security-addon-test.mjs
import * as Crypto from 'node:crypto';
import * as http from 'node:http';
import { EventEmitter } from 'node:events';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const CJS = !!process.env.CJS;
const load = async (p) => CJS ? require(`../cjs/lib/${p}.js`) : import(`../lib/${p}.js`);

let PASS = 0, FAIL = 0;
const ok = (name, cond, extra = '') => {
    if (cond) { PASS++; console.log(`  PASS ${name}`); }
    else { FAIL++; console.log(`  FAIL ${name} ${extra}`); }
};
const rejects = async (p) => { try { await p; return undefined; } catch (e) { return e; } };
const throws = (fn) => { try { fn(); return undefined; } catch (e) { return e; } };
const unhandled = [];
process.on('unhandledRejection', e => unhandled.push(e));
process.on('uncaughtException', e => unhandled.push(e));
let finished = false;
process.on('exit', () => {
    if (!finished) {
        console.log(`\n  FAIL test aborted early: ${unhandled.map(e => e?.stack ?? e).join('\n') || 'unknown'}`);
        process.exitCode = 1;
    }
});
const silentLogger = { level: 'silent', child() { return this; }, trace() {}, debug() {}, info() {}, warn() {}, error() {}, fatal() {} };
const sleep = ms => new Promise(r => setTimeout(r, ms));

const lib = await load('index');
const { proto, Curve, verifyNoiseCertificateChain, getUrlFromDirectPath, downloadContentFromMessage, isWhatsAppMediaHost,
    decryptMessageAddon, messageSecretCrypto, buildAddonJidCandidates, getMessageAddonKind, decryptPollVote, cleanMessage,
    initAuthCreds, assertPublicHttpUrl } = lib;
const makeWASocket = lib.default?.default ?? lib.default ?? lib.makeWASocket;
const processMessage = (await load('Utils/process-message')).default;
const { makeLibSignalRepository } = await load('Signal/libsignal');
const { useMultiFileAuthState } = lib;
const safeFetch = await load('Addon/safe-fetch');
const { getLinkPreview } = await load('Addon/link-preview');
console.log(`(build: ${CJS ? 'CJS' : 'ESM'})`);

console.log('== Curve.verify returns the real result ==');
{
    const kp = Curve.generateKeyPair();
    const msg = Buffer.from('hello world');
    const sig = Buffer.from(Curve.sign(kp.private, msg));
    const bad = Buffer.from(sig); bad[5] ^= 1;
    ok('valid signature → true', Curve.verify(kp.public, msg, sig) === true);
    ok('tampered signature → false', Curve.verify(kp.public, msg, bad) === false);
    ok('wrong message → false', Curve.verify(kp.public, Buffer.from('hello worle'), sig) === false);
    ok('all-zero signature → false', Curve.verify(kp.public, msg, Buffer.alloc(64)) === false);
    ok('other key → false', Curve.verify(Curve.generateKeyPair().public, msg, sig) === false);
}

console.log('== Noise certificate chain (GHSA-xq6x-f65q-gm4j) ==');
{
    const encodeDetails = ({ serial = 1, issuerSerial = 0, key }) => proto.CertChain.NoiseCertificate.Details.encode({ serial, issuerSerial, key, notBefore: 0, notAfter: 253402300799 }).finish();
    const sign = (signer, d) => Buffer.from(Curve.sign(signer.private, d));
    const root = Curve.generateKeyPair(), inter = Curve.generateKeyPair(), server = Curve.generateKeyPair();
    const rootConfig = { publicKey: root.public, serial: 0 };
    const build = (o = {}) => {
        const iD = encodeDetails({ serial: 1, issuerSerial: 0, key: inter.public, ...o.i });
        const lD = encodeDetails({ serial: 2, issuerSerial: 1, key: server.public, ...o.l });
        return proto.CertChain.encode({
            intermediate: { details: iD, signature: sign(o.iSigner ?? root, iD) },
            ...(o.noLeaf ? {} : { leaf: { details: lD, signature: sign(o.lSigner ?? inter, lD) } })
        }).finish();
    };
    const v = (chain, key = server.public, r = rootConfig) => throws(() => verifyNoiseCertificateChain(chain, key, r));
    ok('valid chain from configured root accepted', v(build()) === undefined);
    ok('chain not from the WhatsApp root rejected by default', /intermediate/.test(throws(() => verifyNoiseCertificateChain(build(), server.public))?.message));
    ok('valid chain next to another static key rejected', /does not match the server static key/.test(v(build(), Curve.generateKeyPair().public)?.message));
    ok('intermediate signed by another key rejected', /intermediate certificate signature invalid/.test(v(build({ iSigner: Curve.generateKeyPair() }))?.message));
    ok('leaf signed by another key rejected', /noise certificate signature invalid/.test(v(build({ lSigner: Curve.generateKeyPair() }))?.message));
    ok('leaf not issued by the intermediate rejected', /not issued by the intermediate/.test(v(build({ l: { issuerSerial: 7 } }))?.message));
    ok('intermediate not issued by the root rejected', /not issued by the root/.test(v(build({ i: { issuerSerial: 3 } }))?.message));
    ok('missing leaf rejected', /leaf/.test(v(build({ noLeaf: true }))?.message));
    const garbage = v(Buffer.from('not a protobuf at all \xff\xff\xff'));
    ok('undecodable chain → 400', garbage?.output?.statusCode === 400);
}

console.log('== media: host / directPath / redirects / MAC / stream errors ==');
{
    ok('isWhatsAppMediaHost(mmg.whatsapp.net)', isWhatsAppMediaHost('mmg.whatsapp.net'));
    ok('isWhatsAppMediaHost rejects evil.com / whatsapp.net.evil.com / a.whatsapp.net',
        !isWhatsAppMediaHost('evil.com') && !isWhatsAppMediaHost('whatsapp.net.evil.com') && !isWhatsAppMediaHost('a.whatsapp.net'));
    ok('directPath "@evil.com/x" rejected', throws(() => getUrlFromDirectPath('@evil.com/x'))?.output?.statusCode === 400);
    ok('directPath "//evil.com/x" rejected', !!throws(() => getUrlFromDirectPath('//evil.com/x')));
    ok('directPath ".evil.com/x" rejected', !!throws(() => getUrlFromDirectPath('.evil.com/x')));
    ok('normal directPath kept', getUrlFromDirectPath('/v/t62/abc?ccb=1') === 'https://mmg.whatsapp.net/v/t62/abc?ccb=1');

    const MEDIA_KEY = Crypto.randomBytes(32);
    const { WaMediaCrypto } = await load('Utils/media-crypto-stream');
    const payload = Crypto.randomBytes(200 * 1024 + 3);
    const { ciphertextHmac } = await WaMediaCrypto.encryptBytes('image', MEDIA_KEY, payload);
    const hits = [];
    const server = http.createServer((req, res) => {
        hits.push(req.headers['x-real-host'] + req.url);
        if (req.url.startsWith('/redirect-evil')) { res.writeHead(302, { location: 'https://evil.example/steal' }); return res.end(); }
        if (req.url.startsWith('/redirect-wa')) { res.writeHead(302, { location: 'https://mmg2.whatsapp.net/file.enc' }); return res.end(); }
        if (req.url.startsWith('/drop')) {
            res.writeHead(200, { 'content-length': ciphertextHmac.length });
            res.write(ciphertextHmac.subarray(0, 64 * 1024));
            setTimeout(() => res.socket.destroy(), 30);
            return;
        }
        res.writeHead(200, { 'content-length': ciphertextHmac.length });
        res.end(ciphertextHmac);
    });
    await new Promise(r => server.listen(0, r));
    const port = server.address().port;
    const realFetch = globalThis.fetch;
    const requestedHosts = [];
    globalThis.fetch = (input, init = {}) => {
        const u = new URL(String(input));
        requestedHosts.push(u.host);
        if (!u.host.endsWith('.whatsapp.net')) return Promise.reject(new Error(`test: refused to reach ${u.host}`));
        const headers = new Headers(init.headers); headers.set('x-real-host', u.host);
        return realFetch(`http://127.0.0.1:${port}${u.pathname}${u.search}`, { ...init, headers });
    };
    try {
        const evil = await rejects(downloadContentFromMessage({ mediaKey: MEDIA_KEY, url: 'https://evil.example/file.enc' }, 'image'));
        ok('url on a foreign host (no directPath) rejected', evil?.output?.statusCode === 400 && !requestedHosts.includes('evil.example'));
        requestedHosts.length = 0;
        const s1 = await downloadContentFromMessage({ mediaKey: MEDIA_KEY, url: 'https://evil.example/x', directPath: '/file.enc' }, 'image');
        const chunks = []; for await (const c of s1) chunks.push(c);
        ok('foreign url host ignored → directPath goes to mmg.whatsapp.net', requestedHosts[0] === 'mmg.whatsapp.net' && Buffer.concat(chunks).equals(payload));
        const r1 = await rejects(downloadContentFromMessage({ mediaKey: MEDIA_KEY, directPath: '/redirect-evil' }, 'image'));
        ok('redirect to a foreign host refused', /redirect is not allowed/.test(r1?.message) && !requestedHosts.includes('evil.example'));
        const r2 = await rejects(downloadContentFromMessage({ mediaKey: MEDIA_KEY, directPath: '/redirect-evil' }, 'image', { verifyMac: false }));
        ok('redirect refused on the classic path too', /redirect is not allowed/.test(r2?.message));
        const s3 = await downloadContentFromMessage({ mediaKey: MEDIA_KEY, directPath: '/redirect-wa' }, 'image');
        const c3 = []; for await (const c of s3) c3.push(c);
        ok('redirect to another WhatsApp media host followed', Buffer.concat(c3).equals(payload) && requestedHosts.includes('mmg2.whatsapp.net'));
        // dropped connection mid-download: the error reaches the consumer, nothing crashes
        for (const verifyMac of [true, false]) {
            const before = unhandled.length;
            const s = await downloadContentFromMessage({ mediaKey: MEDIA_KEY, directPath: '/drop' }, 'image', { verifyMac });
            const e = await rejects((async () => { for await (const _ of s) { /* drain */ } })());
            await sleep(50);
            ok(`connection drop → stream error, no crash (verifyMac: ${verifyMac})`, !!e && unhandled.length === before);
        }
    }
    finally {
        globalThis.fetch = realFetch;
        server.close();
    }
}

console.log('== link preview SSRF (GHSA-cwvh-p3gm-x27q) ==');
{
    const { isPublicAddress } = safeFetch;
    ok('public addresses accepted', isPublicAddress('8.8.8.8') && isPublicAddress('2606:4700:4700::1111'));
    ok('private / loopback / link-local rejected', ['127.0.0.1', '10.1.2.3', '192.168.0.1', '172.16.5.5', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', 'fe80::1', 'fc00::1'].every(a => !isPublicAddress(a)));
    ok('IPv4-mapped IPv6 loopback rejected (both spellings)', !isPublicAddress('::ffff:127.0.0.1') && !isPublicAddress('::ffff:7f00:1'));
    ok('ftp:// rejected', (await rejects(assertPublicHttpUrl('ftp://example.com/')))?.output?.statusCode === 400);
    ok('http://localhost rejected', (await rejects(assertPublicHttpUrl('http://localhost/')))?.output?.statusCode === 403);
    let reached = false;
    const srv = http.createServer((req, res) => { reached = true; res.writeHead(200, { 'content-type': 'text/html' }); res.end('<html><head><title>secret admin</title></head></html>'); });
    await new Promise(r => srv.listen(0, '127.0.0.1', r));
    const e = await rejects(getLinkPreview(`http://127.0.0.1:${srv.address().port}/`, 2000));
    ok('link preview to 127.0.0.1 refused before connecting', e?.output?.statusCode === 403 && !reached);
    const e2 = await rejects(lib.getUrlInfo(`http://127.0.0.1:${srv.address().port}/admin`, { thumbnailWidth: 192, fetchOpts: { timeout: 2000 } }));
    ok('getUrlInfo to a local service refused', !!e2 && !reached);
    srv.close();
}

console.log('== sender-key group id (GHSA-6v5f-rv4q-qmqr) ==');
{
    const data = {};
    const keys = {
        get: async (type, ids) => Object.fromEntries(ids.filter(id => data[type]?.[id]).map(id => [id, data[type][id]])),
        set: async (set) => { for (const t in set) for (const id in set[t]) { (data[t] ??= {})[id] = set[t][id]; } },
        transaction: async (fn) => fn(),
        isInTransaction: () => false
    };
    const repo = makeLibSignalRepository({ creds: initAuthCreds(), keys }, silentLogger);
    for (const groupId of ['..\\..\\evil', '../../evil@g.us', 'abc@g.us', '123@g.us\\x', '123@s.whatsapp.net']) {
        const e = await rejects(repo.processSenderKeyDistributionMessage({ item: { groupId, axolotlSenderKeyDistributionMessage: Buffer.alloc(10) }, authorJid: '1@s.whatsapp.net' }));
        ok(`groupId ${JSON.stringify(groupId)} rejected`, /Invalid group ID/.test(e?.message), e?.message);
    }
    const good = await rejects(repo.processSenderKeyDistributionMessage({ item: { groupId: '120363000000000101@g.us', axolotlSenderKeyDistributionMessage: Buffer.alloc(10) }, authorJid: '1@s.whatsapp.net' }));
    ok('well-formed group id passes the check', !/Invalid group ID/.test(good?.message ?? ''));
}

console.log('== multi-file auth: backslash in key ids ==');
{
    const dir = await mkdtemp(join(tmpdir(), 'baileys-sec-'));
    const prevWarn = process.emitWarning; process.emitWarning = () => {};
    const { state } = await useMultiFileAuthState(dir, silentLogger);
    process.emitWarning = prevWarn;
    await state.keys.set({ 'sender-key': { 'a\\..\\..\\b::1': Buffer.from('x') } });
    const files = await readdir(dir);
    ok('backslash mangled in file name', files.some(f => f.startsWith('sender-key-a__..__..__b')) && !files.some(f => f.includes('\\')));
    await rm(dir, { recursive: true, force: true });
}

console.log('== socket: stanza handlers isolated, presence crash (GHSA-mpch-h3qj-2v56) ==');
{
    const errors = [];
    const logger = { ...silentLogger, error: (obj, msg) => errors.push({ obj, msg }), child() { return this; } };
    const sock = makeWASocket({ auth: { creds: initAuthCreds(), keys: { get: async () => ({}), set: async () => {} } }, logger, autoConnect: false, markOnlineOnConnect: false, fireInitQueries: false, printQRInTerminal: false });
    const before = unhandled.length;
    sock.ws.on('CB:test-async', async () => { throw new Error('async boom'); });
    sock.ws.emit('CB:test-async', { tag: 'test-async', attrs: {} });
    // the real chatstate handler with a childless array (crashed on firstChild.tag before)
    const chatstateErr = throws(() => sock.ws.emit('CB:chatstate', { tag: 'chatstate', attrs: { from: '123@s.whatsapp.net' }, content: [] }));
    await sleep(30);
    ok('async listener rejection is logged, not unhandled', unhandled.length === before && errors.some(e => /async boom/.test(e.obj?.err?.message)));
    ok('chatstate with empty child list does not throw', chatstateErr === undefined, chatstateErr?.message);
    ok('ws has captureRejections handler', typeof sock.ws.onListenerError === 'function');
    sock.end?.(undefined);
}

console.log('== retry cache: received messages are not cached (GHSA-mchp-4q3r-rw7m) ==');
{
    const src = readFileSync(new URL(`../${CJS ? 'cjs/' : ''}lib/Socket/messages-recv.js`, import.meta.url), 'utf8');
    ok('messages-recv no longer adds received messages to the retry cache', !/addRecentMessage\(/.test(src));
}

console.log('== message-secret crypto: known-answer vectors ==');
{
    const kat = JSON.parse(readFileSync(new URL('./fixtures/message-secret-kat.json', import.meta.url), 'utf8'));
    const h = (x) => Buffer.from(x, 'hex');
    for (const v of kat.addon) {
        const key = Buffer.from(messageSecretCrypto.deriveAddonKey(h(v.secret), v.stanzaId, v.originalSender, v.addonSender, v.useCase));
        const ct = Buffer.from(messageSecretCrypto.encryptAddon(h(v.plaintext), h(v.secret), h(v.iv), v.stanzaId, v, v.useCase));
        const pt = messageSecretCrypto.decryptAddon(h(v.ciphertext), h(v.iv), h(v.secret), v.stanzaId, [{ originalSender: 'x@lid', addonSender: 'y@lid' }, v], v.useCase);
        ok(`KAT ${v.name}`, key.equals(h(v.key)) && ct.equals(h(v.ciphertext)) && Buffer.from(pt.plaintext).equals(h(v.plaintext)) && pt.index === 1);
    }
    for (const v of kat.bot) {
        const key = Buffer.from(messageSecretCrypto.deriveBotMessageKey(h(v.secret), v));
        const pt = messageSecretCrypto.decryptBotMessage(h(v.ciphertext), h(v.iv), h(v.secret), [v]);
        ok(`KAT ${v.name}`, key.equals(h(v.key)) && Buffer.from(pt.plaintext).equals(h(v.plaintext)));
    }
    // the existing decryptPollVote (PN-only helper) agrees with the new core
    const pv = kat.addon.find(v => v.name === 'poll-vote-pn');
    const legacy = decryptPollVote({ encPayload: h(pv.ciphertext), encIv: h(pv.iv) }, { pollEncKey: h(pv.secret), pollCreatorJid: pv.originalSender, pollMsgId: pv.stanzaId, voterJid: pv.addonSender });
    ok('decryptPollVote matches the KAT', Buffer.from(proto.Message.PollVoteMessage.encode(legacy).finish()).equals(h(pv.plaintext)));
}

console.log('== addons decrypted on receive (LID/PN aware) ==');
{
    const ME_PN = '5511999990000@s.whatsapp.net', ME_LID = '200000000000001@lid';
    const ALICE_PN = '5511888880000@s.whatsapp.net', ALICE_LID = '300000000000002@lid';
    const creds = { me: { id: '5511999990000:3@s.whatsapp.net', lid: '200000000000001:3@lid' } };
    const lidMapping = {
        getLIDForPN: async (pn) => ({ [ME_PN]: ME_LID, [ALICE_PN]: ALICE_LID })[pn] ?? null,
        getPNForLID: async (lid) => ({ [ME_LID]: ME_PN, [ALICE_LID]: ALICE_PN })[lid] ?? null
    };
    const secret = Crypto.randomBytes(32);
    const store = new Map();
    const getMessage = async (key) => store.get(`${key.remoteJid}|${key.id}`);
    // our poll, sent in a 1:1 chat with alice (stored under her PN)
    const pollId = '3EB0POLL0001';
    store.set(`${ALICE_PN}|${pollId}`, { pollCreationMessage: { name: 'Q?' }, messageContextInfo: { messageSecret: secret } });
    const sealAddon = (useCase, plaintext, original, addon, stanzaId = pollId) => {
        const iv = Crypto.randomBytes(12);
        return { encIv: iv, encPayload: Buffer.from(messageSecretCrypto.encryptAddon(plaintext, secret, iv, stanzaId, { originalSender: original, addonSender: addon }, useCase)) };
    };
    const run = async (msg) => {
        const ev = new EventEmitter();
        const seen = [];
        for (const e of ['messages.update', 'messages.reaction', 'messages.upsert']) ev.on(e, d => seen.push([e, d]));
        cleanMessage(msg, creds.me.id, creds.me.lid);
        await processMessage(msg, { ev, creds, signalRepository: { lidMapping }, keyStore: {}, logger: silentLogger, options: {}, getMessage, upsertType: 'notify' });
        return seen;
    };
    // alice votes using LID addressing (sender-perspective target key: fromMe=false, remoteJid = our LID)
    const optionHash = Crypto.createHash('sha256').update('Yes').digest();
    const vote = sealAddon('Poll Vote', proto.Message.PollVoteMessage.encode({ selectedOptions: [optionHash] }).finish(), ME_LID, ALICE_LID);
    const voteMsg = {
        key: { remoteJid: ALICE_PN, remoteJidAlt: ALICE_LID, fromMe: false, id: '3EB0VOTE0001' },
        messageTimestamp: 1700000000,
        message: { pollUpdateMessage: { pollCreationMessageKey: { remoteJid: ME_PN, fromMe: false, id: pollId }, vote, senderTimestampMs: 1700000000123 } }
    };
    ok('getMessageAddonKind(pollUpdateMessage) = pollVote', getMessageAddonKind(voteMsg.message) === 'pollVote');
    const s1 = await run(voteMsg);
    const upd = s1.find(([e]) => e === 'messages.update')?.[1]?.[0];
    ok('poll vote (LID-keyed) decrypted → messages.update.pollUpdates', !!upd && upd.key.id === pollId && upd.key.fromMe === true
        && Buffer.from(upd.update.pollUpdates[0].vote.selectedOptions[0]).equals(optionHash), JSON.stringify(upd?.key));
    // encrypted reaction, PN addressing
    const react = sealAddon('Enc Reaction', proto.Message.ReactionMessage.encode({ text: '🔥', senderTimestampMs: 1700000000999 }).finish(), ME_PN, ALICE_PN);
    const s2 = await run({ key: { remoteJid: ALICE_PN, fromMe: false, id: '3EB0REACT001' }, messageTimestamp: 1700000001,
        message: { encReactionMessage: { targetMessageKey: { remoteJid: ME_PN, fromMe: false, id: pollId }, ...react } } });
    const r = s2.find(([e]) => e === 'messages.reaction')?.[1]?.[0];
    ok('encrypted reaction decrypted → messages.reaction', r?.reaction?.text === '🔥' && r.key.id === pollId);
    // event response
    const evId = '3EB0EVENT001';
    store.set(`${ALICE_PN}|${evId}`, { eventMessage: { name: 'Party' }, messageContextInfo: { messageSecret: secret } });
    const resp = sealAddon('Event Response', proto.Message.EventResponseMessage.encode({ response: 1, timestampMs: 1700000002000 }).finish(), ME_LID, ALICE_LID, evId);
    const s3 = await run({ key: { remoteJid: ALICE_PN, remoteJidAlt: ALICE_LID, fromMe: false, id: '3EB0RESP0001' }, messageTimestamp: 1700000002,
        message: { encEventResponseMessage: { eventCreationMessageKey: { remoteJid: ME_PN, fromMe: false, id: evId }, ...resp } } });
    const er = s3.find(([e]) => e === 'messages.update')?.[1]?.[0];
    ok('event response decrypted → messages.update.eventResponses', er?.key.id === evId && er.update.eventResponses[0].response.response === 1);
    // alice's own message, then her encrypted edit of it
    const aliceMsgId = '3EB0ALICE001';
    store.set(`${ALICE_PN}|${aliceMsgId}`, { conversation: 'helo', messageContextInfo: { messageSecret: secret } });
    const editPlain = proto.Message.encode({ protocolMessage: { key: { id: aliceMsgId }, type: 14, editedMessage: { conversation: 'hello' }, timestampMs: 1700000003000 } }).finish();
    const edit = sealAddon('Message Edit', editPlain, ALICE_PN, ALICE_PN, aliceMsgId);
    const s4 = await run({ key: { remoteJid: ALICE_PN, fromMe: false, id: '3EB0EDIT0001' }, messageTimestamp: 1700000003,
        message: { secretEncryptedMessage: { targetMessageKey: { remoteJid: ME_PN, fromMe: true, id: aliceMsgId }, secretEncType: 2, ...edit } } });
    const eu = s4.find(([e]) => e === 'messages.update')?.[1]?.[0];
    ok('secret-encrypted message edit decrypted → messages.update', eu?.key.id === aliceMsgId && eu.update.message.editedMessage.message.conversation === 'hello');
    // someone else trying to "edit" our poll is rejected (sender-mismatch)
    const forged = sealAddon('Message Edit', proto.Message.encode({ protocolMessage: { key: { id: pollId }, editedMessage: { conversation: 'pwned' } } }).finish(), ME_PN, ALICE_PN);
    const res = await decryptMessageAddon({ key: { remoteJid: ALICE_PN, fromMe: false, id: 'x' }, message: { secretEncryptedMessage: { targetMessageKey: { remoteJid: ALICE_PN, fromMe: true, id: pollId }, secretEncType: 2, ...forged } } },
        { me: creds.me, getParent: async () => ({ messageSecret: secret }), lidMapping });
    ok('edit by a different author → sender-mismatch', res.ok === false && res.reason === 'sender-mismatch');
    // tampered vote → decrypt-failed, nothing emitted
    const tampered = { ...voteMsg, key: { ...voteMsg.key, id: '3EB0VOTE0002' }, message: { pollUpdateMessage: { pollCreationMessageKey: { remoteJid: ME_PN, fromMe: false, id: pollId }, vote: { encIv: vote.encIv, encPayload: Buffer.from(vote.encPayload).fill(1, 0, 4) } } } };
    const s5 = await run(tampered);
    ok('tampered vote emits nothing', s5.length === 0);
    // parent missing → quiet failure
    const r6 = await decryptMessageAddon({ key: voteMsg.key, message: { pollUpdateMessage: { pollCreationMessageKey: { remoteJid: ALICE_PN, fromMe: true, id: 'nope' }, vote } } }, { me: creds.me, getParent: async () => undefined });
    ok('unknown parent → parent-missing', r6.ok === false && r6.reason === 'parent-missing');
    ok('candidate order starts LID/LID then PN/PN', JSON.stringify(buildAddonJidCandidates({ stored: 'a', lid: 'L1', pn: 'P1' }, { stored: 'b', lid: 'L2', pn: 'P2' }).slice(0, 2)) === JSON.stringify([{ originalSender: 'L1', addonSender: 'L2' }, { originalSender: 'P1', addonSender: 'P2' }]));
    // Meta AI msmsg reply
    const botMsgId = '3EB0BOTREPLY1', ourMsgId = '3EB0TOBOT0001', BOT = '867051314767696@bot';
    store.set(`${BOT}|${ourMsgId}`, { conversation: 'hi bot', messageContextInfo: { messageSecret: secret } });
    const iv = Crypto.randomBytes(12);
    const sealed = messageSecretCrypto.encryptBotMessage(proto.Message.encode({ conversation: 'hello human' }).finish(), secret, iv, { msgId: botMsgId, targetSender: ME_LID, botJid: BOT });
    const envelope = proto.MessageSecretMessage.encode({ version: 0, encIv: iv, encPayload: sealed }).finish();
    const br = await decryptMessageAddon({ key: { remoteJid: BOT, fromMe: false, id: botMsgId }, bot: { ciphertext: envelope, author: BOT, targetId: ourMsgId } },
        { me: creds.me, getParent: async (k) => getMessage(k).then(m => m && { messageSecret: m.messageContextInfo.messageSecret }), lidMapping });
    ok('Meta AI msmsg reply decrypted', br.ok === true && br.message?.conversation === 'hello human', JSON.stringify({ reason: br.reason }));
}

await sleep(20);
ok('no unhandled rejections / exceptions overall', unhandled.length === 0, unhandled.map(e => e?.message).join('; '));
finished = true;
console.log(`\n=== RESULT: ${PASS} PASS, ${FAIL} FAIL ===`);
process.exit(FAIL ? 1 : 0);

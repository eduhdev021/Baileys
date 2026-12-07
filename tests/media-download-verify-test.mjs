// 1.6.0 download streaming with MAC verification: mock HTTP server serving
// WA-encrypted media; downloadContentFromMessage must (a) stream decrypted
// bytes, (b) verify the MAC at end, (c) reject tampered downloads,
// (d) keep RAM flat on big files.
import * as Crypto from 'node:crypto';
import { Readable } from 'node:stream';
import * as http from 'node:http';

let PASS = 0, FAIL = 0;
const check = (name, cond, extra = '') => {
    if (cond) { PASS++; console.log(`  ✅ ${name}`); }
    else { FAIL++; console.log(`  ❌ ${name} ${extra}`); }
};

const { WaMediaCrypto } = await import('../lib/Utils/media-crypto-stream.js');
const { downloadContentFromMessage } = await import('../lib/Utils/messages-media.js');

const MEDIA_KEY = Crypto.randomBytes(32);
const payload = Crypto.randomBytes(5 * 1024 * 1024 + 29); // 5MB odd
const { ciphertextHmac, fileSha256, fileEncSha256 } = await WaMediaCrypto.encryptBytes('video', MEDIA_KEY, payload);

// tampered copy
const tampered = Buffer.from(ciphertextHmac);
tampered[Math.floor(tampered.length / 2)] ^= 0x01;

const server = http.createServer((req, res) => {
    const tamper = req.url.includes('tamper');
    const body = tamper ? tampered : ciphertextHmac;
    res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': body.length });
    Readable.from([body]).pipe(res);
});
await new Promise(r => server.listen(0, r));
const port = server.address().port;
// media URLs must be https on *.whatsapp.net now (GHSA-j837-5w38-8ccf): the test
// uses the real host and a fetch shim routes it to the local server
const MEDIA_HOSTS = new Map();
const realFetch = globalThis.fetch;
globalThis.fetch = (input, init) => {
    const u = new URL(String(input));
    const local = MEDIA_HOSTS.get(u.host);
    return realFetch(local ? `http://localhost:${local}${u.pathname}${u.search}` : input, init);
};
MEDIA_HOSTS.set('mmg.whatsapp.net', port);
const url = (path) => `https://mmg.whatsapp.net${path}`;

// 1. happy path: stream decrypts + verifies
const stream1 = await downloadContentFromMessage({ mediaKey: MEDIA_KEY, url: url('/file.enc') }, 'video', {});
const got = [];
for await (const c of stream1) got.push(c);
const buf1 = Buffer.concat(got);
const verify1 = await stream1.verify;
check('1. downloaded plaintext matches', buf1.equals(payload));
check('2. MAC verified (metadata resolved)', !!verify1?.fileSha256?.equals(fileSha256));

// 2. tampered: bytes flow but verification rejects at end
const stream2 = await downloadContentFromMessage({ mediaKey: MEDIA_KEY, url: url('/tamper.enc') }, 'video', {});
let rejected = false;
try {
    for await (const c of stream2) { /* drain */ }
    await stream2.verify;
}
catch (e) {
    rejected = true;
}
check('3. tampered download rejected by MAC', rejected);

// 3. legacy mode (verifyMac false) — classic decrypt path (the MAC is checked there too since 2.1.0)
const stream3 = await downloadContentFromMessage({ mediaKey: MEDIA_KEY, url: url('/file.enc') }, 'video', { verifyMac: false });
const got3 = [];
for await (const c of stream3) got3.push(c);
check('4. legacy mode still streams decrypted bytes', Buffer.concat(got3).equals(payload));
// 3b. legacy mode now also rejects a tampered file (MAC checked on the classic path)
const stream3b = await downloadContentFromMessage({ mediaKey: MEDIA_KEY, url: url('/tamper.enc') }, 'video', { verifyMac: false });
let rejected3b = false;
try { for await (const c of stream3b) { /* drain */ } } catch (e) { rejected3b = /MAC/i.test(e.message); }
check('4b. legacy mode rejects tampered download (MAC)', rejected3b);

// 4. with expected hashes passed in opts (strict)
const stream4 = await downloadContentFromMessage({ mediaKey: MEDIA_KEY, url: url('/file.enc') }, 'video', { fileSha256, fileEncSha256 });
const got4 = [];
for await (const c of stream4) got4.push(c);
const v4 = await stream4.verify;
check('5. strict hashes accepted', Buffer.concat(got4).equals(payload) && !!v4);

// 5. RAM: 60MB through the pipe
const big = Crypto.randomBytes(60 * 1024 * 1024);
const bigEnc = await WaMediaCrypto.encryptBytes('video', MEDIA_KEY, big);
const server2 = http.createServer((req, res) => {
    res.writeHead(200, { 'content-length': bigEnc.ciphertextHmac.length });
    Readable.from([bigEnc.ciphertextHmac]).pipe(res);
});
await new Promise(r => server2.listen(0, r));
const port2 = server2.address().port;
MEDIA_HOSTS.set('media-big.whatsapp.net', port2);
const stream5 = await downloadContentFromMessage({ mediaKey: MEDIA_KEY, url: 'https://media-big.whatsapp.net/big.enc' }, 'video', {});
let bigLen = 0;
for await (const c of stream5) bigLen += c.length;
await stream5.verify;
const heap = process.memoryUsage().heapUsed / 1024 / 1024;
check('6. 60MB download streamed intact', bigLen === big.length);
check('7. heap flat for 60MB (<100MB)', heap < 100, `heap=${heap.toFixed(1)}MB`);

server.close();
server2.close();
console.log(`\n=== RESULT: ${PASS} PASS, ${FAIL} FAIL ===`);
process.exit(FAIL ? 1 : 0);

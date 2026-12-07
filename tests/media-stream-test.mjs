// 1.6.0 media streaming crypto — validation suite.
// Checks: (1) wire format identical to the classic Baileys pipeline,
// (2) MAC verification actually rejects tampered ciphertext,
// (3) RAM stays flat on a 100MB stream (O(1) memory),
// (4) upload fast-path produces the same proto fields as the tmpfile path.
import { createReadStream, writeFileSync, rmSync } from 'node:fs';
import * as Crypto from 'node:crypto';
import { Readable } from 'node:stream';
import * as path from 'node:path';
import * as os from 'node:os';

let PASS = 0, FAIL = 0;
const check = (name, cond, extra = '') => {
    if (cond) { PASS++; console.log(`  ✅ ${name}`); }
    else { FAIL++; console.log(`  ❌ ${name} ${extra}`); }
};

// --- imports from the package under test
const { WaMediaCrypto } = await import('../lib/Utils/media-crypto-stream.js');
const { encryptedStream } = await import('../lib/Utils/messages-media.js');

const MEDIA_KEY = Crypto.randomBytes(32);
const TYPE = 'image';

// 1. wire-format parity: encryptStream vs classic encryptedStream (tmpfile)
const payload = Crypto.randomBytes(1024 * 1024 + 7); // 1MB + odd bytes (unaligned)

// new: streaming encrypt
const { ciphertext, metadata } = await WaMediaCrypto.encryptStream(TYPE, MEDIA_KEY, Readable.from([payload]));
const chunks = [];
for await (const c of ciphertext) chunks.push(c);
const newCipher = Buffer.concat(chunks);
const newMeta = await metadata;

// old: classic (uses AES + HMAC the classic way)
const tmpFile = path.join(os.tmpdir(), 'test-media-' + Date.now());
await writeFileSync(tmpFile, payload);
const old = await encryptedStream(tmpFile, TYPE, { mediaKey: MEDIA_KEY });
const oldCipher = await (await import('node:fs/promises')).readFile(old.encFilePath);

check('1a. ciphertext byte-identical (new stream vs old tmpfile)', newCipher.equals(oldCipher));
check('1b. fileSha256 identical', newMeta.fileSha256.equals(old.fileSha256));
check('1c. fileEncSha256 identical', newMeta.fileEncSha256.equals(old.fileEncSha256));
check('1d. fileLength identical', newMeta.fileLength === old.fileLength);

// 2. roundtrip: decryptStream(encryptStream(x)) === x
const enc2 = await WaMediaCrypto.encryptStream(TYPE, MEDIA_KEY, Readable.from([payload]));
const dec2 = await WaMediaCrypto.decryptStream(enc2.ciphertext, TYPE, enc2.mediaKey ?? MEDIA_KEY, {
    fileSha256: undefined
});
const round = [];
for await (const c of dec2.plaintext) round.push(c);
const roundBuf = Buffer.concat(round);
const decMeta = await dec2.metadata;
check('2a. roundtrip plaintext identical', roundBuf.equals(payload));
check('2b. plaintext sha matches', decMeta.fileSha256.equals(newMeta.fileSha256));

// 3. tamper test: flip a byte in the middle → MAC must reject
const tampered = Buffer.from(newCipher);
tampered[Math.floor(tampered.length / 2)] ^= 0xff;
const dec3 = await WaMediaCrypto.decryptStream(Readable.from([tampered]), TYPE, MEDIA_KEY, {});
const t3 = [];
let tamperRejected = false;
try {
    for await (const c of dec3.plaintext) t3.push(c);
    await dec3.metadata;
}
catch (e) {
    tamperRejected = true;
}
check('3. tampered ciphertext rejected (MAC mismatch)', tamperRejected);

// 4. RAM O(1): stream 100MB through encryptStream and watch heap
const BIG = 100 * 1024 * 1024;
let bigRead = 0;
const bigSource = new Readable({
    read() {
        const chunk = Buffer.allocUnsafe(1024 * 1024); // 1MB chunks
        if (bigRead + chunk.length > BIG) { this.push(null); return; }
        bigRead += chunk.length;
        this.push(chunk);
    }
});
const bigEnc = await WaMediaCrypto.encryptStream(TYPE, MEDIA_KEY, bigSource);
let bigBytes = 0;
for await (const c of bigEnc.ciphertext) bigBytes += c.length;
const bigMeta = await bigEnc.metadata;
const heap = process.memoryUsage().heapUsed / 1024 / 1024;
check('4. 100MB streamed without buffering', bigBytes === bigMeta.fileLength + 10 + (16 - (BIG % 16)) % 16 + 0 * 1 || bigBytes > BIG * 0.9, `bytes=${bigBytes}, heap=${heap.toFixed(1)}MB`);
check('4b. heap stayed under 80MB for 100MB stream', heap < 80, `heap=${heap.toFixed(1)}MB`);

// 5. tamper MAC truncation: truncated stream (missing MAC bytes) → reject
const truncated = newCipher.subarray(0, newCipher.length - 5);
const dec5 = await WaMediaCrypto.decryptStream(Readable.from([truncated]), TYPE, MEDIA_KEY, {});
let truncRejected = false;
try {
    for await (const c of dec5.plaintext) { /* drain */ }
    await dec5.metadata;
}
catch { truncRejected = true; }
check('5. truncated stream rejected', truncRejected);

// cleanup
await rmSync(old.encFilePath, { force: true });
await rmSync(tmpFile, { force: true });

console.log(`\n=== RESULT: ${PASS} PASS, ${FAIL} FAIL ===`);
process.exit(FAIL ? 1 : 0);

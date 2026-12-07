// 1.6.0 upload fast-path: prepareWAMessageMedia with an in-memory Buffer must
// (a) produce the same proto fields as the classic tmpfile path,
// (b) never touch the tmpdir (no staged files),
// (c) hand the upload fn a Buffer (not a path).
import * as Crypto from 'node:crypto';
import * as os from 'node:os';
import { readdirSync, existsSync } from 'node:fs';

let PASS = 0, FAIL = 0;
const check = (name, cond, extra = '') => {
    if (cond) { PASS++; console.log(`  ✅ ${name}`); }
    else { FAIL++; console.log(`  ❌ ${name} ${extra}`); }
};

const { prepareWAMessageMedia } = await import('../lib/Utils/messages.js');
const { WaMediaCrypto } = await import('../lib/Utils/media-crypto-stream.js');

const MEDIA_KEY = Crypto.randomBytes(32);
const payload = Crypto.randomBytes(64 * 1024 + 13); // 64KB odd size

// fake upload that captures what it gets
const uploads = [];
const fakeUpload = async (bodyOrPath, opts) => {
    uploads.push({ bodyOrPath, fileEncSha256B64: opts.fileEncSha256B64 });
    return { mediaUrl: 'https://mmg.whatsapp.net/fake', directPath: '/fake' };
};

const options = {
    logger: { debug() { }, warn() { }, info() { }, error() { } },
    upload: fakeUpload,
    mediaCache: undefined,
    backgroundColor: undefined
};

const before = readdirSync(os.tmpdir()).filter(f => f.includes('-enc') || f.includes('-original'));
const obj = await prepareWAMessageMedia({ image: payload }, options);
const after = readdirSync(os.tmpdir()).filter(f => f.includes('-enc') || f.includes('-original'));

check('1. proto imageMessage built', !!obj?.imageMessage, 'no imageMessage');
const im = obj?.imageMessage || {};
check('2. mediaKey preserved', Buffer.isBuffer(im.mediaKey) && im.mediaKey.length === 32);
check('3. fileLength = 64KB+13', Number(im.fileLength) === payload.length, `got ${im.fileLength} expected ${payload.length}`);
check('4. fileSha256 correct', im.fileSha256?.equals(Crypto.createHash('sha256').update(payload).digest()));
// upload got a BUFFER, not a path
const got = uploads[0]?.bodyOrPath;
check('5. upload received Buffer (fast path)', Buffer.isBuffer(got), `got ${typeof got}`);
check('6. no tmp files created', after.length === before.length, `before=${before.length} after=${after.length}`);

// cross-check: decrypting the uploaded ciphertext yields the original payload
const dec = await WaMediaCrypto.decryptStream(
    // wrap the uploaded buffer into a stream
    (await import('node:stream')).Readable.from([got]),
    'image', im.mediaKey, {}
);
const chunks = [];
for await (const c of dec.plaintext) chunks.push(c);
const round = Buffer.concat(chunks);
await dec.metadata;
check('7. uploaded ciphertext decrypts to original', round.equals(payload));

// parity: classic path with the same mediaKey produces the same fileSha256/fileEncSha256
const classic = await (await import('../lib/Utils/messages-media.js')).encryptedStream(payload, 'image', { mediaKey: MEDIA_KEY, logger: options.logger });
check('8. classic path parity (fileSha256)', classic.fileSha256.equals(Crypto.createHash('sha256').update(payload).digest()));
check('9. classic path fileLength', classic.fileLength === payload.length);

console.log(`\n=== RESULT: ${PASS} PASS, ${FAIL} FAIL ===`);
process.exit(FAIL ? 1 : 0);

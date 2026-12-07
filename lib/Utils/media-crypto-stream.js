import * as Crypto from 'node:crypto';
import { createWriteStream, promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough, Readable } from 'node:stream';
import { HttpError } from '../Addon/index.js';
import { hkdf } from './crypto.js';
import { generateMessageIDV2 } from './generics.js';
import { hkdfInfoKey } from './messages-media.js';

/**
 * Port of Zapo's `WaMediaCrypto` (media crypto with streaming support).
 *
 * Wire format is byte-for-byte the same as the classic Baileys one:
 *   ciphertext = AES-256-CBC(key, iv, plaintext) || HMAC-SHA256(macKey, iv||ciphertext)[0:10]
 *
 * What changes is the execution model:
 * - `encryptStream` / `decryptStream` pump data chunk-by-chunk through
 *   crypto streams (RAM O(chunk), not O(file)) and resolve hashes/MAC
 *   AFTER the stream ends ("verify late" like WA Web / Zapo do).
 */

const AES_BLOCK_SIZE = 16;
const HMAC_TRUNCATED_SIZE = 10;

const timingSafeEqual = (a, b) => {
    const A = Buffer.isBuffer(a) ? a : Buffer.from(a);
    const B = Buffer.isBuffer(b) ? b : Buffer.from(b);
    if (A.length !== B.length) {
        return false;
    }
    return Crypto.timingSafeEqual(A, B);
};

/** Slice a stream into aligned chunks, keeping a tail buffer between pushes. */
class ChunkAligner {
    constructor(chunkSize) {
        this.chunkSize = chunkSize;
        this.remainder = Buffer.alloc(0);
    }
    push(bytes) {
        const data = this.remainder.length ? Buffer.concat([this.remainder, bytes]) : bytes;
        const aligned = Math.floor(data.length / this.chunkSize) * this.chunkSize;
        this.remainder = data.subarray(aligned);
        return data.subarray(0, aligned);
    }
    flush() {
        const rest = this.remainder;
        this.remainder = Buffer.alloc(0);
        return rest;
    }
}

const writeChunkToWritable = async (stream, chunk) => {
    if (!chunk?.length) {
        return;
    }
    if (stream.write(chunk)) {
        return;
    }
    await new Promise((resolve, reject) => {
        const onDrain = () => {
            stream.off('error', onError);
            resolve();
        };
        const onError = (err) => {
            stream.off('drain', onDrain);
            reject(err);
        };
        stream.once('drain', onDrain);
        stream.once('error', onError);
    });
};

/**
 * Streaming media crypto (the Zapo port). Encryption/decryption with
 * "verify late" semantics: the returned streams emit decrypted/encrypted
 * bytes immediately, while MAC/hashes are checked when the stream ends.
 */
export const WaMediaCrypto = {
    /** Encrypts a full in-memory buffer. Returns ciphertextHmac + hashes + the mediaKey used. */
    async encryptBytes(mediaType, mediaKey, plaintext) {
        const key = mediaKey ?? Crypto.randomBytes(32);
        const keys = await getMediaKeysInternal(mediaType, key);
        const cipher = Crypto.createCipheriv('aes-256-cbc', keys.cipherKey, keys.iv);
        const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
        const mac = Crypto.createHmac('sha256', keys.macKey).update(keys.iv).update(ciphertext).digest().subarray(0, HMAC_TRUNCATED_SIZE);
        const ciphertextHmac = Buffer.concat([ciphertext, mac]);
        return {
            ciphertextHmac,
            mediaKey: key,
            fileSha256: Crypto.createHash('sha256').update(plaintext).digest(),
            fileEncSha256: Crypto.createHash('sha256').update(ciphertextHmac).digest(),
            fileLength: plaintext.length
        };
    },
    /**
     * Streaming encrypt: returns a `ciphertext` Readable plus a `metadata`
     * promise (fileSha256/fileEncSha256/fileLength) resolved at stream end.
     */
    async encryptStream(mediaType, mediaKey, plaintext) {
        const keys = await getMediaKeysInternal(mediaType, mediaKey);
        const cipher = Crypto.createCipheriv('aes-256-cbc', keys.cipherKey, keys.iv);
        const hmac = Crypto.createHmac('sha256', keys.macKey).update(keys.iv);
        const plainHash = Crypto.createHash('sha256');
        const encHash = Crypto.createHash('sha256');
        let fileLength = 0;
        const output = new PassThrough();
        const metadata = (async () => {
            try {
                for await (const chunk of plaintext) {
                    const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
                    if (!data.length) {
                        continue;
                    }
                    fileLength += data.length;
                    plainHash.update(data);
                    const enc = cipher.update(data);
                    if (enc.length) {
                        hmac.update(enc);
                        encHash.update(enc);
                        await writeChunkToWritable(output, enc);
                    }
                }
                const final = cipher.final();
                hmac.update(final);
                encHash.update(final);
                await writeChunkToWritable(output, final);
                const mac = hmac.digest().subarray(0, HMAC_TRUNCATED_SIZE);
                encHash.update(mac);
                await writeChunkToWritable(output, mac);
                output.end();
                return {
                    fileSha256: plainHash.digest(),
                    fileEncSha256: encHash.digest(),
                    fileLength
                };
            }
            catch (error) {
                output.destroy(error);
                throw error;
            }
        })();
        return { ciphertext: output, metadata };
    },
    /**
     * Streaming decrypt: returns a `plaintext` Readable plus a `metadata`
     * promise that REJECTS on MAC mismatch / hash mismatch at stream end.
     * RAM stays O(chunk) — the whole point of the port.
     */
    async decryptStream(encrypted, mediaType, mediaKey, expected = {}) {
        const keys = await getMediaKeysInternal(mediaType, mediaKey);
        const decipher = Crypto.createDecipheriv('aes-256-cbc', keys.cipherKey, keys.iv);
        const hmac = Crypto.createHmac('sha256', keys.macKey).update(keys.iv);
        const encHash = Crypto.createHash('sha256');
        const plainHash = Crypto.createHash('sha256');
        const aligner = new ChunkAligner(AES_BLOCK_SIZE);
        // hold back the last 10 bytes until we know they are the MAC, not ciphertext
        let trailing = Buffer.alloc(0);
        const plaintext = new PassThrough();
        const metadata = (async () => {
            try {
                for await (const chunk of encrypted) {
                    let data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
                    if (!data.length) {
                        continue;
                    }
                    data = Buffer.concat([trailing, data]);
                    // everything except the last 10 bytes is ciphertext
                    const keep = Math.max(0, data.length - HMAC_TRUNCATED_SIZE);
                    const certain = data.subarray(0, keep);
                    trailing = data.subarray(keep);
                    if (!certain.length) {
                        continue;
                    }
                    encHash.update(certain);
                    hmac.update(certain);
                    // decrypt only block-aligned data; keep the tail for the next round
                    const aligned = aligner.push(certain);
                    if (aligned.length) {
                        const dec = decipher.update(aligned);
                        if (dec.length) {
                            plainHash.update(dec);
                            await writeChunkToWritable(plaintext, dec);
                        }
                    }
                }
                if (trailing.length !== HMAC_TRUNCATED_SIZE) {
                    throw new HttpError(`ciphertext too short: ${trailing.length}`, { statusCode: 400 });
                }
                // the 10 trailing bytes ARE the MAC — they belong to the
                // encrypted file (fileEncSha256 covers ciphertext+MAC)
                encHash.update(trailing);
                if (!expected.skipMacVerification) {
                    const signature = hmac.digest().subarray(0, HMAC_TRUNCATED_SIZE);
                    if (!timingSafeEqual(signature, trailing)) {
                        throw new HttpError('media MAC mismatch', { statusCode: 400 });
                    }
                }
                const decFinal = decipher.final();
                if (decFinal.length) {
                    plainHash.update(decFinal);
                    await writeChunkToWritable(plaintext, decFinal);
                }
                const fileSha256 = plainHash.digest();
                const fileEncSha256 = encHash.digest();
                if (expected.fileSha256 && !timingSafeEqual(fileSha256, expected.fileSha256)) {
                    throw new HttpError('plaintext file hash mismatch', { statusCode: 400 });
                }
                if (expected.fileEncSha256 && !timingSafeEqual(fileEncSha256, expected.fileEncSha256)) {
                    throw new HttpError('encrypted file hash mismatch', { statusCode: 400 });
                }
                plaintext.end();
                return { fileSha256, fileEncSha256 };
            }
            catch (error) {
                plaintext.destroy(error);
                throw error;
            }
        })();
        // The plaintext stream ALSO rejects with the same error (destroy above),
        // so a consumer that drains the stream sees the failure already. Mark the
        // metadata promise as handled to avoid an unhandledRejection duplicate
        // (Zapo pattern: decrypted.metadata.catch(() => undefined)).
        metadata.catch(() => undefined);
        return { plaintext, metadata };
    }
};

async function getMediaKeysInternal(mediaType, mediaKey) {
    if (!mediaKey?.length) {
        throw new HttpError('Cannot derive from empty media key', { statusCode: 400 });
    }
    const expanded = hkdf(mediaKey, 112, { info: hkdfInfoKey(mediaType) });
    return {
        iv: expanded.slice(0, 16),
        cipherKey: expanded.slice(16, 48),
        macKey: expanded.slice(48, 80)
    };
}

/**
 * Encrypts `plaintext` (stream or buffer) to a temporary file and returns
 * path/size/hashes — used when the upload URL needs the enc hash BEFORE the
 * body starts (WhatsApp's URL embeds fileEncSha256).
 */
export const encryptedStreamToFile = async (mediaType, mediaKey, plaintext, { logger } = {}) => {
    const source = Buffer.isBuffer(plaintext) ? Readable.from([plaintext]) : plaintext;
    const { ciphertext, metadata } = await WaMediaCrypto.encryptStream(mediaType, mediaKey, source);
    const encFilePath = join(tmpdir(), mediaType + generateMessageIDV2() + '-enc');
    const fileWriteStream = createWriteStream(encFilePath);
    let fileLength = 0;
    const write = new Promise(async (resolve, reject) => {
        fileWriteStream.on('error', reject);
        ciphertext.on('error', reject);
        try {
            for await (const chunk of ciphertext) {
                fileLength += chunk.length;
                if (!fileWriteStream.write(chunk)) {
                    await new Promise(r => fileWriteStream.once('drain', r));
                }
            }
            await new Promise(r => {
                fileWriteStream.end(r);
            });
            resolve();
        }
        catch (error) {
            reject(error);
        }
    });
    try {
        const meta = await Promise.all([write, metadata]).then(([w, m]) => m);
        return {
            encFilePath,
            fileLength,
            mediaKey,
            ...meta
        };
    }
    catch (error) {
        fileWriteStream.destroy();
        ciphertext.destroy();
        try {
            await fs.unlink(encFilePath);
        }
        catch {
            logger?.warn?.('failed deleting tmp file');
        }
        throw error;
    }
};

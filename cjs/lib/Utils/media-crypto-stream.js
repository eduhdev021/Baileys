var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);
var media_crypto_stream_exports = {};
__export(media_crypto_stream_exports, {
  WaMediaCrypto: () => WaMediaCrypto,
  encryptedStreamToFile: () => encryptedStreamToFile
});
module.exports = __toCommonJS(media_crypto_stream_exports);
var Crypto = __toESM(require("node:crypto"), 1);
var import_node_fs = require("node:fs");
var import_node_os = require("node:os");
var import_node_path = require("node:path");
var import_node_stream = require("node:stream");
var import_Addon = require("../Addon/index.js");
var import_crypto = require("./crypto.js");
var import_generics = require("./generics.js");
var import_messages_media = require("./messages-media.js");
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
      stream.off("error", onError);
      resolve();
    };
    const onError = (err) => {
      stream.off("drain", onDrain);
      reject(err);
    };
    stream.once("drain", onDrain);
    stream.once("error", onError);
  });
};
const WaMediaCrypto = {
  /** Encrypts a full in-memory buffer. Returns ciphertextHmac + hashes + the mediaKey used. */
  async encryptBytes(mediaType, mediaKey, plaintext) {
    const key = mediaKey ?? Crypto.randomBytes(32);
    const keys = await getMediaKeysInternal(mediaType, key);
    const cipher = Crypto.createCipheriv("aes-256-cbc", keys.cipherKey, keys.iv);
    const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    const mac = Crypto.createHmac("sha256", keys.macKey).update(keys.iv).update(ciphertext).digest().subarray(0, HMAC_TRUNCATED_SIZE);
    const ciphertextHmac = Buffer.concat([ciphertext, mac]);
    return {
      ciphertextHmac,
      mediaKey: key,
      fileSha256: Crypto.createHash("sha256").update(plaintext).digest(),
      fileEncSha256: Crypto.createHash("sha256").update(ciphertextHmac).digest(),
      fileLength: plaintext.length
    };
  },
  /**
   * Streaming encrypt: returns a `ciphertext` Readable plus a `metadata`
   * promise (fileSha256/fileEncSha256/fileLength) resolved at stream end.
   */
  async encryptStream(mediaType, mediaKey, plaintext) {
    const keys = await getMediaKeysInternal(mediaType, mediaKey);
    const cipher = Crypto.createCipheriv("aes-256-cbc", keys.cipherKey, keys.iv);
    const hmac = Crypto.createHmac("sha256", keys.macKey).update(keys.iv);
    const plainHash = Crypto.createHash("sha256");
    const encHash = Crypto.createHash("sha256");
    let fileLength = 0;
    const output = new import_node_stream.PassThrough();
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
      } catch (error) {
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
    const decipher = Crypto.createDecipheriv("aes-256-cbc", keys.cipherKey, keys.iv);
    const hmac = Crypto.createHmac("sha256", keys.macKey).update(keys.iv);
    const encHash = Crypto.createHash("sha256");
    const plainHash = Crypto.createHash("sha256");
    const aligner = new ChunkAligner(AES_BLOCK_SIZE);
    let trailing = Buffer.alloc(0);
    const plaintext = new import_node_stream.PassThrough();
    const metadata = (async () => {
      try {
        for await (const chunk of encrypted) {
          let data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          if (!data.length) {
            continue;
          }
          data = Buffer.concat([trailing, data]);
          const keep = Math.max(0, data.length - HMAC_TRUNCATED_SIZE);
          const certain = data.subarray(0, keep);
          trailing = data.subarray(keep);
          if (!certain.length) {
            continue;
          }
          encHash.update(certain);
          hmac.update(certain);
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
          throw new import_Addon.HttpError(`ciphertext too short: ${trailing.length}`, { statusCode: 400 });
        }
        encHash.update(trailing);
        if (!expected.skipMacVerification) {
          const signature = hmac.digest().subarray(0, HMAC_TRUNCATED_SIZE);
          if (!timingSafeEqual(signature, trailing)) {
            throw new import_Addon.HttpError("media MAC mismatch", { statusCode: 400 });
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
          throw new import_Addon.HttpError("plaintext file hash mismatch", { statusCode: 400 });
        }
        if (expected.fileEncSha256 && !timingSafeEqual(fileEncSha256, expected.fileEncSha256)) {
          throw new import_Addon.HttpError("encrypted file hash mismatch", { statusCode: 400 });
        }
        plaintext.end();
        return { fileSha256, fileEncSha256 };
      } catch (error) {
        plaintext.destroy(error);
        throw error;
      }
    })();
    metadata.catch(() => void 0);
    return { plaintext, metadata };
  }
};
async function getMediaKeysInternal(mediaType, mediaKey) {
  if (!mediaKey?.length) {
    throw new import_Addon.HttpError("Cannot derive from empty media key", { statusCode: 400 });
  }
  const expanded = (0, import_crypto.hkdf)(mediaKey, 112, { info: (0, import_messages_media.hkdfInfoKey)(mediaType) });
  return {
    iv: expanded.slice(0, 16),
    cipherKey: expanded.slice(16, 48),
    macKey: expanded.slice(48, 80)
  };
}
const encryptedStreamToFile = async (mediaType, mediaKey, plaintext, { logger } = {}) => {
  const source = Buffer.isBuffer(plaintext) ? import_node_stream.Readable.from([plaintext]) : plaintext;
  const { ciphertext, metadata } = await WaMediaCrypto.encryptStream(mediaType, mediaKey, source);
  const encFilePath = (0, import_node_path.join)((0, import_node_os.tmpdir)(), mediaType + (0, import_generics.generateMessageIDV2)() + "-enc");
  const fileWriteStream = (0, import_node_fs.createWriteStream)(encFilePath);
  let fileLength = 0;
  const write = new Promise(async (resolve, reject) => {
    fileWriteStream.on("error", reject);
    ciphertext.on("error", reject);
    try {
      for await (const chunk of ciphertext) {
        fileLength += chunk.length;
        if (!fileWriteStream.write(chunk)) {
          await new Promise((r) => fileWriteStream.once("drain", r));
        }
      }
      await new Promise((r) => {
        fileWriteStream.end(r);
      });
      resolve();
    } catch (error) {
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
  } catch (error) {
    fileWriteStream.destroy();
    ciphertext.destroy();
    try {
      await import_node_fs.promises.unlink(encFilePath);
    } catch {
      logger?.warn?.("failed deleting tmp file");
    }
    throw error;
  }
};
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  WaMediaCrypto,
  encryptedStreamToFile
});

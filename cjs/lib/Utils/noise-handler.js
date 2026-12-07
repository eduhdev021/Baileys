var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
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
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);
var noise_handler_exports = {};
__export(noise_handler_exports, {
  makeNoiseHandler: () => makeNoiseHandler,
  verifyNoiseCertificateChain: () => verifyNoiseCertificateChain
});
module.exports = __toCommonJS(noise_handler_exports);
var import_WAProto = require("../../WAProto/index.js");
var import_Addon = require("../Addon/index.js");
var import_Defaults = require("../Defaults/index.js");
var import_WABinary = require("../WABinary/index.js");
var import_crypto = require("./crypto.js");
const IV_LENGTH = 12;
const EMPTY_BUFFER = Buffer.alloc(0);
const generateIV = (counter) => {
  const iv = new ArrayBuffer(IV_LENGTH);
  new DataView(iv).setUint32(8, counter);
  return new Uint8Array(iv);
};
class TransportState {
  constructor(encKey, decKey) {
    this.encKey = encKey;
    this.decKey = decKey;
    this.readCounter = 0;
    this.writeCounter = 0;
    this.iv = new Uint8Array(IV_LENGTH);
  }
  encrypt(plaintext) {
    const c = this.writeCounter++;
    this.iv[8] = c >>> 24 & 255;
    this.iv[9] = c >>> 16 & 255;
    this.iv[10] = c >>> 8 & 255;
    this.iv[11] = c & 255;
    return (0, import_crypto.aesEncryptGCM)(plaintext, this.encKey, this.iv, EMPTY_BUFFER);
  }
  decrypt(ciphertext) {
    const c = this.readCounter++;
    this.iv[8] = c >>> 24 & 255;
    this.iv[9] = c >>> 16 & 255;
    this.iv[10] = c >>> 8 & 255;
    this.iv[11] = c & 255;
    return (0, import_crypto.aesDecryptGCM)(ciphertext, this.decKey, this.iv, EMPTY_BUFFER);
  }
}
const invalidCertificate = (message) => new import_Addon.HttpError(message, { statusCode: 400 });
const parseNoiseCertificate = (cert, name) => {
  if (!cert?.details?.length || !cert?.signature?.length) {
    throw invalidCertificate(`invalid noise ${name} certificate`);
  }
  let details;
  try {
    details = import_WAProto.proto.CertChain.NoiseCertificate.Details.decode(cert.details);
  } catch {
    throw invalidCertificate(`invalid noise ${name} certificate details`);
  }
  const { serial, issuerSerial, key } = details;
  if (serial === null || serial === void 0) {
    throw invalidCertificate(`noise ${name} certificate is missing its serial`);
  }
  if (issuerSerial === null || issuerSerial === void 0) {
    throw invalidCertificate(`noise ${name} certificate is missing its issuer serial`);
  }
  if (!key?.length) {
    throw invalidCertificate(`noise ${name} certificate is missing its key`);
  }
  return { serial, issuerSerial, key, details: cert.details, signature: cert.signature };
};
const verifyNoiseCertificateChain = (certChain, serverStaticKey, root = { publicKey: import_Defaults.WA_CERT_DETAILS.PUBLIC_KEY, serial: import_Defaults.WA_CERT_DETAILS.SERIAL }) => {
  let decoded;
  try {
    decoded = import_WAProto.proto.CertChain.decode(certChain);
  } catch {
    throw invalidCertificate("invalid noise certificate chain");
  }
  const intermediate = parseNoiseCertificate(decoded.intermediate, "intermediate");
  if (intermediate.issuerSerial !== (root.serial ?? 0)) {
    throw invalidCertificate("noise intermediate certificate was not issued by the root");
  }
  if (!import_crypto.Curve.verify(Buffer.from(root.publicKey), intermediate.details, intermediate.signature)) {
    throw invalidCertificate("noise intermediate certificate signature invalid");
  }
  const leaf = parseNoiseCertificate(decoded.leaf, "leaf");
  if (leaf.issuerSerial !== intermediate.serial) {
    throw invalidCertificate("noise leaf certificate was not issued by the intermediate");
  }
  if (!import_crypto.Curve.verify(intermediate.key, leaf.details, leaf.signature)) {
    throw invalidCertificate("noise certificate signature invalid");
  }
  if (!Buffer.from(leaf.key).equals(Buffer.from(serverStaticKey))) {
    throw invalidCertificate("noise leaf certificate key does not match the server static key");
  }
};
const makeNoiseHandler = ({ keyPair: { private: privateKey, public: publicKey }, NOISE_HEADER, logger, routingInfo, certificateRoot }) => {
  logger = logger.child({ class: "ns" });
  const data = Buffer.from(import_Defaults.NOISE_MODE);
  let hash = data.byteLength === 32 ? data : (0, import_crypto.sha256)(data);
  let salt = hash;
  let encKey = hash;
  let decKey = hash;
  let counter = 0;
  let sentIntro = false;
  let inBytes = Buffer.alloc(0);
  let transport = null;
  let isWaitingForTransport = false;
  let pendingOnFrame = null;
  let introHeader;
  if (routingInfo) {
    introHeader = Buffer.alloc(7 + routingInfo.byteLength + NOISE_HEADER.length);
    introHeader.write("ED", 0, "utf8");
    introHeader.writeUint8(0, 2);
    introHeader.writeUint8(1, 3);
    introHeader.writeUint8(routingInfo.byteLength >> 16, 4);
    introHeader.writeUint16BE(routingInfo.byteLength & 65535, 5);
    introHeader.set(routingInfo, 7);
    introHeader.set(NOISE_HEADER, 7 + routingInfo.byteLength);
  } else {
    introHeader = Buffer.from(NOISE_HEADER);
  }
  const authenticate = (data2) => {
    if (!transport) {
      hash = (0, import_crypto.sha256)(Buffer.concat([hash, data2]));
    }
  };
  const encrypt = (plaintext) => {
    if (transport) {
      return transport.encrypt(plaintext);
    }
    const result = (0, import_crypto.aesEncryptGCM)(plaintext, encKey, generateIV(counter++), hash);
    authenticate(result);
    return result;
  };
  const decrypt = (ciphertext) => {
    if (transport) {
      return transport.decrypt(ciphertext);
    }
    const result = (0, import_crypto.aesDecryptGCM)(ciphertext, decKey, generateIV(counter++), hash);
    authenticate(ciphertext);
    return result;
  };
  const localHKDF = (data2) => {
    const key = (0, import_crypto.hkdf)(Buffer.from(data2), 64, { salt, info: "" });
    return [key.subarray(0, 32), key.subarray(32)];
  };
  const mixIntoKey = (data2) => {
    const [write, read] = localHKDF(data2);
    salt = write;
    encKey = read;
    decKey = read;
    counter = 0;
  };
  const finishInit = async () => {
    isWaitingForTransport = true;
    const [write, read] = localHKDF(new Uint8Array(0));
    transport = new TransportState(write, read);
    isWaitingForTransport = false;
    logger.trace("Noise handler transitioned to Transport state");
    if (pendingOnFrame) {
      logger.trace({ length: inBytes.length }, "Flushing buffered frames after transport ready");
      await processData(pendingOnFrame);
      pendingOnFrame = null;
    }
  };
  const processData = async (onFrame) => {
    let size;
    while (true) {
      if (inBytes.length < 3)
        return;
      size = inBytes[0] << 16 | inBytes[1] << 8 | inBytes[2];
      if (inBytes.length < size + 3)
        return;
      let frame = inBytes.subarray(3, size + 3);
      inBytes = inBytes.subarray(size + 3);
      if (transport) {
        const result = transport.decrypt(frame);
        frame = await (0, import_WABinary.decodeBinaryNode)(result);
      }
      if (logger.level === "trace") {
        logger.trace({ msg: frame?.attrs?.id }, "recv frame");
      }
      onFrame(frame);
    }
  };
  authenticate(NOISE_HEADER);
  authenticate(publicKey);
  return {
    encrypt,
    decrypt,
    authenticate,
    mixIntoKey,
    finishInit,
    processHandshake: ({ serverHello }, noiseKey) => {
      if (!serverHello?.ephemeral?.length || !serverHello.static?.length || !serverHello.payload?.length) {
        throw new import_Addon.HttpError("invalid noise server hello", { statusCode: 400 });
      }
      authenticate(serverHello.ephemeral);
      mixIntoKey(import_crypto.Curve.sharedKey(privateKey, serverHello.ephemeral));
      const serverStaticKey = decrypt(serverHello.static);
      mixIntoKey(import_crypto.Curve.sharedKey(privateKey, serverStaticKey));
      const certificate = decrypt(serverHello.payload);
      verifyNoiseCertificateChain(certificate, serverStaticKey, certificateRoot);
      const keyEnc = encrypt(noiseKey.public);
      mixIntoKey(import_crypto.Curve.sharedKey(noiseKey.private, serverHello.ephemeral));
      return keyEnc;
    },
    encodeFrame: (data2) => {
      if (transport) {
        data2 = transport.encrypt(data2);
      }
      const dataLen = data2.byteLength;
      const introSize = sentIntro ? 0 : introHeader.length;
      const frame = Buffer.allocUnsafe(introSize + 3 + dataLen);
      if (!sentIntro) {
        frame.set(introHeader);
        sentIntro = true;
      }
      frame[introSize] = dataLen >>> 16 & 255;
      frame[introSize + 1] = dataLen >>> 8 & 255;
      frame[introSize + 2] = dataLen & 255;
      frame.set(data2, introSize + 3);
      return frame;
    },
    decodeFrame: async (newData, onFrame) => {
      if (isWaitingForTransport) {
        inBytes = Buffer.concat([inBytes, newData]);
        pendingOnFrame = onFrame;
        return;
      }
      if (inBytes.length === 0) {
        inBytes = Buffer.from(newData);
      } else {
        inBytes = Buffer.concat([inBytes, newData]);
      }
      await processData(onFrame);
    }
  };
};
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  makeNoiseHandler,
  verifyNoiseCertificateChain
});

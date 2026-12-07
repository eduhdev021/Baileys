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
var message_secret_crypto_exports = {};
__export(message_secret_crypto_exports, {
  messageSecretCrypto: () => messageSecretCrypto
});
module.exports = __toCommonJS(message_secret_crypto_exports);
var import_node_crypto = require("node:crypto");
const GCM_IV_LENGTH = 12;
const GCM_TAG_LENGTH = 16;
const MESSAGE_SECRET_LENGTH = 32;
const BOT_MESSAGE_INFO = "Bot Message";
const AAD_USE_CASES = /* @__PURE__ */ new Set(["Poll Vote", "Event Response"]);
const assertSecret = (secret) => {
  if (secret.length !== MESSAGE_SECRET_LENGTH) {
    throw new Error(`invalid messageSecret size: expected ${MESSAGE_SECRET_LENGTH}, got ${secret.length}`);
  }
};
const assertEnvelope = (iv, payload) => {
  if (iv.length !== GCM_IV_LENGTH) {
    throw new Error(`invalid IV size: expected ${GCM_IV_LENGTH}, got ${iv.length}`);
  }
  if (payload.length < GCM_TAG_LENGTH) {
    throw new Error(`encrypted payload too short: need at least ${GCM_TAG_LENGTH} bytes, got ${payload.length}`);
  }
};
const hkdf32 = (ikm, info) => new Uint8Array((0, import_node_crypto.hkdfSync)("sha256", ikm, Buffer.alloc(32), Buffer.from(info), 32));
const gcmSeal = (key, iv, aad, plaintext) => {
  const cipher = (0, import_node_crypto.createCipheriv)("aes-256-gcm", key, iv);
  if (aad)
    cipher.setAAD(Buffer.from(aad));
  return new Uint8Array(Buffer.concat([cipher.update(plaintext), cipher.final(), cipher.getAuthTag()]));
};
const gcmOpen = (key, iv, aad, payload) => {
  const decipher = (0, import_node_crypto.createDecipheriv)("aes-256-gcm", key, iv);
  decipher.setAuthTag(payload.subarray(payload.length - GCM_TAG_LENGTH));
  if (aad)
    decipher.setAAD(Buffer.from(aad));
  return new Uint8Array(Buffer.concat([decipher.update(payload.subarray(0, payload.length - GCM_TAG_LENGTH)), decipher.final()]));
};
const addonAad = (useCase, stanzaId, addonSender) => AAD_USE_CASES.has(useCase) ? `${stanzaId}\0${addonSender}` : "";
const messageSecretCrypto = {
  deriveAddonKey(messageSecret, stanzaId, originalSender, addonSender, useCase) {
    assertSecret(messageSecret);
    return hkdf32(messageSecret, stanzaId + originalSender + addonSender + useCase);
  },
  encryptAddon(plaintext, messageSecret, iv, stanzaId, { originalSender, addonSender }, useCase) {
    if (iv.length !== GCM_IV_LENGTH) {
      throw new Error(`invalid IV size: expected ${GCM_IV_LENGTH}, got ${iv.length}`);
    }
    const key = this.deriveAddonKey(messageSecret, stanzaId, originalSender, addonSender, useCase);
    return gcmSeal(key, iv, addonAad(useCase, stanzaId, addonSender), plaintext);
  },
  /** Tries each pair in order, returns the first that authenticates; throws if none does */
  decryptAddon(encPayload, iv, messageSecret, stanzaId, candidates, useCase) {
    assertEnvelope(iv, encPayload);
    assertSecret(messageSecret);
    if (!candidates.length)
      throw new Error("no JID candidates supplied");
    for (const [index, { originalSender, addonSender }] of candidates.entries()) {
      const key = this.deriveAddonKey(messageSecret, stanzaId, originalSender, addonSender, useCase);
      try {
        return { plaintext: gcmOpen(key, iv, addonAad(useCase, stanzaId, addonSender), encPayload), index };
      } catch {
      }
    }
    throw new Error("GCM tag verification failed");
  },
  deriveBotMessageKey(messageSecret, { msgId, targetSender, botJid }) {
    assertSecret(messageSecret);
    return hkdf32(hkdf32(messageSecret, BOT_MESSAGE_INFO), msgId + targetSender + botJid);
  },
  encryptBotMessage(plaintext, messageSecret, iv, candidate) {
    if (iv.length !== GCM_IV_LENGTH) {
      throw new Error(`invalid IV size: expected ${GCM_IV_LENGTH}, got ${iv.length}`);
    }
    const key = this.deriveBotMessageKey(messageSecret, candidate);
    return gcmSeal(key, iv, `${candidate.msgId}\0${candidate.botJid}`, plaintext);
  },
  /** Tries each candidate in order, returns the first that authenticates; throws if none does */
  decryptBotMessage(encPayload, iv, messageSecret, candidates) {
    assertEnvelope(iv, encPayload);
    assertSecret(messageSecret);
    if (!candidates.length)
      throw new Error("no JID candidates supplied");
    for (const [index, candidate] of candidates.entries()) {
      const key = this.deriveBotMessageKey(messageSecret, candidate);
      try {
        return { plaintext: gcmOpen(key, iv, `${candidate.msgId}\0${candidate.botJid}`, encPayload), index };
      } catch {
      }
    }
    throw new Error("GCM tag verification failed");
  }
};
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  messageSecretCrypto
});

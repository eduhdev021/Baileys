"use strict";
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
var bots_exports = {};
__export(bots_exports, {
  BOT_KNOWN_JIDS: () => BOT_KNOWN_JIDS,
  BLOKS_VERSIONING_ID: () => BLOKS_VERSIONING_ID,
  BOT_RENDERING_PIXEL_DENSITY: () => BOT_RENDERING_PIXEL_DENSITY,
  BOT_MSG_EDIT_TYPES: () => BOT_MSG_EDIT_TYPES,
  BOT_DEFAULT_CAPABILITIES: () => BOT_DEFAULT_CAPABILITIES,
  resolveBotFbidJid: () => resolveBotFbidJid,
  genBotMsgSecret: () => genBotMsgSecret,
  makeBotsSocket: () => makeBotsSocket
});
module.exports = __toCommonJS(bots_exports);
var import_node_crypto = require("node:crypto");
var import_WAProto = require("../../WAProto/index.js");
var import_Addon = require("../Addon/index.js");
var import_crypto = require("../Utils/crypto.js");
var import_WABinary = require("../WABinary/index.js");
var import_WAUSync = require("../WAUSync/index.js");
const BOT_KNOWN_JIDS = Object.freeze({
  META_AI_PN: "13135550002@s.whatsapp.net",
  META_AI_FBID: "867051314767696@bot",
  META_AI_TEE_FBID: "1273596044787272@bot",
  META_AI_SIDECHAT_FBID: "867051314767696555@bot",
  MANUS_FBID: "1807055946647696@bot",
  HATCH_FBID: "1807055946647697@bot"
});
const BLOKS_VERSIONING_ID = "98153664e5d904059a94ea08a59fc7eeaf977544cec64ab3ab793c0ce001eb92";
const BOT_RENDERING_PIXEL_DENSITY = 2.8125;
const BOT_HKDF_INFO = Buffer.from("Bot Message", "utf-8");
const BOT_MSG_SECRET_BYTES = 32;
const BOT_MSG_EDIT_TYPES = Object.freeze({
  FIRST: "first",
  INNER: "inner",
  LAST: "last",
  FULL: "full"
});
const BOT_DEFAULT_CAPABILITIES = (() => {
  const cap = import_WAProto.proto.BotCapabilityMetadata.BotCapabilityType;
  return [
    cap.RICH_RESPONSE_HEADING,
    cap.RICH_RESPONSE_NESTED_LIST,
    cap.RICH_RESPONSE_TABLE,
    cap.RICH_RESPONSE_CODE,
    cap.RICH_RESPONSE_STRUCTURED_RESPONSE,
    cap.RICH_RESPONSE_SUB_HEADING,
    cap.RICH_RESPONSE_LATEX,
    cap.RICH_RESPONSE_INLINE_REELS,
    cap.RICH_RESPONSE_LATEX_INLINE,
    cap.RICH_RESPONSE_UNIFIED_RESPONSE,
    cap.RICH_RESPONSE_SOURCES_IN_MESSAGE,
    cap.RICH_RESPONSE_UNIFIED_TEXT_COMPONENT,
    cap.RICH_RESPONSE_UNIFIED_SOURCES,
    cap.RICH_RESPONSE_UNIFIED_DOMAIN_CITATIONS,
    cap.RICH_RESPONSE_UR_INLINE_REELS_ENABLED
  ];
})();
const isBotJid = (jid) => typeof jid === "string" && jid.endsWith("@bot");
const BOT_SERVER = "bot";
const PN_TO_FBID_BOT = {
  [BOT_KNOWN_JIDS.META_AI_PN]: BOT_KNOWN_JIDS.META_AI_FBID
};
function resolveBotFbidJid(jid) {
  return isBotJid(jid) ? jid : PN_TO_FBID_BOT[jid] ?? null;
}
function normalizeBotJidToFbid(botJid) {
  const resolved = resolveBotFbidJid(botJid);
  if (!resolved) {
    throw new import_Addon.HttpError(`Not a bot JID: ${botJid} (expected a @bot JID)`, { statusCode: 400 });
  }
  return resolved;
}
function genBotMsgSecret(messageSecret) {
  if (!messageSecret?.length || messageSecret.length !== 32) {
    throw new import_Addon.HttpError("bot parent message secret must be 32 bytes", { statusCode: 400 });
  }
  return (0, import_crypto.hkdf)(messageSecret, BOT_MSG_SECRET_BYTES, { info: BOT_HKDF_INFO });
}
function makeBotsSocket(config) {
  const sock = config;
  const { query, executeUSyncQuery, sendMessage } = sock;
  const listBots = async () => {
    const result = await query({
      tag: "iq",
      attrs: {
        type: "get",
        xmlns: "bot",
        to: import_WABinary.S_WHATSAPP_NET
      },
      content: [{ tag: "bot", attrs: { v: "2" } }]
    });
    const botRoot = (0, import_WABinary.getBinaryNodeChild)(result, "bot");
    if (!botRoot)
      return [];
    const defaultJid = (0, import_WABinary.getBinaryNodeChild)(botRoot, "default")?.attrs?.jid;
    const out = [];
    for (const section of (0, import_WABinary.getBinaryNodeChildren)(botRoot, "section")) {
      const sectionName = typeof section.attrs?.name === "string" ? section.attrs.name : void 0;
      for (const node of (0, import_WABinary.getBinaryNodeChildren)(section, "bot")) {
        const jid = node.attrs?.jid;
        const personaId = node.attrs?.persona_id;
        if (typeof jid !== "string" || typeof personaId !== "string")
          continue;
        const fbidUser = jid.split("@")[0]?.split(":")[0];
        out.push({
          jid,
          fbidJid: isBotJid(jid) ? jid : `${fbidUser}@${BOT_SERVER}`,
          personaId,
          isDefault: defaultJid !== void 0 && jid === defaultJid,
          section: sectionName,
          count: node.attrs?.count ? parseInt(node.attrs.count, 10) : void 0
        });
      }
    }
    return out;
  };
  const getBotProfile = async (jid, personaId) => {
    const usyncQuery = new import_WAUSync.USyncQuery().withBotProfileProtocol();
    const user = new import_WAUSync.USyncUser().withId(jid);
    if (personaId) {
      user.withPersonaId(personaId);
    }
    usyncQuery.withUser(user);
    const result = await executeUSyncQuery(usyncQuery);
    const entry = result?.list?.find((item) => item.id === jid);
    return entry?.bot ?? null;
  };
  const sendBotPrompt = async (to, content, options = {}) => {
    const isDirect = isBotJid(to);
    const botJid = isDirect ? to : options.botJid;
    if (!botJid) {
      throw new import_Addon.HttpError("sendBotPrompt: options.botJid is required when `to` is not a @bot JID", { statusCode: 400 });
    }
    const fbidBotJid = normalizeBotJidToFbid(botJid);
    if (isDirect) {
      const aiThreadId = options.aiThreadId ?? (0, import_node_crypto.randomUUID)();
      const messageContextInfo = {};
      const botMetadata = {};
      if (options.personaId) {
        botMetadata.personaId = options.personaId;
      }
      const capabilities = options.capabilities ?? BOT_DEFAULT_CAPABILITIES;
      if (capabilities.length > 0) {
        botMetadata.capabilityMetadata = { capabilities };
      }
      const threadType = options.aiThreadType ?? import_WAProto.proto.AIThreadInfo.AIThreadClientInfo.AIThreadType.DEFAULT;
      messageContextInfo.threadId = [
        {
          threadType: import_WAProto.proto.ThreadID.ThreadType.AI_THREAD,
          threadKey: { remoteJid: fbidBotJid, fromMe: true, id: aiThreadId }
        }
      ];
      botMetadata.botThreadInfo = { clientInfo: { type: threadType } };
      messageContextInfo.botMetadata = botMetadata;
      const enriched = typeof content === "string" ? { text: content, messageContextInfo } : { ...content, messageContextInfo: { ...(content.messageContextInfo ?? {}), ...messageContextInfo } };
      return sendMessage(fbidBotJid, enriched, options);
    }
    const mentionedJids = [fbidBotJid, ...(options.extraMentionedJids ?? []).filter((jid) => jid !== fbidBotJid)];
    const contextInfo = {
      mentionedJid: mentionedJids,
      ...(options.extraContextInfo ?? {})
    };
    const inner = typeof content === "string" ? { text: content } : { ...content };
    if (typeof content === "string") {
      inner.contextInfo = contextInfo;
    } else if (typeof content === "object" && content.text !== void 0) {
      inner.contextInfo = contextInfo;
    } else if (typeof content === "object" && content.image !== void 0) {
      inner.imageMessage = { ...(content.image ?? {}) };
      inner.imageMessage.contextInfo = contextInfo;
    } else {
      inner.contextInfo = contextInfo;
    }
    const wrapped = {
      messageContextInfo: {
        threadId: [],
        botMetadata: {
          botRenderingConfigMetadata: {
            bloksVersioningId: BLOKS_VERSIONING_ID,
            pixelDensity: BOT_RENDERING_PIXEL_DENSITY
          }
        }
      },
      botInvokeMessage: { message: inner }
    };
    return sendMessage(to, wrapped, options);
  };
  const decryptBotChunk = (input) => {
    try {
      const botMsgSecret = genBotMsgSecret(input.parentMessageSecret);
      if (!input.saltId || !input.targetSenderJid || !input.authorJid) {
        return null;
      }
      const info = Buffer.from(input.saltId + input.targetSenderJid + input.authorJid, "utf-8");
      const key = (0, import_crypto.hkdf)(botMsgSecret, BOT_MSG_SECRET_BYTES, { info });
      const aad = Buffer.from(input.saltId + input.authorJid, "utf-8");
      return (0, import_crypto.aesDecryptGCM)(input.encPayload, key, input.encIv, aad);
    } catch {
      return null;
    }
  };
  return {
    ...sock,
    listBots,
    getBotProfile,
    sendBotPrompt,
    decryptBotChunk
  };
}

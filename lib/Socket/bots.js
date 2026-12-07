import { randomUUID } from 'node:crypto';
import { proto } from '../../WAProto/index.js';
import { HttpError } from '../Addon/index.js';
import { aesDecryptGCM, hkdf } from '../Utils/crypto.js';
import { getBinaryNodeChild, getBinaryNodeChildren, S_WHATSAPP_NET } from '../WABinary/index.js';
import { USyncQuery, USyncUser } from '../WAUSync/index.js';
/** Known Meta-AI / third-party bot JIDs (constants from zapo-js 1.12.2, protocol/bot). */
export const BOT_KNOWN_JIDS = Object.freeze({
    META_AI_PN: '13135550002@s.whatsapp.net',
    META_AI_FBID: '867051314767696@bot',
    META_AI_TEE_FBID: '1273596044787272@bot',
    META_AI_SIDECHAT_FBID: '867051314767696555@bot',
    MANUS_FBID: '1807055946647696@bot',
    HATCH_FBID: '1807055946647697@bot'
});
/** Without a matching Bloks hash, Meta AI silently drops invoke mentions. */
export const BLOKS_VERSIONING_ID = '98153664e5d904059a94ea08a59fc7eeaf977544cec64ab3ab793c0ce001eb92';
export const BOT_RENDERING_PIXEL_DENSITY = 2.8125;
/** HKDF info + secret length for bot message secrets (zapo: WA_BOT_HKDF_INFO). */
const BOT_HKDF_INFO = Buffer.from('Bot Message', 'utf-8');
const BOT_MSG_SECRET_BYTES = 32;
export const BOT_MSG_EDIT_TYPES = Object.freeze({
    FIRST: 'first',
    INNER: 'inner',
    LAST: 'last',
    FULL: 'full'
});
/** Default rich-response capability set; bots may reject prompts without one. */
export const BOT_DEFAULT_CAPABILITIES = (() => {
    const cap = proto.BotCapabilityMetadata.BotCapabilityType;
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
const isBotJid = (jid) => typeof jid === 'string' && jid.endsWith('@bot');
const BOT_SERVER = 'bot';/** Maps a PN-form Meta AI JID to the FBID form the bot server expects. */
const PN_TO_FBID_BOT = {
    [BOT_KNOWN_JIDS.META_AI_PN]: BOT_KNOWN_JIDS.META_AI_FBID
};
export const resolveBotFbidJid = (jid) => isBotJid(jid) ? jid : (PN_TO_FBID_BOT[jid] ?? null);
const normalizeBotJidToFbid = (botJid) => {
    const resolved = resolveBotFbidJid(botJid);
    if (!resolved) {
        throw new HttpError(`Not a bot JID: ${botJid} (expected a @bot JID)`, { statusCode: 400 });
    }
    return resolved;
};
/** Derives the bot message secret from the parent message secret (HKDF 'Bot Message'). */
export const genBotMsgSecret = (messageSecret) => {
    if (!messageSecret?.length || messageSecret.length !== 32) {
        throw new HttpError('bot parent message secret must be 32 bytes', { statusCode: 400 });
    }
    // Our hkdf signature: hkdf(ikm, expandedLength, { salt, info }) — salt omitted = 32 zero bytes.
    return hkdf(messageSecret, BOT_MSG_SECRET_BYTES, { info: BOT_HKDF_INFO });
};
/**
 * Socket layer for Meta-AI / WhatsApp bots: listing, profiles, prompt sending
 * (direct + mention paths) and streaming chunk decryption. Wire format ported
 * from zapo-js 1.12.2.
 */
export const makeBotsSocket = (config) => {
    const sock = config;
    const { query, executeUSyncQuery, sendMessage } = sock;
    /** Lists the bots available to the current account, grouped by section. IQ: <bot v=2>. */
    const listBots = async () => {
        const result = await query({
            tag: 'iq',
            attrs: {
                type: 'get',
                xmlns: 'bot',
                to: S_WHATSAPP_NET
            },
            content: [{ tag: 'bot', attrs: { v: '2' } }]
        });
        const botRoot = getBinaryNodeChild(result, 'bot');
        if (!botRoot)
            return [];
        const defaultJid = getBinaryNodeChild(botRoot, 'default')?.attrs?.jid;
        const out = [];
        for (const section of getBinaryNodeChildren(botRoot, 'section')) {
            const sectionName = typeof section.attrs?.name === 'string' ? section.attrs.name : undefined;
            for (const node of getBinaryNodeChildren(section, 'bot')) {
                const jid = node.attrs?.jid;
                const personaId = node.attrs?.persona_id;
                if (typeof jid !== 'string' || typeof personaId !== 'string')
                    continue;
                // FBID form used for direct sends is derived from the persona/user part.
                const fbidUser = jid.split('@')[0]?.split(':')[0];
                out.push({
                    jid,
                    fbidJid: isBotJid(jid) ? jid : `${fbidUser}@${BOT_SERVER}`,
                    personaId,
                    isDefault: defaultJid !== undefined && jid === defaultJid,
                    section: sectionName,
                    count: node.attrs?.count ? parseInt(node.attrs.count, 10) : undefined
                });
            }
        }
        return out;
    };
    /** Fetches a single bot's profile (commands, prompts, creator metadata) via usync. */
    const getBotProfile = async (jid, personaId) => {
        const usyncQuery = new USyncQuery().withBotProfileProtocol();
        const user = new USyncUser().withId(jid);
        if (personaId) {
            user.withPersonaId(personaId);
        }
        usyncQuery.withUser(user);
        const result = await executeUSyncQuery(usyncQuery);
        const entry = result?.list?.find((item) => item.id === jid);
        return entry?.bot ?? null;
    };
    /**
     * Sends a prompt to a bot.
     * - Direct path: `to` is a `@bot` JID — attaches persona/capabilities and a
     *   fresh AI thread (reuse with `options.aiThreadId` to keep context).
     * - Mention path: `to` is a group/chat JID — `options.botJid` is REQUIRED;
     *   the bot is invoked via mention and persona/thread metadata is stripped
     *   (Meta AI silently drops the request otherwise).
     */
    const sendBotPrompt = async (to, content, options = {}) => {
        const isDirect = isBotJid(to);
        const botJid = isDirect ? to : options.botJid;
        if (!botJid) {
            throw new HttpError('sendBotPrompt: options.botJid is required when `to` is not a @bot JID', { statusCode: 400 });
        }
        const fbidBotJid = normalizeBotJidToFbid(botJid);
        if (isDirect) {
            const aiThreadId = options.aiThreadId ?? randomUUID();
            const messageContextInfo = {};
            const botMetadata = {};
            if (options.personaId) {
                botMetadata.personaId = options.personaId;
            }
            const capabilities = options.capabilities ?? BOT_DEFAULT_CAPABILITIES;
            if (capabilities.length > 0) {
                botMetadata.capabilityMetadata = { capabilities };
            }
            const threadType = options.aiThreadType ?? proto.AIThreadInfo.AIThreadClientInfo.AIThreadType.DEFAULT;
            messageContextInfo.threadId = [
                {
                    threadType: proto.ThreadID.ThreadType.AI_THREAD,
                    threadKey: { remoteJid: fbidBotJid, fromMe: true, id: aiThreadId }
                }
            ];
            botMetadata.botThreadInfo = { clientInfo: { type: threadType } };
            messageContextInfo.botMetadata = botMetadata;
            const enriched = typeof content === 'string'
                ? { text: content, messageContextInfo }
                : { ...content, messageContextInfo: { ...(content.messageContextInfo ?? {}), ...messageContextInfo } };
            return sendMessage(fbidBotJid, enriched, options);
        }
        // Mention path: Meta AI drops persona/invoker/capabilities/threadInfo.
        const mentionedJids = [fbidBotJid, ...(options.extraMentionedJids ?? []).filter((jid) => jid !== fbidBotJid)];
        const contextInfo = {
            mentionedJid: mentionedJids,
            ...(options.extraContextInfo ?? {})
        };
        const inner = typeof content === 'string'
            ? { text: content }
            : { ...content };
        // attach mention context on whichever body carries it
        if (typeof content === 'string') {
            inner.contextInfo = contextInfo;
        }
        else if (typeof content === 'object' && content.text !== undefined) {
            inner.contextInfo = contextInfo;
        }
        else if (typeof content === 'object' && content.image !== undefined) {
            inner.imageMessage = { ...(content.image ?? {}) };
            inner.imageMessage.contextInfo = contextInfo;
        }
        else {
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
    /**
     * Attempts to decrypt a streaming bot chunk. The parent prompt's
     * `messageContextInfo.messageSecret` (32 bytes) seeds an HKDF
     * ('Bot Message') whose output re-derives per chunk via saltId +
     * targetSenderJid + authorJid. Returns the decrypted plaintext or null
     * when the chunk is not decryptable with the given secret.
     */
    const decryptBotChunk = (input) => {
        try {
            const botMsgSecret = genBotMsgSecret(input.parentMessageSecret);
            if (!input.saltId || !input.targetSenderJid || !input.authorJid) {
                return null;
            }
            const info = Buffer.from(input.saltId + input.targetSenderJid + input.authorJid, 'utf-8');
            const key = hkdf(botMsgSecret, BOT_MSG_SECRET_BYTES, { info });
            // AAD mirrors zapo's buildAddonAdditionalData: saltId + authorJid.
            const aad = Buffer.from(input.saltId + input.authorJid, 'utf-8');
            // aesDecryptGCM(ciphertext, key, iv, additionalData)
            return aesDecryptGCM(input.encPayload, key, input.encIv, aad);
        }
        catch {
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
};

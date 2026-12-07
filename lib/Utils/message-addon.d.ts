import type { proto } from '../../WAProto/index.js';
import type { AddonJidPair } from './message-secret-crypto.js';
type WAMessageKey = proto.IMessageKey & { remoteJidAlt?: string; participantAlt?: string };
export type MessageAddonKind = 'pollVote' | 'encReaction' | 'encComment' | 'eventResponse' | 'eventEdit' | 'messageEdit' | 'pollEdit' | 'pollAddOption' | 'botMessage';
export type MessageAddonFailureReason =
    /** the message carries no addon this module understands */
    | 'not-addon'
    /** missing target key, IV not 12 bytes, payload shorter than the GCM tag, or a bad msmsg envelope */
    | 'invalid-envelope'
    /** `getParent` did not find the parent under its key or its LID/PN alternate */
    | 'parent-missing'
    | 'secret-missing'
    | 'secret-bad-length'
    /** no JID candidate pair authenticated */
    | 'decrypt-failed'
    /** decrypted, but the plaintext is not the expected protobuf */
    | 'decode-failed'
    /** decoded, but the payload breaks a WA rule (missing reaction timestamp, bad option hash, edit key mismatch) */
    | 'invalid-payload'
    /** an edit whose author is not the parent's author */
    | 'sender-mismatch'
    /** a message edit authored more than 20 minutes after its parent */
    | 'outside-edit-window';
export declare const SECRET_ENC_TYPE: { readonly EVENT_EDIT: 1; readonly MESSAGE_EDIT: 2; readonly MESSAGE_SCHEDULE: 3; readonly POLL_EDIT: 4; readonly POLL_ADD_OPTION: 5 };
/** Default `message_edit_window_duration_seconds` WA AB prop (20 min) */
export declare const MESSAGE_EDIT_WINDOW_SECONDS: number;
export type MessageAddonEnvelope = {
    kind: Exclude<MessageAddonKind, 'botMessage'>;
    targetKey?: proto.IMessageKey | null;
    encPayload?: Uint8Array | null;
    encIv?: Uint8Array | null;
};
/** Find the addon in a message, if it has one */
export function getMessageAddonEnvelope(message: proto.IMessage | null | undefined): MessageAddonEnvelope | undefined;
export function getMessageAddonKind(message: proto.IMessage | null | undefined): MessageAddonEnvelope['kind'] | undefined;
/** A messageSecret as stores hand it back: bytes, base64 text, or a JSON-serialised Buffer */
export type StoredMessageSecret = Uint8Array | string | { type: 'Buffer'; data: number[] } | null | undefined;
export function toMessageSecretBytes(secret: StoredMessageSecret): Uint8Array | undefined;
/** `messageContextInfo.messageSecret` of a stored message, looking through futureproof wrappers */
export function getMessageSecret(message: proto.IMessage | null | undefined): Uint8Array | undefined;
export interface MessageAddonParent {
    messageSecret?: StoredMessageSecret;
    /** the parent's send time in seconds; enables the message-edit window check */
    timestampS?: number;
}
export interface MessageAddonDeps {
    /** our account, as in `creds.me` */
    me: { id: string; lid?: string | null };
    /** called with the parent key as received and, on a miss, with its LID/PN alternate */
    getParent: (key: WAMessageKey) => Promise<MessageAddonParent | undefined>;
    lidMapping?: { getLIDForPN(pn: string): Promise<string | null | undefined>; getPNForLID(lid: string): Promise<string | null | undefined> };
    logger?: any;
}
/** Adapt the socket's `getMessage` config hook to `MessageAddonDeps.getParent` */
export function makeAddonParentLookup(getMessage: (key: WAMessageKey) => Promise<proto.IMessage | undefined>): (key: WAMessageKey) => Promise<MessageAddonParent | undefined>;
/** Parsed `<message>` children for a `<enc type="msmsg">` bot reply */
export interface BotMessageInput {
    ciphertext: Uint8Array;
    author: string;
    targetId: string;
    targetSenderJid?: string;
    targetChatJid?: string;
    editTargetId?: string;
    editType?: string;
}
export interface DecryptMessageAddonInput {
    /** the addon's own key, from our perspective (as Baileys emits it after `cleanMessage`) */
    key: WAMessageKey;
    message?: proto.IMessage | null;
    messageTimestamp?: number | { toNumber(): number } | null;
    /** set instead of `message` for a Meta AI `<enc type="msmsg">` reply */
    bot?: BotMessageInput;
}
export type DecryptedMessageAddon =
    | { kind: 'pollVote'; message: proto.Message.IPollVoteMessage }
    | { kind: 'encReaction'; message: proto.Message.IReactionMessage }
    | { kind: 'eventResponse'; message: proto.Message.IEventResponseMessage }
    | { kind: 'encComment' | 'eventEdit' | 'messageEdit' | 'pollEdit' | 'pollAddOption' | 'botMessage'; message: proto.IMessage };
export type MessageAddonResult =
    | (DecryptedMessageAddon & { ok: true; targetKey: WAMessageKey; usedJids: { original: string; addon: string }; plaintext: Uint8Array })
    | { ok: false; kind?: MessageAddonKind; targetKey?: WAMessageKey; reason: MessageAddonFailureReason; error?: unknown };
/** One user in every form we know: LID, PN and the form it was given in */
export type AddonJidForms = { stored: string; lid?: string; pn?: string };
/** JID pairs to try, in WA Web's order: LID/LID, PN/PN, as stored, then mixed */
export function buildAddonJidCandidates(original: AddonJidForms, addon: AddonJidForms): AddonJidPair[];
/**
 * Decrypt any message-secret addon: poll votes, encrypted reactions and comments, event responses,
 * secret-encrypted event/message/poll edits, poll add-option, and Meta AI `msmsg` replies.
 * Never throws; failures come back with a reason.
 */
export function decryptMessageAddon(input: DecryptMessageAddonInput, deps: MessageAddonDeps): Promise<MessageAddonResult>;
export {};

import { HttpError } from '../Addon/index.js';
import { executeWMexQuery as genericExecuteWMexQuery } from './mex.js';
import { QueryIds, XWAPaths } from '../Types/index.js';
import { USyncQuery, USyncUser } from '../WAUSync/index.js';
import { getBinaryNodeChild } from '../WABinary/index.js';
/**
 * Username validation rules, in WhatsApp Web's own evaluation order.
 * Ported from zapo-js 1.12.2 (protocol/username) so a bad handle fails
 * locally with a precise reason instead of wasting a round-trip.
 */
export const USERNAME_LIMITS = Object.freeze({
    MIN_LENGTH: 3,
    MAX_LENGTH: 35,
    KEY_LENGTH: 4
});
export const USERNAME_VALIDATION_ERRORS = Object.freeze({
    INVALID_CHARACTER: 'INVALID_CHARACTER',
    INVALID_LENGTH: 'INVALID_LENGTH',
    INVALID_NO_LETTERS: 'INVALID_NO_LETTERS',
    INVALID_PERIODS: 'INVALID_PERIODS',
    INVALID_DOMAIN_SUFFIX: 'INVALID_DOMAIN_SUFFIX',
    INVALID_WWW_PREFIX: 'INVALID_WWW_PREFIX',
    INVALID_WORD: 'INVALID_WORD'
});
const DOMAIN_SUFFIXES = ['.com', '.org', '.net', '.int', '.edu', '.gov', '.mil', '.arpa', '.html', '.htm', '.txt', '.xml'];
const RESERVED_WORDS = ['whatsapp', 'instagram', 'facebook', 'oculus'];
const isLetterCode = (code) => (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
const isAllowedCode = (code) => isLetterCode(code) || (code >= 48 && code <= 57) || code === 95 || code === 46;
/** Returns the first rule a username fails, in WhatsApp Web's own order. */
export const validateUsernameLocally = (username) => {
    for (let i = 0; i < username.length; i++) {
        if (!isAllowedCode(username.charCodeAt(i))) {
            return { isValid: false, errorType: USERNAME_VALIDATION_ERRORS.INVALID_CHARACTER };
        }
    }
    if (username.length < USERNAME_LIMITS.MIN_LENGTH || username.length > USERNAME_LIMITS.MAX_LENGTH) {
        return { isValid: false, errorType: USERNAME_VALIDATION_ERRORS.INVALID_LENGTH };
    }
    let hasLetter = false;
    for (let i = 0; i < username.length; i++) {
        if (isLetterCode(username.charCodeAt(i))) {
            hasLetter = true;
            break;
        }
    }
    if (!hasLetter) {
        return { isValid: false, errorType: USERNAME_VALIDATION_ERRORS.INVALID_NO_LETTERS };
    }
    if (username.startsWith('.') || username.endsWith('.') || username.includes('..')) {
        return { isValid: false, errorType: USERNAME_VALIDATION_ERRORS.INVALID_PERIODS };
    }
    const lowered = username.toLowerCase();
    if (lowered.startsWith('www.')) {
        return { isValid: false, errorType: USERNAME_VALIDATION_ERRORS.INVALID_WWW_PREFIX };
    }
    for (const suffix of DOMAIN_SUFFIXES) {
        if (lowered.endsWith(suffix)) {
            return { isValid: false, errorType: USERNAME_VALIDATION_ERRORS.INVALID_DOMAIN_SUFFIX };
        }
    }
    for (const word of RESERVED_WORDS) {
        if (lowered.includes(word)) {
            return { isValid: false, errorType: USERNAME_VALIDATION_ERRORS.INVALID_WORD };
        }
    }
    return { isValid: true };
};
export const isValidUsername = (username) => validateUsernameLocally(username).isValid;
/** True for the 4-digit numeric username key (recovery PIN). */
export const isUsernameKey = (key) => {
    if (key.length !== USERNAME_LIMITS.KEY_LENGTH)
        return false;
    for (let i = 0; i < key.length; i++) {
        const digit = key.charCodeAt(i) - 48;
        if (digit < 0 || digit > 9)
            return false;
    }
    return true;
};
/** Strips the display-only `@` prefix (the server is not supposed to send it, but tolerate it). */
export const normalizeUsername = (username) => username.charCodeAt(0) === 64 ? username.slice(1) : username;
export const displayUsername = (username) => `@${username}`;
/** Splits `@user`, `user` or `@user:1234` into parts without validating either. */
export const splitUsernameHandle = (input) => {
    const withoutPrefix = normalizeUsername(input.trim());
    const colonIndex = withoutPrefix.lastIndexOf(':');
    if (colonIndex === -1) {
        return { username: withoutPrefix, usernameKey: null };
    }
    return {
        username: withoutPrefix.slice(0, colonIndex),
        usernameKey: withoutPrefix.slice(colonIndex + 1) || null
    };
};
/** Parses `@user`, `user` or `@user:1234`. `null` when either part is invalid. */
export const parseUsernameHandle = (input) => {
    const parsed = splitUsernameHandle(input);
    if (!validateUsernameLocally(parsed.username).isValid)
        return null;
    if (parsed.usernameKey !== null && !isUsernameKey(parsed.usernameKey))
        return null;
    return parsed;
};
const assertValidUsername = (username) => {
    const validation = validateUsernameLocally(username);
    if (!validation.isValid) {
        throw new HttpError(`Invalid username: ${validation.errorType}`, { statusCode: 400 });
    }
};
const assertValidUsernameKey = (key) => {
    if (key !== undefined && !isUsernameKey(key)) {
        throw new HttpError(`Invalid username key: expected ${USERNAME_LIMITS.KEY_LENGTH} digits`, { statusCode: 400 });
    }
};
/**
 * Socket layer for username handles: local validation, usync lookups
 * (per-JID fetch + @handle resolution to LID) and the MEX record
 * operations (get/set/availability/recovery PIN).
 */
export const makeUsernameSocket = (config) => {
    const sock = config;
    const { query, generateMessageTag, executeUSyncQuery } = sock;
    const executeWMexQuery = (variables, queryId, dataPath) => genericExecuteWMexQuery(variables, queryId, dataPath, query, generateMessageTag);
    /** Batched fetch of usernames for the given JIDs (usync, one round-trip). */
    const getUsernames = async (jids) => {
        if (jids.length === 0)
            return [];
        const usyncQuery = new USyncQuery().withContactProtocol().withUsernameProtocol();
        for (const jid of jids) {
            usyncQuery.withUser(new USyncUser().withId(jid));
        }
        const result = await executeUSyncQuery(usyncQuery);
        return (result?.list ?? []).map((entry) => ({
            jid: entry.id,
            username: typeof entry.username === 'string' ? normalizeUsername(entry.username) : null
        }));
    };
    /**
     * Resolves a username handle to the account's LID so a message can be
     * addressed to `@handle`. Returns `{ status: 'key-required' }` when the
     * server withheld the JID — repeat the call with `usernameKey`.
     */
    const resolveUsername = async (handle, usernameKey) => {
        const parsed = splitUsernameHandle(handle);
        assertValidUsername(parsed.username);
        const key = usernameKey ?? parsed.usernameKey ?? undefined;
        assertValidUsernameKey(key);
        const usyncQuery = new USyncQuery().withContactProtocol();
        // Contact protocol emits the username lookup attrs; user carries no jid.
        const user = new USyncUser().withUsername(parsed.username);
        if (key) {
            user.withUsernameKey(key);
        }
        usyncQuery.withUser(user);
        const result = await executeUSyncQuery(usyncQuery);
        const entry = result?.list?.[0];
        if (!entry) {
            return { status: 'not-found', jid: null, username: parsed.username };
        }
        if (entry.contact === false || entry.contact === undefined) {
            return { status: 'not-found', jid: null, username: parsed.username };
        }
        return { status: 'ok', jid: entry.id, username: parsed.username };
    };
    /** Fetches the current account's username record (value, state, recovery pin). */
    const getOwnUsername = async () => {
        try {
            const data = await executeWMexQuery({}, QueryIds.GET_USERNAME, XWAPaths.xwa2_username_get);
            const info = data?.username_info ?? {};
            return {
                username: typeof info.username === 'string' ? normalizeUsername(info.username) : null,
                state: info.state ?? null,
                pin: info.pin ?? null
            };
        }
        catch (error) {
            // Not every account has a username record yet — that is not an error.
            if (error instanceof HttpError && error.statusCode === 404) {
                return { username: null, state: null, pin: null };
            }
            throw error;
        }
    };
    /** Reserves/sets a username on the current account. `true` only on server SUCCESS. */
    const setUsername = async (username, opts = {}) => {
        const normalized = normalizeUsername(username.trim());
        assertValidUsername(normalized);
        const data = await executeWMexQuery({
            input: normalized,
            reserved: opts.reserved ?? false,
            session_id: opts.sessionId ?? '',
            source: opts.source ?? 'USER_INPUT'
        }, QueryIds.SET_USERNAME, XWAPaths.xwa2_username_set);
        return data?.result === 'SUCCESS';
    };
    /** Deletes the current account's username. `true` on success. */
    const deleteUsername = async () => {
        const data = await executeWMexQuery({}, QueryIds.SET_USERNAME, XWAPaths.xwa2_username_set);
        return data?.result === 'SUCCESS';
    };
    /** Checks whether a username is available; returns server suggestions when taken. */
    const checkUsernameAvailability = async (username) => {
        const data = await executeWMexQuery({ input: username }, QueryIds.USERNAME_AVAILABILITY, XWAPaths.xwa2_username_check);
        return {
            available: data?.available ?? false,
            suggestions: data?.suggestions ?? []
        };
    };
    /** Sets the username recovery PIN (exactly 4 digits). `true` on success. */
    const setUsernameKey = async (pin) => {
        assertValidUsernameKey(pin);
        const data = await executeWMexQuery({ pin }, QueryIds.SET_USERNAME_KEY, XWAPaths.xwa2_username_pin_set);
        return data?.result === 'SUCCESS';
    };
    return {
        ...sock,
        getUsernames,
        resolveUsername,
        getOwnUsername,
        setUsername,
        deleteUsername,
        checkUsernameAvailability,
        setUsernameKey
    };
};

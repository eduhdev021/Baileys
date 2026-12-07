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
var username_exports = {};
__export(username_exports, {
  USERNAME_LIMITS: () => USERNAME_LIMITS,
  USERNAME_VALIDATION_ERRORS: () => USERNAME_VALIDATION_ERRORS,
  validateUsernameLocally: () => validateUsernameLocally,
  isValidUsername: () => isValidUsername,
  isUsernameKey: () => isUsernameKey,
  normalizeUsername: () => normalizeUsername,
  displayUsername: () => displayUsername,
  splitUsernameHandle: () => splitUsernameHandle,
  parseUsernameHandle: () => parseUsernameHandle,
  makeUsernameSocket: () => makeUsernameSocket
});
module.exports = __toCommonJS(username_exports);
var import_Addon = require("../Addon/index.js");
var import_mex = require("./mex.js");
var import_Types = require("../Types/index.js");
var import_WAUSync = require("../WAUSync/index.js");
const USERNAME_LIMITS = Object.freeze({
  MIN_LENGTH: 3,
  MAX_LENGTH: 35,
  KEY_LENGTH: 4
});
const USERNAME_VALIDATION_ERRORS = Object.freeze({
  INVALID_CHARACTER: "INVALID_CHARACTER",
  INVALID_LENGTH: "INVALID_LENGTH",
  INVALID_NO_LETTERS: "INVALID_NO_LETTERS",
  INVALID_PERIODS: "INVALID_PERIODS",
  INVALID_DOMAIN_SUFFIX: "INVALID_DOMAIN_SUFFIX",
  INVALID_WWW_PREFIX: "INVALID_WWW_PREFIX",
  INVALID_WORD: "INVALID_WORD"
});
const DOMAIN_SUFFIXES = [".com", ".org", ".net", ".int", ".edu", ".gov", ".mil", ".arpa", ".html", ".htm", ".txt", ".xml"];
const RESERVED_WORDS = ["whatsapp", "instagram", "facebook", "oculus"];
const isLetterCode = (code) => (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
const isAllowedCode = (code) => isLetterCode(code) || (code >= 48 && code <= 57) || code === 95 || code === 46;
function validateUsernameLocally(username) {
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
  if (username.startsWith(".") || username.endsWith(".") || username.includes("..")) {
    return { isValid: false, errorType: USERNAME_VALIDATION_ERRORS.INVALID_PERIODS };
  }
  const lowered = username.toLowerCase();
  if (lowered.startsWith("www.")) {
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
}
function isValidUsername(username) {
  return validateUsernameLocally(username).isValid;
}
function isUsernameKey(key) {
  if (key.length !== USERNAME_LIMITS.KEY_LENGTH)
    return false;
  for (let i = 0; i < key.length; i++) {
    const digit = key.charCodeAt(i) - 48;
    if (digit < 0 || digit > 9)
      return false;
  }
  return true;
}
function normalizeUsername(username) {
  return username.charCodeAt(0) === 64 ? username.slice(1) : username;
}
function displayUsername(username) {
  return `@${username}`;
}
function splitUsernameHandle(input) {
  const withoutPrefix = normalizeUsername(input.trim());
  const colonIndex = withoutPrefix.lastIndexOf(":");
  if (colonIndex === -1) {
    return { username: withoutPrefix, usernameKey: null };
  }
  return {
    username: withoutPrefix.slice(0, colonIndex),
    usernameKey: withoutPrefix.slice(colonIndex + 1) || null
  };
}
function parseUsernameHandle(input) {
  const parsed = splitUsernameHandle(input);
  if (!validateUsernameLocally(parsed.username).isValid)
    return null;
  if (parsed.usernameKey !== null && !isUsernameKey(parsed.usernameKey))
    return null;
  return parsed;
}
function assertValidUsername(username) {
  const validation = validateUsernameLocally(username);
  if (!validation.isValid) {
    throw new import_Addon.HttpError(`Invalid username: ${validation.errorType}`, { statusCode: 400 });
  }
}
function assertValidUsernameKey(key) {
  if (key !== void 0 && !isUsernameKey(key)) {
    throw new import_Addon.HttpError(`Invalid username key: expected ${USERNAME_LIMITS.KEY_LENGTH} digits`, { statusCode: 400 });
  }
}
function makeUsernameSocket(config) {
  const sock = config;
  const { query, generateMessageTag, executeUSyncQuery } = sock;
  const executeWMexQuery = (variables, queryId, dataPath) => (0, import_mex.executeWMexQuery)(variables, queryId, dataPath, query, generateMessageTag);
  const getUsernames = async (jids) => {
    if (jids.length === 0)
      return [];
    const usyncQuery = new import_WAUSync.USyncQuery().withContactProtocol().withUsernameProtocol();
    for (const jid of jids) {
      usyncQuery.withUser(new import_WAUSync.USyncUser().withId(jid));
    }
    const result = await executeUSyncQuery(usyncQuery);
    return (result?.list ?? []).map((entry) => ({
      jid: entry.id,
      username: typeof entry.username === "string" ? normalizeUsername(entry.username) : null
    }));
  };
  const resolveUsername = async (handle, usernameKey) => {
    const parsed = splitUsernameHandle(handle);
    assertValidUsername(parsed.username);
    const key = usernameKey ?? parsed.usernameKey ?? void 0;
    assertValidUsernameKey(key);
    const usyncQuery = new import_WAUSync.USyncQuery().withContactProtocol();
    const user = new import_WAUSync.USyncUser().withUsername(parsed.username);
    if (key) {
      user.withUsernameKey(key);
    }
    usyncQuery.withUser(user);
    const result = await executeUSyncQuery(usyncQuery);
    const entry = result?.list?.[0];
    if (!entry) {
      return { status: "not-found", jid: null, username: parsed.username };
    }
    if (entry.contact === false || entry.contact === void 0) {
      return { status: "not-found", jid: null, username: parsed.username };
    }
    return { status: "ok", jid: entry.id, username: parsed.username };
  };
  const getOwnUsername = async () => {
    try {
      const data = await executeWMexQuery({}, import_Types.QueryIds.GET_USERNAME, import_Types.XWAPaths.xwa2_username_get);
      const info = data?.username_info ?? {};
      return {
        username: typeof info.username === "string" ? normalizeUsername(info.username) : null,
        state: info.state ?? null,
        pin: info.pin ?? null
      };
    } catch (error) {
      if (error instanceof import_Addon.HttpError && error.statusCode === 404) {
        return { username: null, state: null, pin: null };
      }
      throw error;
    }
  };
  const setUsername = async (username, opts = {}) => {
    const normalized = normalizeUsername(username.trim());
    assertValidUsername(normalized);
    const data = await executeWMexQuery({
      input: normalized,
      reserved: opts.reserved ?? false,
      session_id: opts.sessionId ?? "",
      source: opts.source ?? "USER_INPUT"
    }, import_Types.QueryIds.SET_USERNAME, import_Types.XWAPaths.xwa2_username_set);
    return data?.result === "SUCCESS";
  };
  const deleteUsername = async () => {
    const data = await executeWMexQuery({}, import_Types.QueryIds.SET_USERNAME, import_Types.XWAPaths.xwa2_username_set);
    return data?.result === "SUCCESS";
  };
  const checkUsernameAvailability = async (username) => {
    const data = await executeWMexQuery({ input: username }, import_Types.QueryIds.USERNAME_AVAILABILITY, import_Types.XWAPaths.xwa2_username_check);
    return {
      available: data?.available ?? false,
      suggestions: data?.suggestions ?? []
    };
  };
  const setUsernameKey = async (pin) => {
    assertValidUsernameKey(pin);
    const data = await executeWMexQuery({ pin }, import_Types.QueryIds.SET_USERNAME_KEY, import_Types.XWAPaths.xwa2_username_pin_set);
    return data?.result === "SUCCESS";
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
}

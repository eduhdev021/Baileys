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
var use_multi_file_auth_state_exports = {};
__export(use_multi_file_auth_state_exports, {
  AuthFileCorruptError: () => AuthFileCorruptError,
  SIGNAL_DATA_TYPES: () => SIGNAL_DATA_TYPES,
  useMultiFileAuthState: () => useMultiFileAuthState
});
module.exports = __toCommonJS(use_multi_file_auth_state_exports);
var import_promises = require("node:fs/promises");
var import_node_path = require("node:path");
var import_WAProto = require("../../WAProto/index.js");
var import_Addon = require("../Addon/index.js");
var import_auth_utils = require("./auth-utils.js");
var import_deprecation = require("./deprecation.js");
var import_generics = require("./generics.js");
class AuthFileCorruptError extends Error {
  constructor(path, cause) {
    super(`Auth file is corrupt or unreadable: ${path}`, { cause });
    this.name = "AuthFileCorruptError";
    this.code = "AUTH_FILE_CORRUPT";
    this.path = path;
    this.cause = cause;
  }
}
const SIGNAL_DATA_TYPES = Object.freeze([
  "pre-key",
  "session",
  "sender-key",
  "sender-key-memory",
  "app-state-sync-key",
  "app-state-sync-version",
  "lid-mapping",
  "device-list",
  "tctoken",
  "identity-key"
]);
const WRITE_BATCH = 32;
const locks = /* @__PURE__ */ new Map();
const noop = () => {
};
const warnedUnpersistable = /* @__PURE__ */ new Set();
const warnUnpersistable = (logger, category, id, value, path, reason) => {
  const dedupeKey = `${category}|${id}|${reason}`;
  if (warnedUnpersistable.size > 500)
    warnedUnpersistable.clear();
  if (warnedUnpersistable.has(dedupeKey))
    return;
  warnedUnpersistable.add(dedupeKey);
  let origin = "";
  try {
    origin = new Error().stack?.split("\n").slice(4, 8).map((l) => l.trim()).join(" <- ") || "";
  } catch {
  }
  const info = {
    category,
    id: String(id),
    valueType: typeof value,
    isProtoInstance: !!value?.toJSON && !!value?.$type,
    file: path,
    reason,
    origin
  };
  try {
    if (logger?.warn) {
      logger.warn(info, "skipping unpersistable auth-state value");
    } else {
      console.warn("[baileys:auth-state] skipping unpersistable value:", info);
    }
  } catch {
  }
};
const withLock = async (path, fn) => {
  let entry = locks.get(path);
  if (!entry)
    locks.set(path, entry = { mutex: (0, import_Addon.createMutex)(), refs: 0 });
  entry.refs++;
  try {
    return await entry.mutex.runExclusive(fn);
  } finally {
    if (!--entry.refs)
      locks.delete(path);
  }
};
const writeAtomic = async (path, json, durable) => {
  if (typeof json !== "string")
    return;
  const tmp = path + ".tmp";
  const fh = await (0, import_promises.open)(tmp, "w");
  try {
    await fh.writeFile(json);
    if (durable)
      await fh.datasync();
  } finally {
    await fh.close();
  }
  await (0, import_promises.rename)(path, path + ".bak").catch((err) => {
    if (err.code !== "ENOENT")
      throw err;
  });
  await (0, import_promises.rename)(tmp, path);
};
const unlinkIgnoreMissing = (path) => (0, import_promises.unlink)(path).catch((err) => {
  if (err.code !== "ENOENT")
    throw err;
});
const tryReadAndParse = async (path) => {
  let raw;
  try {
    raw = await (0, import_promises.readFile)(path, "utf-8");
  } catch (err) {
    if (err.code === "ENOENT")
      return { kind: "missing" };
    throw err;
  }
  try {
    if (!raw.trim())
      throw new SyntaxError("empty file");
    return { kind: "ok", value: JSON.parse(raw, import_generics.BufferJSON.reviver) };
  } catch (cause) {
    return { kind: "corrupt", cause };
  }
};
const readJson = (path, onCorrupt = "throw", logger) => withLock(path, async () => {
  const bak = path + ".bak";
  const primary = await tryReadAndParse(path);
  if (primary.kind === "ok")
    return primary.value;
  const backup = await tryReadAndParse(bak);
  if (backup.kind === "ok") {
    logger?.warn?.({ path, reason: primary.kind }, "auth file unreadable, recovered from .bak");
    return backup.value;
  }
  if (primary.kind === "missing" && backup.kind === "missing")
    return null;
  const badPath = primary.kind === "corrupt" ? path : bak;
  const cause = primary.kind === "corrupt" ? primary.cause : backup.cause;
  if (onCorrupt === "quarantine") {
    logger?.warn?.({ path: badPath }, "auth file corrupt, quarantined as .corrupt");
    await (0, import_promises.rename)(badPath, badPath + ".corrupt").catch(noop);
    return null;
  }
  throw new AuthFileCorruptError(badPath, cause);
});
const fixFileName = (file) => file.replace(/\//g, "__").replace(/\\/g, "__").replace(/:/g, "-");
const decodeIdForType = (type, encodedId) => {
  if (type === "sender-key")
    return encodedId.replace(/--/g, "::");
  if (type === "app-state-sync-key")
    return encodedId.replace(/__/g, "/");
  return encodedId;
};
const useMultiFileAuthState = async (folder, logger, opts = {}) => {
  (0, import_deprecation.emitBaileysWarning)("BAILEYS_MULTI_FILE_AUTH_STATE", "useMultiFileAuthState is deprecated for production use. Prefer useSqliteAuthState; move an existing folder with migrateAuthState({ from, to }).");
  const corruptKeys = opts.corruptKeys === "quarantine" ? "quarantine" : "throw";
  try {
    await (0, import_promises.mkdir)(folder, { recursive: true });
  } catch (err) {
    if (err.code === "EEXIST" || err.code === "ENOTDIR")
      throw new Error(`Found something that is not a directory at ${folder}, either delete it or specify a different location`);
    throw err;
  }
  const pathOf = (file) => (0, import_node_path.join)(folder, fixFileName(file));
  const credsPath = pathOf("creds.json");
  const creds = await readJson(credsPath, "throw", logger) ?? (0, import_auth_utils.initAuthCreds)();
  async function* iterateType(type) {
    const entries = await (0, import_promises.readdir)(folder);
    const prefix = `${fixFileName(type)}-`;
    const longerPrefixes = SIGNAL_DATA_TYPES.filter((other) => other !== type && other.startsWith(`${type}-`)).map((other) => `${fixFileName(other)}-`);
    for (const filename of entries) {
      if (!filename.startsWith(prefix) || !filename.endsWith(".json"))
        continue;
      if (longerPrefixes.some((p) => filename.startsWith(p)))
        continue;
      const encodedId = filename.slice(prefix.length, -".json".length);
      yield { id: decodeIdForType(type, encodedId), path: (0, import_node_path.join)(folder, filename) };
    }
  }
  const parseValue = (type, value) => type === "app-state-sync-key" && value ? import_WAProto.proto.Message.AppStateSyncKeyData.fromObject(value) : value;
  let lastCreds;
  return {
    state: {
      creds,
      keys: {
        get: async (type, ids) => {
          const data = {};
          await Promise.all(ids.map(async (id) => {
            const value = parseValue(type, await readJson(pathOf(`${type}-${id}.json`), corruptKeys, logger));
            if (value !== null && value !== void 0) {
              data[id] = value;
            }
          }));
          return data;
        },
        set: async (data) => {
          const tasks = [];
          for (const category in data) {
            const items = data[category];
            for (const id in items) {
              const value = items[id];
              const path = pathOf(`${category}-${id}.json`);
              if (value === void 0 || typeof value === "function" || typeof value === "symbol") {
                warnUnpersistable(logger, category, id, value, path, value === void 0 ? "value is undefined" : "value is a function/symbol");
                continue;
              }
              tasks.push(value ? () => withLock(path, () => writeAtomic(path, (0, import_generics.serializeAuthValue)(value, (reason) => warnUnpersistable(logger, category, id, value, path, reason)), false)) : () => withLock(path, () => Promise.all([
                unlinkIgnoreMissing(path),
                unlinkIgnoreMissing(path + ".tmp"),
                unlinkIgnoreMissing(path + ".bak")
              ])));
            }
          }
          for (let i = 0; i < tasks.length; i += WRITE_BATCH) {
            await Promise.all(tasks.slice(i, i + WRITE_BATCH).map((run) => run()));
          }
        },
        /** delete every key file (optionally of one type) — creds.json is kept */
        clear: async (type) => {
          const entries = await (0, import_promises.readdir)(folder).catch(() => []);
          const prefix = type ? `${fixFileName(type)}-` : "";
          const longerPrefixes = type ? SIGNAL_DATA_TYPES.filter((o) => o !== type && o.startsWith(`${type}-`)).map((o) => `${fixFileName(o)}-`) : [];
          await Promise.all(entries.filter((f) => !f.startsWith("creds.json") && (f.endsWith(".json") || f.endsWith(".json.tmp") || f.endsWith(".json.bak")) && f.startsWith(prefix) && !longerPrefixes.some((p) => f.startsWith(p))).map((f) => withLock((0, import_node_path.join)(folder, f.replace(/\.(tmp|bak)$/, "")), () => unlinkIgnoreMissing((0, import_node_path.join)(folder, f)))));
        },
        list: async function* (type) {
          for await (const entry of iterateType(type)) {
            const value = parseValue(type, await readJson(entry.path, corruptKeys, logger));
            if (value !== null && value !== void 0) {
              yield [entry.id, value];
            }
          }
        },
        listIds: async function* (type) {
          for await (const entry of iterateType(type)) {
            yield entry.id;
          }
        }
      }
    },
    saveCreds: () => {
      const json = (0, import_generics.serializeAuthValue)(creds, (reason) => warnUnpersistable(logger, "creds", "creds", creds, credsPath, reason));
      if (json === void 0 || json === lastCreds)
        return Promise.resolve();
      return withLock(credsPath, async () => {
        await writeAtomic(credsPath, json, true);
        lastCreds = json;
      });
    }
  };
};
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  AuthFileCorruptError,
  SIGNAL_DATA_TYPES,
  useMultiFileAuthState
});

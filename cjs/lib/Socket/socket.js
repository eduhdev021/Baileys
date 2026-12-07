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
var socket_exports = {};
__export(socket_exports, {
  makeSocket: () => makeSocket
});
module.exports = __toCommonJS(socket_exports);
var import_node_crypto = require("node:crypto");
var import_node_url = require("node:url");
var import_node_util = require("node:util");
var import_WAProto = require("../../WAProto/index.js");
var import_Addon = require("../Addon/index.js");
var import_Defaults = require("../Defaults/index.js");
var import_Types = require("../Types/index.js");
var import_Types2 = require("../Types/index.js");
var import_Utils = require("../Utils/index.js");
var import_WABinary = require("../WABinary/index.js");
var import_BinaryInfo = require("../WAM/BinaryInfo.js");
var import_WAUSync = require("../WAUSync/index.js");
var import_Client = require("./Client/index.js");
var import_mex = require("./mex.js");
var import_reconnect = require("../Utils/reconnect.js");
const makeSocket = (config) => {
  const { waWebSocketUrl, connectTimeoutMs, logger, keepAliveIntervalMs, browser, auth: authState, printQRInTerminal, defaultQueryTimeoutMs, transactionOpts, qrTimeout, makeSignalRepository } = config;
  const publicWAMBuffer = new import_BinaryInfo.BinaryInfo();
  let serverTimeOffsetMs = 0;
  const uqTagId = (0, import_Utils.generateMdTagPrefix)();
  const generateMessageTag = () => `${uqTagId}${epoch++}`;
  if (browser[1].toLocaleLowerCase().includes("android")) {
    logger.warn("\u26A0\uFE0F Using the Android browser is experimental and may lead to unexpected behavior. Use at your own risk.");
  }
  const syncDisabled = import_Defaults.PROCESSABLE_HISTORY_TYPES.map((syncType) => config.shouldSyncHistoryMessage({ syncType })).filter((x) => x === false).length === import_Defaults.PROCESSABLE_HISTORY_TYPES.length;
  if (syncDisabled) {
    logger.warn("\u26A0\uFE0F DANGER: DISABLING ALL SYNC BY shouldSyncHistoryMsg PREVENTS BAILEYS FROM ACCESSING INITIAL LID MAPPINGS, LEADING TO INSTABILIY AND SESSION ERRORS");
  }
  const url = typeof waWebSocketUrl === "string" ? new import_node_url.URL(waWebSocketUrl) : waWebSocketUrl;
  if (config.mobile || url.protocol === "tcp:") {
    throw new import_Addon.HttpError("Mobile API is not supported anymore", { statusCode: import_Types2.DisconnectReason.loggedOut });
  }
  if (url.protocol === "wss" && authState?.creds?.routingInfo) {
    url.searchParams.append("ED", authState.creds.routingInfo.toString("base64url"));
  }
  const autoConnect = config.autoConnect !== false;
  const reconnectPolicy = config.reconnect === false ? void 0 : typeof config.reconnect === "function" ? config.reconnect : import_reconnect.defaultReconnectPolicy;
  if (autoConnect && config.reconnect !== void 0) {
    logger.warn("the reconnect option only applies to sockets created with autoConnect: false; ignoring it");
  }
  const makeConnectionNoise = () => {
    const keyPair = import_Utils.Curve.generateKeyPair();
    const handler = (0, import_Utils.makeNoiseHandler)({
      keyPair,
      NOISE_HEADER: import_Defaults.NOISE_WA_HEADER,
      logger,
      routingInfo: authState?.creds?.routingInfo,
      certificateRoot: config.noiseCertificateRoot
    });
    return { keyPair, handler };
  };
  let { keyPair: ephemeralKeyPair, handler: noise } = makeConnectionNoise();
  const currentNoise = () => noise;
  const ws = new import_Client.WebSocketClient(url, config);
  const sendPromise = (0, import_node_util.promisify)(ws.send);
  const sendRawMessage = async (data) => {
    if (!ws.isOpen) {
      throw new import_Addon.HttpError("Connection Closed", { statusCode: import_Types2.DisconnectReason.connectionClosed });
    }
    const bytes = noise.encodeFrame(data);
    await (0, import_Utils.promiseTimeout)(connectTimeoutMs, async (resolve, reject) => {
      try {
        await sendPromise.call(ws, bytes);
        resolve();
      } catch (error) {
        reject(error);
      }
    });
  };
  const sendNode = (frame) => {
    if (logger.level === "trace") {
      logger.trace({ xml: (0, import_WABinary.binaryNodeToString)(frame), msg: "xml send" });
    }
    const buff = (0, import_WABinary.encodeBinaryNode)(frame);
    return sendRawMessage(buff);
  };
  const waitForMessage = async (msgId, timeoutMs = defaultQueryTimeoutMs) => {
    let onRecv;
    let onErr;
    try {
      const result = await (0, import_Utils.promiseTimeout)(timeoutMs, (resolve, reject) => {
        onRecv = (data) => {
          resolve(data);
        };
        onErr = (err) => {
          reject(err || new import_Addon.HttpError("Connection Closed", {
            statusCode: import_Types2.DisconnectReason.connectionClosed
          }));
        };
        ws.on(`TAG:${msgId}`, onRecv);
        ws.on("close", onErr);
        ws.on("error", onErr);
        return () => reject(new import_Addon.HttpError("Query Cancelled"));
      });
      return result;
    } catch (error) {
      if (error instanceof import_Addon.HttpError && error.output?.statusCode === import_Types2.DisconnectReason.timedOut) {
        logger?.debug?.({ msgId }, "timed out waiting for message");
        throw new import_Addon.HttpError(`Timed out waiting for response to ${msgId}`, {
          statusCode: import_Types2.DisconnectReason.timedOut,
          data: { msgId, timeoutMs }
        });
      }
      throw error;
    } finally {
      if (onRecv)
        ws.off(`TAG:${msgId}`, onRecv);
      if (onErr) {
        ws.off("close", onErr);
        ws.off("error", onErr);
      }
    }
  };
  const pendingQueryIds = /* @__PURE__ */ new Set();
  const query = async (node, timeoutMs) => {
    if (!node.attrs.id) {
      node.attrs.id = generateMessageTag();
    }
    const msgId = node.attrs.id;
    if (pendingQueryIds.has(msgId)) {
      throw new import_Addon.HttpError(`A query with id ${msgId} is still awaiting its response`, {
        statusCode: 409,
        data: { msgId }
      });
    }
    pendingQueryIds.add(msgId);
    let result;
    try {
      result = await (0, import_Utils.promiseTimeout)(timeoutMs ?? defaultQueryTimeoutMs, async (resolve, reject) => {
        const result2 = waitForMessage(msgId, timeoutMs ?? defaultQueryTimeoutMs).catch(reject);
        sendNode(node).then(async () => resolve(await result2)).catch(reject);
      });
    } catch (error) {
      if (error instanceof import_Addon.HttpError && error.output?.statusCode === import_Types2.DisconnectReason.timedOut && !error.data?.msgId) {
        throw new import_Addon.HttpError(`Timed out waiting for response to ${msgId}`, {
          statusCode: import_Types2.DisconnectReason.timedOut,
          data: { msgId, timeoutMs: timeoutMs ?? defaultQueryTimeoutMs }
        });
      }
      throw error;
    } finally {
      pendingQueryIds.delete(msgId);
    }
    if (result && "tag" in result) {
      (0, import_WABinary.assertNodeErrorFree)(result);
    }
    return result;
  };
  const digestKeyBundle = async () => {
    const res = await query({
      tag: "iq",
      attrs: { to: import_WABinary.S_WHATSAPP_NET, type: "get", xmlns: "encrypt" },
      content: [{ tag: "digest", attrs: {} }]
    });
    const digestNode = (0, import_WABinary.getBinaryNodeChild)(res, "digest");
    if (!digestNode) {
      await uploadPreKeys();
      throw new Error("encrypt/get digest returned no digest node");
    }
  };
  const rotateSignedPreKey = async () => {
    const newId = (creds.signedPreKey.keyId || 0) + 1;
    const skey = await (0, import_Utils.signedKeyPair)(creds.signedIdentityKey, newId);
    await query({
      tag: "iq",
      attrs: { to: import_WABinary.S_WHATSAPP_NET, type: "set", xmlns: "encrypt" },
      content: [
        {
          tag: "rotate",
          attrs: {},
          content: [(0, import_Utils.xmppSignedPreKey)(skey)]
        }
      ]
    });
    ev.emit("creds.update", { signedPreKey: skey });
  };
  const executeUSyncQuery = async (usyncQuery) => {
    if (usyncQuery.protocols.length === 0) {
      throw new import_Addon.HttpError("USyncQuery must have at least one protocol");
    }
    const validUsers = usyncQuery.users;
    const userNodes = validUsers.map((user) => {
      return {
        tag: "user",
        attrs: {
          jid: !user.phone ? user.id : void 0
        },
        content: usyncQuery.protocols.map((a) => a.getUserElement(user)).filter((a) => a !== null)
      };
    });
    const listNode = {
      tag: "list",
      attrs: {},
      content: userNodes
    };
    const queryNode = {
      tag: "query",
      attrs: {},
      content: usyncQuery.protocols.map((a) => a.getQueryElement())
    };
    const iq = {
      tag: "iq",
      attrs: {
        to: import_WABinary.S_WHATSAPP_NET,
        type: "get",
        xmlns: "usync"
      },
      content: [
        {
          tag: "usync",
          attrs: {
            context: usyncQuery.context,
            mode: usyncQuery.mode,
            sid: generateMessageTag(),
            last: "true",
            index: "0"
          },
          content: [queryNode, listNode]
        }
      ]
    };
    const result = await query(iq);
    return usyncQuery.parseUSyncQueryResult(result);
  };
  const onWhatsApp = async (...phoneNumber) => {
    let usyncQuery = new import_WAUSync.USyncQuery();
    let contactEnabled = false;
    for (const jid of phoneNumber) {
      if ((0, import_WABinary.isLidUser)(jid)) {
        logger?.warn("LIDs are not supported with onWhatsApp");
        continue;
      } else {
        if (!contactEnabled) {
          contactEnabled = true;
          usyncQuery = usyncQuery.withContactProtocol();
        }
        const phone = `+${jid.replace("+", "").split("@")[0]?.split(":")[0]}`;
        usyncQuery.withUser(new import_WAUSync.USyncUser().withPhone(phone));
      }
    }
    if (usyncQuery.users.length === 0) {
      return [];
    }
    const results = await executeUSyncQuery(usyncQuery);
    if (results) {
      return results.list.filter((a) => !!a.contact).map(({ contact, id }) => ({ jid: id, exists: contact }));
    }
  };
  const pnFromLIDUSync = async (jids) => {
    const usyncQuery = new import_WAUSync.USyncQuery().withLIDProtocol().withContext("background");
    for (const jid of jids) {
      if ((0, import_WABinary.isLidUser)(jid)) {
        logger?.warn("LID user found in LID fetch call");
        continue;
      } else {
        usyncQuery.withUser(new import_WAUSync.USyncUser().withId(jid));
      }
    }
    if (usyncQuery.users.length === 0) {
      return [];
    }
    const results = await executeUSyncQuery(usyncQuery);
    if (results) {
      return results.list.filter((a) => !!a.lid).map(({ lid, id }) => ({ pn: id, lid }));
    }
    return [];
  };
  const ev = (0, import_Utils.makeEventBuffer)(logger);
  const { creds } = authState;
  const keys = authState.keys?.[import_Utils.TRANSACTION_CAPABLE] ? authState.keys : (0, import_Utils.addTransactionCapability)(authState.keys, logger, transactionOpts);
  const signalRepository = makeSignalRepository({ creds, keys }, logger, pnFromLIDUSync);
  let lastDateRecv;
  let epoch = 1;
  let keepAliveReq;
  let qrTimer;
  let closed = !autoConnect;
  let status = "idle";
  let stopReconnecting = false;
  let reconnectAttempt = 0;
  let reconnectTimer;
  let pendingConnect;
  let closingPromise;
  let destroying = false;
  let didStartBuffer = false;
  let connectionId = 0;
  const endConnection = (id, error, initiatedBy) => {
    if (id !== connectionId) {
      logger.debug({ trace: error?.stack, initiatedBy }, "ignoring the end of a connection that already ended");
      return;
    }
    return onConnectionEnd(error, initiatedBy);
  };
  const connectionEndHandlers = [];
  const socketEndHandlers = [];
  const onUnexpectedError = (err, msg) => {
    logger.error({ err }, `unexpected error in '${msg}'`);
  };
  const awaitNextMessage = async (sendMsg) => {
    if (!ws.isOpen) {
      throw new import_Addon.HttpError("Connection Closed", {
        statusCode: import_Types2.DisconnectReason.connectionClosed
      });
    }
    let onOpen;
    let onClose;
    const result = (0, import_Utils.promiseTimeout)(connectTimeoutMs, (resolve, reject) => {
      onOpen = resolve;
      onClose = mapWebSocketError(reject);
      ws.on("frame", onOpen);
      ws.on("close", onClose);
      ws.on("error", onClose);
    }).finally(() => {
      ws.off("frame", onOpen);
      ws.off("close", onClose);
      ws.off("error", onClose);
    });
    if (sendMsg) {
      sendRawMessage(sendMsg).catch(onClose);
    }
    return result;
  };
  const validateConnection = async () => {
    const id = connectionId;
    const noise2 = currentNoise();
    let helloMsg = {
      clientHello: { ephemeral: ephemeralKeyPair.public }
    };
    helloMsg = import_WAProto.proto.HandshakeMessage.fromObject(helloMsg);
    logger.info({ browser, helloMsg }, "connected to WA");
    const init = import_WAProto.proto.HandshakeMessage.encode(helloMsg).finish();
    const result = await awaitNextMessage(init);
    const handshake = import_WAProto.proto.HandshakeMessage.decode(result);
    logger.trace({ handshake }, "handshake recv from WA");
    const keyEnc = noise2.processHandshake(handshake, creds.noiseKey);
    let node;
    if (!creds.me || !!creds.pairingCode && !creds.registered) {
      node = (0, import_Utils.generateRegistrationNode)(creds, config);
      logger.info({ node }, "not logged in, attempting registration...");
    } else {
      node = (0, import_Utils.generateLoginNode)(creds.me.id, config);
      logger.info({ node }, "logging in...");
    }
    const payloadEnc = noise2.encrypt(import_WAProto.proto.ClientPayload.encode(node).finish());
    await sendRawMessage(import_WAProto.proto.HandshakeMessage.encode({
      clientFinish: {
        static: keyEnc,
        payload: payloadEnc
      }
    }).finish());
    await noise2.finishInit();
    if (id !== connectionId) {
      throw new import_Addon.HttpError("Connection Closed", { statusCode: import_Types2.DisconnectReason.connectionClosed });
    }
    startKeepAliveRequest();
  };
  const getAvailablePreKeysOnServer = async () => {
    const result = await query({
      tag: "iq",
      attrs: {
        id: generateMessageTag(),
        xmlns: "encrypt",
        type: "get",
        to: import_WABinary.S_WHATSAPP_NET
      },
      content: [{ tag: "count", attrs: {} }]
    });
    const countChild = (0, import_WABinary.getBinaryNodeChild)(result, "count");
    return +countChild.attrs.value;
  };
  let uploadPreKeysPromise = null;
  const uploadPreKeys = async (count = import_Defaults.MIN_PREKEY_COUNT) => {
    if (uploadPreKeysPromise) {
      logger.debug("Pre-key upload already in progress, waiting for completion");
      await uploadPreKeysPromise;
      return;
    }
    const uploadLogic = async (retryCount) => {
      logger.info({ count, retryCount }, "uploading pre-keys");
      const node = await keys.transaction(async () => {
        logger.debug({ requestedCount: count }, "generating pre-keys with requested count");
        const { update, node: node2 } = await (0, import_Utils.getNextPreKeysNode)({ creds, keys }, count);
        ev.emit("creds.update", update);
        return node2;
      }, creds?.me?.id || "upload-pre-keys");
      try {
        await query(node);
        logger.info({ count }, "uploaded pre-keys successfully");
      } catch (uploadError) {
        logger.error({ uploadError: uploadError.toString(), count }, "Failed to upload pre-keys to server");
        if (retryCount < 3) {
          const backoffDelay = Math.min(1e3 * Math.pow(2, retryCount), 1e4);
          logger.info(`Retrying pre-key upload in ${backoffDelay}ms`);
          await new Promise((resolve) => setTimeout(resolve, backoffDelay));
          return uploadLogic(retryCount + 1);
        }
        throw uploadError;
      }
    };
    uploadPreKeysPromise = Promise.race([
      uploadLogic(0),
      new Promise((_, reject) => setTimeout(() => reject(new import_Addon.HttpError("Pre-key upload timeout", { statusCode: 408 })), import_Defaults.UPLOAD_TIMEOUT))
    ]);
    try {
      await uploadPreKeysPromise;
    } finally {
      uploadPreKeysPromise = null;
    }
  };
  const verifyCurrentPreKeyExists = async () => {
    const currentPreKeyId = creds.nextPreKeyId - 1;
    if (currentPreKeyId <= 0) {
      return { exists: false, currentPreKeyId: 0 };
    }
    const preKeys = await keys.get("pre-key", [currentPreKeyId.toString()]);
    const exists = !!preKeys[currentPreKeyId.toString()];
    return { exists, currentPreKeyId };
  };
  const uploadPreKeysToServerIfRequired = async () => {
    try {
      let count = 0;
      const preKeyCount = await getAvailablePreKeysOnServer();
      if (preKeyCount === 0)
        count = import_Defaults.INITIAL_PREKEY_COUNT;
      else
        count = import_Defaults.MIN_PREKEY_COUNT;
      const { exists: currentPreKeyExists, currentPreKeyId } = await verifyCurrentPreKeyExists();
      logger.info(`${preKeyCount} pre-keys found on server`);
      logger.info(`Current prekey ID: ${currentPreKeyId}, exists in storage: ${currentPreKeyExists}`);
      const lowServerCount = preKeyCount <= count;
      const missingCurrentPreKey = !currentPreKeyExists && currentPreKeyId > 0;
      const shouldUpload = lowServerCount || missingCurrentPreKey;
      if (shouldUpload) {
        const reasons = [];
        if (lowServerCount)
          reasons.push(`server count low (${preKeyCount})`);
        if (missingCurrentPreKey)
          reasons.push(`current prekey ${currentPreKeyId} missing from storage`);
        logger.info(`Uploading PreKeys due to: ${reasons.join(", ")}`);
        await uploadPreKeys(count);
      } else {
        logger.info(`PreKey validation passed - Server: ${preKeyCount}, Current prekey ${currentPreKeyId} exists`);
      }
    } catch (error) {
      logger.error({ error }, "Failed to check/upload pre-keys during initialization");
    }
  };
  const logListenerError = (err, event) => {
    logger.error({ err, event: String(event) }, "error in handling received frame");
  };
  ws.onListenerError = logListenerError;
  const emitFrameEvent = (event, frame) => {
    try {
      return ws.emit(event, frame);
    } catch (err) {
      logListenerError(err, event);
      return true;
    }
  };
  const handleFrame = (frame) => {
    lastDateRecv = /* @__PURE__ */ new Date();
    let anyTriggered = false;
    anyTriggered = emitFrameEvent("frame", frame);
    if (!(frame instanceof Uint8Array)) {
      const msgId = frame.attrs.id;
      if (logger.level === "trace") {
        logger.trace({ xml: (0, import_WABinary.binaryNodeToString)(frame), msg: "recv xml" });
      }
      anyTriggered = emitFrameEvent(`${import_Defaults.DEF_TAG_PREFIX}${msgId}`, frame) || anyTriggered;
      const l0 = frame.tag;
      const l1 = frame.attrs || {};
      const l2 = Array.isArray(frame.content) ? frame.content[0]?.tag : "";
      for (const key of Object.keys(l1)) {
        anyTriggered = emitFrameEvent(`${import_Defaults.DEF_CALLBACK_PREFIX}${l0},${key}:${l1[key]},${l2}`, frame) || anyTriggered;
        anyTriggered = emitFrameEvent(`${import_Defaults.DEF_CALLBACK_PREFIX}${l0},${key}:${l1[key]}`, frame) || anyTriggered;
        anyTriggered = emitFrameEvent(`${import_Defaults.DEF_CALLBACK_PREFIX}${l0},${key}`, frame) || anyTriggered;
      }
      anyTriggered = emitFrameEvent(`${import_Defaults.DEF_CALLBACK_PREFIX}${l0},,${l2}`, frame) || anyTriggered;
      anyTriggered = emitFrameEvent(`${import_Defaults.DEF_CALLBACK_PREFIX}${l0}`, frame) || anyTriggered;
      if (!anyTriggered && logger.level === "debug") {
        logger.debug({ unhandled: true, msgId, fromMe: false, frame }, "communication recv");
      }
    }
  };
  const onMessageReceived = async (data) => {
    const id = connectionId;
    try {
      await noise.decodeFrame(data, (frame) => {
        try {
          handleFrame(frame);
        } catch (err) {
          logger.error({ err, tag: frame instanceof Uint8Array ? void 0 : frame.tag }, "error in handling received frame");
        }
      });
    } catch (err) {
      logger.error({ err }, "error in decoding frame");
      void endConnection(id, err instanceof Error ? err : new Error(String(err)), "transport");
    }
  };
  const runHandlers = async (handlers, error) => {
    for (const handler of handlers) {
      try {
        await handler(error);
      } catch (err) {
        logger.error({ err }, "error in socket end handler");
      }
    }
  };
  const settleConnect = (error) => {
    const pending = pendingConnect;
    pendingConnect = void 0;
    if (!pending)
      return;
    if (error)
      pending.reject(error);
    else
      pending.resolve();
  };
  const startConnection = () => {
    if (!closed && status !== "idle") {
      return;
    }
    if (status !== "idle") {
      ({ keyPair: ephemeralKeyPair, handler: noise } = makeConnectionNoise());
    }
    closed = false;
    status = "connecting";
    connectionId += 1;
    lastDateRecv = void 0;
    ws.connect();
    process.nextTick(() => {
      if (closed)
        return;
      if (creds.me?.id) {
        ev.buffer();
        didStartBuffer = true;
      }
      ev.emit("connection.update", { connection: "connecting", receivedPendingNotifications: false, qr: void 0 });
    });
  };
  const closeConnection = async (error, initiatedBy, beforeCloseEvent) => {
    if (closed) {
      logger.trace({ trace: error?.stack }, "connection already closed");
      return false;
    }
    closed = true;
    status = "closing";
    logger.info({ trace: error?.stack, initiatedBy }, error ? "connection errored" : "connection closed");
    let finishClosing;
    closingPromise = new Promise((resolve) => finishClosing = resolve);
    try {
      clearInterval(keepAliveReq);
      clearTimeout(qrTimer);
      try {
        await ws.close();
      } catch {
      }
      await runHandlers(connectionEndHandlers, error);
      if (ev.isBuffering()) {
        ev.flush();
      }
      didStartBuffer = false;
      status = "closed";
      beforeCloseEvent?.();
      ev.emit("connection.update", {
        connection: "close",
        lastDisconnect: {
          error,
          date: /* @__PURE__ */ new Date(),
          initiatedBy
        }
      });
    } finally {
      closingPromise = void 0;
      finishClosing();
    }
    return true;
  };
  const afterConnectionEnded = (error, initiatedBy) => {
    if (!closed || destroying) {
      return;
    }
    const statusCode = error?.output?.statusCode;
    let delay = false;
    if (!stopReconnecting && reconnectPolicy) {
      try {
        delay = reconnectPolicy({
          error,
          statusCode,
          initiatedBy,
          attempt: reconnectAttempt + 1,
          isLoggedIn: !!authState.creds.me?.id
        });
      } catch (err) {
        logger.error({ err }, "reconnect policy threw; not reconnecting");
      }
    }
    if (typeof delay !== "number" || !Number.isFinite(delay) || delay < 0 || status === "destroyed") {
      reconnectAttempt = 0;
      settleConnect(error ?? new import_Addon.HttpError("Connection Closed", { statusCode: import_Types2.DisconnectReason.connectionClosed }));
      return;
    }
    reconnectAttempt += 1;
    status = "reconnecting";
    logger.info({ attempt: reconnectAttempt, delayMs: delay, statusCode }, "reconnecting");
    reconnectTimer = setTimeout(() => {
      reconnectTimer = void 0;
      if (status === "reconnecting" && !stopReconnecting && !destroying) {
        startConnection();
      }
    }, delay);
  };
  const onConnectionEnd = async (error, initiatedBy) => {
    if (autoConnect) {
      return end(error, initiatedBy);
    }
    await closeConnection(error, initiatedBy, () => afterConnectionEnded(error, initiatedBy));
  };
  const cancelReconnect = () => {
    stopReconnecting = true;
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = void 0;
    }
    if (status === "reconnecting") {
      status = "closed";
    }
  };
  const connect = () => {
    if (destroying) {
      const err = new import_Addon.HttpError("The socket was destroyed", { statusCode: import_Types2.DisconnectReason.connectionClosed });
      logger.warn("connect() called on a destroyed socket");
      const rejected = Promise.reject(err);
      rejected.catch(() => {
      });
      return rejected;
    }
    stopReconnecting = false;
    if (status === "open") {
      return Promise.resolve();
    }
    if (!pendingConnect) {
      let resolve;
      let reject;
      const promise2 = new Promise((res, rej) => {
        resolve = res;
        reject = rej;
      });
      promise2.catch(() => {
      });
      pendingConnect = { promise: promise2, resolve, reject };
    }
    const { promise } = pendingConnect;
    if (status === "connecting") {
      return promise;
    }
    const start = () => {
      if (destroying || stopReconnecting) {
        return;
      }
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = void 0;
      }
      reconnectAttempt = 0;
      startConnection();
    };
    if (closingPromise) {
      void closingPromise.then(start);
    } else {
      start();
    }
    return promise;
  };
  const disconnect = async (error) => {
    cancelReconnect();
    if (destroying) {
      return;
    }
    const reason = error ?? new import_Addon.HttpError("Disconnected", { statusCode: import_Types2.DisconnectReason.connectionClosed });
    const pending = pendingConnect;
    pendingConnect = void 0;
    if (!await closeConnection(reason, "local")) {
      if (closingPromise)
        await closingPromise;
    }
    pending?.reject(reason);
  };
  const destroy = async (error) => {
    if (destroying) {
      return;
    }
    destroying = true;
    cancelReconnect();
    const reason = error ?? new import_Addon.HttpError("Socket destroyed", { statusCode: import_Types2.DisconnectReason.connectionClosed });
    if (!await closeConnection(reason, "local") && closingPromise) {
      await closingPromise;
    }
    status = "destroyed";
    settleConnect(reason);
    signalRepository.close?.();
    await runHandlers(socketEndHandlers, reason);
    ws.removeAllListeners();
    ev.removeAllListeners("connection.update");
    ev.destroy();
  };
  const end = async (error, initiatedBy = "local") => {
    if (destroying) {
      logger.trace({ trace: error?.stack }, "connection already closed");
      return;
    }
    destroying = true;
    if (closingPromise) {
      await closingPromise;
    }
    const hadConnection = !closed;
    closed = true;
    cancelReconnect();
    status = "closing";
    logger.info({ trace: error?.stack, initiatedBy }, error ? "connection errored" : "connection closed");
    clearInterval(keepAliveReq);
    clearTimeout(qrTimer);
    ws.removeAllListeners("close");
    ws.removeAllListeners("open");
    ws.removeAllListeners("message");
    signalRepository.close?.();
    if (!ws.isClosed && !ws.isClosing) {
      try {
        await ws.close();
      } catch {
      }
    }
    if (hadConnection) {
      await runHandlers(connectionEndHandlers, error);
    }
    await runHandlers(socketEndHandlers, error);
    if (ev.isBuffering()) {
      ev.flush();
    }
    status = "destroyed";
    settleConnect(error ?? new import_Addon.HttpError("Connection Closed", { statusCode: import_Types2.DisconnectReason.connectionClosed }));
    if (hadConnection) {
      ev.emit("connection.update", {
        connection: "close",
        lastDisconnect: {
          error,
          date: /* @__PURE__ */ new Date(),
          initiatedBy
        }
      });
    }
    ev.removeAllListeners("connection.update");
    ev.destroy();
  };
  const waitForSocketOpen = async () => {
    if (ws.isOpen) {
      return;
    }
    if (ws.isClosed || ws.isClosing) {
      throw new import_Addon.HttpError("Connection Closed", { statusCode: import_Types2.DisconnectReason.connectionClosed });
    }
    let onOpen;
    let onClose;
    await new Promise((resolve, reject) => {
      onOpen = () => resolve(void 0);
      onClose = mapWebSocketError(reject);
      ws.on("open", onOpen);
      ws.on("close", onClose);
      ws.on("error", onClose);
    }).finally(() => {
      ws.off("open", onOpen);
      ws.off("close", onClose);
      ws.off("error", onClose);
    });
  };
  const startKeepAliveRequest = () => (clearInterval(keepAliveReq), keepAliveReq = setInterval(() => {
    if (!lastDateRecv) {
      lastDateRecv = /* @__PURE__ */ new Date();
    }
    const diff = Date.now() - lastDateRecv.getTime();
    if (diff > keepAliveIntervalMs + 5e3) {
      void onConnectionEnd(new import_Addon.HttpError("Connection was lost", { statusCode: import_Types2.DisconnectReason.connectionLost }), "transport");
    } else if (ws.isOpen) {
      query({
        tag: "iq",
        attrs: {
          id: generateMessageTag(),
          to: import_WABinary.S_WHATSAPP_NET,
          type: "get",
          xmlns: "w:p"
        },
        content: [{ tag: "ping", attrs: {} }]
      }).catch((err) => {
        logger.error({ trace: err.stack }, "error in sending keep alive");
      });
    } else {
      logger.warn("keep alive called when WS not open");
    }
  }, keepAliveIntervalMs));
  const sendPassiveIq = (tag) => query({
    tag: "iq",
    attrs: {
      to: import_WABinary.S_WHATSAPP_NET,
      xmlns: "passive",
      type: "set"
    },
    content: [{ tag, attrs: {} }]
  });
  const logout = async (msg) => {
    const jid = authState.creds.me?.id;
    if (jid) {
      await sendNode({
        tag: "iq",
        attrs: {
          to: import_WABinary.S_WHATSAPP_NET,
          type: "set",
          id: generateMessageTag(),
          xmlns: "md"
        },
        content: [
          {
            tag: "remove-companion-device",
            attrs: {
              jid,
              reason: "user_initiated"
            }
          }
        ]
      });
    }
    const reason = new import_Addon.HttpError(msg || "Intentional Logout", { statusCode: import_Types2.DisconnectReason.loggedOut });
    if (autoConnect) {
      void end(reason);
      return;
    }
    cancelReconnect();
    await closeConnection(reason, "local");
    settleConnect(reason);
  };
  const requestPairingCode = async (phoneNumber, customPairingCode) => {
    const pairingCode = customPairingCode ?? (0, import_Utils.bytesToCrockford)((0, import_node_crypto.randomBytes)(5));
    if (customPairingCode && customPairingCode?.length !== 8) {
      throw new Error("Custom pairing code must be exactly 8 chars");
    }
    authState.creds.pairingCode = pairingCode;
    authState.creds.me = {
      id: (0, import_WABinary.jidEncode)(phoneNumber, "s.whatsapp.net"),
      name: "~"
    };
    ev.emit("creds.update", authState.creds);
    await sendNode({
      tag: "iq",
      attrs: {
        to: import_WABinary.S_WHATSAPP_NET,
        type: "set",
        id: generateMessageTag(),
        xmlns: "md"
      },
      content: [
        {
          tag: "link_code_companion_reg",
          attrs: {
            jid: authState.creds.me.id,
            stage: "companion_hello",
            should_show_push_notification: "true"
          },
          content: [
            {
              tag: "link_code_pairing_wrapped_companion_ephemeral_pub",
              attrs: {},
              content: await generatePairingKey()
            },
            {
              tag: "companion_server_auth_key_pub",
              attrs: {},
              content: authState.creds.noiseKey.public
            },
            {
              tag: "companion_platform_id",
              attrs: {},
              content: (0, import_Utils.getCompanionPlatformId)(browser)
            },
            {
              tag: "companion_platform_display",
              attrs: {},
              content: `${browser[1]} (${browser[0]})`
            },
            {
              tag: "link_code_pairing_nonce",
              attrs: {},
              content: Buffer.alloc(1)
            }
          ]
        }
      ]
    });
    return authState.creds.pairingCode;
  };
  async function generatePairingKey() {
    const salt = (0, import_node_crypto.randomBytes)(32);
    const randomIv = (0, import_node_crypto.randomBytes)(16);
    const key = await (0, import_Utils.derivePairingCodeKey)(authState.creds.pairingCode, salt);
    const ciphered = (0, import_Utils.aesEncryptCTR)(authState.creds.pairingEphemeralKeyPair.public, key, randomIv);
    return Buffer.concat([salt, randomIv, ciphered]);
  }
  const sendWAMBuffer = (wamBuffer) => {
    return query({
      tag: "iq",
      attrs: {
        to: import_WABinary.S_WHATSAPP_NET,
        id: generateMessageTag(),
        xmlns: "w:stats"
      },
      content: [
        {
          tag: "add",
          attrs: { t: Math.round(Date.now() / 1e3) + "" },
          content: wamBuffer
        }
      ]
    });
  };
  ws.on("message", onMessageReceived);
  ws.on("open", async () => {
    const id = connectionId;
    try {
      await validateConnection();
    } catch (err) {
      if (id !== connectionId || closed) {
        logger.debug({ err }, "handshake of a connection that already ended failed");
        return;
      }
      logger.error({ err }, "error in validating connection");
      void endConnection(id, err, "transport");
    }
  });
  ws.on("error", mapWebSocketError((err) => void onConnectionEnd(err, "transport")));
  ws.on("close", (code, reason) => {
    const reasonText = reason ? String(reason).trim() : "";
    const detail = typeof code === "number" ? ` (ws close ${code}${reasonText ? `: ${reasonText}` : ""})` : "";
    void onConnectionEnd(new import_Addon.HttpError(`Connection Terminated${detail}`, { statusCode: import_Types2.DisconnectReason.connectionClosed }), "transport");
  });
  ws.on("CB:xmlstreamend", () => void onConnectionEnd(new import_Addon.HttpError("Connection Terminated by Server", { statusCode: import_Types2.DisconnectReason.connectionClosed }), "server"));
  ws.on("CB:iq,type:set,pair-device", async (stanza) => {
    const id = connectionId;
    const iq = {
      tag: "iq",
      attrs: {
        to: import_WABinary.S_WHATSAPP_NET,
        type: "result",
        id: stanza.attrs.id
      }
    };
    await sendNode(iq);
    const pairDeviceNode = (0, import_WABinary.getBinaryNodeChild)(stanza, "pair-device");
    const refNodes = (0, import_WABinary.getBinaryNodeChildren)(pairDeviceNode, "ref");
    const noiseKeyB64 = Buffer.from(creds.noiseKey.public).toString("base64");
    const identityKeyB64 = Buffer.from(creds.signedIdentityKey.public).toString("base64");
    const advB64 = creds.advSecretKey;
    let qrMs = qrTimeout || 6e4;
    const genPairQR = () => {
      if (!ws.isOpen || id !== connectionId) {
        return;
      }
      const refNode = refNodes.shift();
      if (!refNode) {
        void endConnection(id, new import_Addon.HttpError("QR refs attempts ended", { statusCode: import_Types2.DisconnectReason.timedOut }), "local");
        return;
      }
      const ref = refNode.content.toString("utf-8");
      const qr = (0, import_Utils.buildPairingQRData)(ref, noiseKeyB64, identityKeyB64, advB64, browser);
      if (printQRInTerminal) {
        (0, import_Addon.encodeQR)(qr).then((encodedQr) => {
          console.log(encodedQr.ascii);
          ev.emit("connection.update", { ...encodedQr, qr });
        });
      } else
        ev.emit("connection.update", { qr });
      qrTimer = setTimeout(genPairQR, qrMs);
      qrMs = qrTimeout || 2e4;
    };
    genPairQR();
  });
  ws.on("CB:iq,,pair-success", async (stanza) => {
    const id = connectionId;
    logger.debug("pair success recv");
    try {
      updateServerTimeOffset(stanza);
      const { reply, creds: updatedCreds } = (0, import_Utils.configureSuccessfulPairing)(stanza, creds);
      logger.info({ me: updatedCreds.me, platform: updatedCreds.platform }, "pairing configured successfully, expect to restart the connection...");
      ev.emit("creds.update", updatedCreds);
      ev.emit("connection.update", { isNewLogin: true, qr: void 0 });
      await sendNode(reply);
      void sendUnifiedSession();
    } catch (error) {
      logger.info({ trace: error.stack }, "error in pairing");
      void endConnection(id, error, "local");
    }
  });
  ws.on("CB:success", async (node) => {
    const id = connectionId;
    try {
      updateServerTimeOffset(node);
      await uploadPreKeysToServerIfRequired();
      await sendPassiveIq("active");
      try {
        await digestKeyBundle();
      } catch (e) {
        logger.warn({ e }, "failed to run digest after login");
      }
    } catch (err) {
      logger.warn({ err }, "failed to send initial passive iq");
    }
    logger.info("opened connection to WA");
    clearTimeout(qrTimer);
    if (closed || id !== connectionId) {
      return;
    }
    ev.emit("creds.update", { me: { ...authState.creds.me, lid: node.attrs.lid } });
    status = "open";
    reconnectAttempt = 0;
    ev.emit("connection.update", { connection: "open" });
    settleConnect();
    void sendUnifiedSession();
    if (node.attrs.lid && authState.creds.me?.id) {
      const myLID = node.attrs.lid;
      process.nextTick(async () => {
        try {
          const myPN = authState.creds.me.id;
          await signalRepository.lidMapping.storeLIDPNMappings([{ lid: myLID, pn: myPN }]);
          const { user, device } = (0, import_WABinary.jidDecode)(myPN);
          await authState.keys.set({
            "device-list": {
              [user]: [device?.toString() || "0"]
            }
          });
          await signalRepository.migrateSession(myPN, myLID);
          logger.info({ myPN, myLID }, "Own LID session created successfully");
        } catch (error) {
          logger.error({ error, lid: myLID }, "Failed to create own LID session");
        }
      });
    }
  });
  ws.on("CB:stream:error", (node) => {
    const [reasonNode] = (0, import_WABinary.getAllBinaryNodeChildren)(node);
    logger.error({ reasonNode, fullErrorNode: node }, "stream errored out");
    const { reason, statusCode } = (0, import_Utils.getErrorCodeFromStreamError)(node);
    void onConnectionEnd(new import_Addon.HttpError(`Stream Errored (${reason})`, { statusCode, data: reasonNode || node }), "server");
  });
  ws.on("CB:failure", (node) => {
    const reason = +(node.attrs.reason || 500);
    void onConnectionEnd(new import_Addon.HttpError("Connection Failure", { statusCode: reason, data: node.attrs }), "server");
  });
  ws.on("CB:ib,,downgrade_webclient", () => {
    void onConnectionEnd(new import_Addon.HttpError("Multi-device beta not joined", { statusCode: import_Types2.DisconnectReason.multideviceMismatch }), "server");
  });
  ws.on("CB:ib,,offline_preview", async (node) => {
    logger.info("offline preview received", JSON.stringify(node));
    await sendNode({
      tag: "ib",
      attrs: {},
      content: [{ tag: "offline_batch", attrs: { count: "100" } }]
    });
  });
  ws.on("CB:ib,,edge_routing", (node) => {
    const edgeRoutingNode = (0, import_WABinary.getBinaryNodeChild)(node, "edge_routing");
    const routingInfo = (0, import_WABinary.getBinaryNodeChild)(edgeRoutingNode, "routing_info");
    if (routingInfo?.content) {
      authState.creds.routingInfo = Buffer.from(routingInfo?.content);
      ev.emit("creds.update", authState.creds);
    }
  });
  if (autoConnect) {
    startConnection();
  }
  ws.on("CB:ib,,offline", (node) => {
    const child = (0, import_WABinary.getBinaryNodeChild)(node, "offline");
    const offlineNotifs = +(child?.attrs.count || 0);
    logger.info(`handled ${offlineNotifs} offline messages/notifications`);
    if (didStartBuffer) {
      ev.flush();
      logger.trace("flushed events for initial buffer");
    }
    ev.emit("connection.update", { receivedPendingNotifications: true });
  });
  ev.on("creds.update", (update) => {
    const name = update.me?.name;
    if (typeof name === "string" && name.length > 0 && creds.me?.name !== name) {
      logger.debug({ name }, "updated pushName");
      sendNode({
        tag: "presence",
        attrs: { name }
      }).catch((err) => {
        logger.warn({ trace: err.stack }, "error in sending presence update on name change");
      });
    }
    Object.assign(creds, update);
  });
  const updateServerTimeOffset = ({ attrs }) => {
    const tValue = attrs?.t;
    if (!tValue) {
      return;
    }
    const parsed = Number(tValue);
    if (Number.isNaN(parsed) || parsed <= 0) {
      return;
    }
    const localMs = Date.now();
    serverTimeOffsetMs = parsed * 1e3 - localMs;
    logger.debug({ offset: serverTimeOffsetMs }, "calculated server time offset");
  };
  const getUnifiedSessionId = () => {
    const offsetMs = 3 * import_Defaults.TimeMs.Day;
    const now = Date.now() + serverTimeOffsetMs;
    const id = (now + offsetMs) % import_Defaults.TimeMs.Week;
    return id.toString();
  };
  const sendUnifiedSession = async () => {
    if (!ws.isOpen) {
      return;
    }
    const node = {
      tag: "ib",
      attrs: {},
      content: [
        {
          tag: "unified_session",
          attrs: {
            id: getUnifiedSessionId()
          }
        }
      ]
    };
    try {
      await sendNode(node);
    } catch (error) {
      logger.debug({ error }, "failed to send unified_session telemetry");
    }
  };
  const registerSocketEndHandler = (handler) => {
    socketEndHandlers.push(handler);
  };
  const registerConnectionEndHandler = (handler) => {
    connectionEndHandlers.push(handler);
  };
  registerSocketEndHandler(() => {
    keys.disposeTransactionStorage();
  });
  const fetchAccountReachoutTimelock = async () => {
    const queryResult = await (0, import_mex.executeWMexQuery)({}, import_Types.QueryIds.REACHOUT_TIMELOCK, import_Types2.XWAPaths.xwa2_fetch_account_reachout_timelock, query, generateMessageTag);
    const result = {
      isActive: !!queryResult?.is_active,
      timeEnforcementEnds: queryResult?.time_enforcement_ends && queryResult?.time_enforcement_ends !== "0" ? new Date(parseInt(queryResult.time_enforcement_ends, 10) * 1e3) : void 0,
      enforcementType: queryResult?.enforcement_type ?? import_Types.ReachoutTimelockEnforcementType.DEFAULT
    };
    ev.emit("connection.update", { reachoutTimeLock: result });
    return result;
  };
  const fetchNewChatMessageCap = async () => {
    return (0, import_mex.executeWMexQuery)({ input: { type: "INDIVIDUAL_NEW_CHAT_MSG" } }, import_Types.QueryIds.MESSAGE_CAPPING_INFO, import_Types2.XWAPaths.xwa2_message_capping_info, query, generateMessageTag);
  };
  return {
    type: "md",
    ws,
    ev,
    authState: { creds, keys },
    signalRepository,
    get user() {
      return authState.creds.me;
    },
    generateMessageTag,
    query,
    waitForMessage,
    waitForSocketOpen,
    sendRawMessage,
    sendNode,
    logout,
    end,
    connect,
    disconnect,
    destroy,
    /** Where the socket is in its life. `sock.status` reads the same value. */
    getStatus: () => status,
    registerSocketEndHandler,
    registerConnectionEndHandler,
    onUnexpectedError,
    uploadPreKeys,
    uploadPreKeysToServerIfRequired,
    digestKeyBundle,
    rotateSignedPreKey,
    requestPairingCode,
    updateServerTimeOffset,
    sendUnifiedSession,
    wamBuffer: publicWAMBuffer,
    /** Waits for the connection to WA to reach a state */
    waitForConnectionUpdate: (0, import_Utils.bindWaitForConnectionUpdate)(ev),
    sendWAMBuffer,
    executeUSyncQuery,
    onWhatsApp,
    fetchAccountReachoutTimelock,
    fetchNewChatMessageCap
  };
};
function mapWebSocketError(handler) {
  return (error) => {
    handler(new import_Addon.HttpError(`WebSocket Error (${error?.message})`, { statusCode: (0, import_Utils.getCodeFromWSError)(error), data: error }));
  };
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  makeSocket
});

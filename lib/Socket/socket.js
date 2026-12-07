import { randomBytes } from 'node:crypto';
import { URL } from 'node:url';
import { promisify } from 'node:util';
import { proto } from '../../WAProto/index.js';
import { HttpError, encodeQR } from '../Addon/index.js';
import { DEF_CALLBACK_PREFIX, DEF_TAG_PREFIX, INITIAL_PREKEY_COUNT, MIN_PREKEY_COUNT, NOISE_WA_HEADER, PROCESSABLE_HISTORY_TYPES, TimeMs, UPLOAD_TIMEOUT } from '../Defaults/index.js';
import { QueryIds, ReachoutTimelockEnforcementType } from '../Types/index.js';
import { DisconnectReason, XWAPaths } from '../Types/index.js';
import { addTransactionCapability, TRANSACTION_CAPABLE, aesEncryptCTR, bindWaitForConnectionUpdate, buildPairingQRData, bytesToCrockford, configureSuccessfulPairing, Curve, derivePairingCodeKey, generateLoginNode, generateMdTagPrefix, generateRegistrationNode, getCodeFromWSError, getCompanionPlatformId, getErrorCodeFromStreamError, getNextPreKeysNode, makeEventBuffer, makeNoiseHandler, promiseTimeout, signedKeyPair, xmppSignedPreKey } from '../Utils/index.js';
import { assertNodeErrorFree, binaryNodeToString, encodeBinaryNode, getAllBinaryNodeChildren, getBinaryNodeChild, getBinaryNodeChildren, isLidUser, jidDecode, jidEncode, S_WHATSAPP_NET } from '../WABinary/index.js';
import { BinaryInfo } from '../WAM/BinaryInfo.js';
import { USyncQuery, USyncUser } from '../WAUSync/index.js';
import { WebSocketClient } from './Client/index.js';
import { executeWMexQuery } from './mex.js';
import { defaultReconnectPolicy } from '../Utils/reconnect.js';
/**
 * Connects to WA servers and performs:
 * - simple queries (no retry mechanism, wait for connection establishment)
 * - listen to messages and emit events
 * - query phone connection
 */
export const makeSocket = (config) => {
    const { waWebSocketUrl, connectTimeoutMs, logger, keepAliveIntervalMs, browser, auth: authState, printQRInTerminal, defaultQueryTimeoutMs, transactionOpts, qrTimeout, makeSignalRepository } = config;
    const publicWAMBuffer = new BinaryInfo();
    let serverTimeOffsetMs = 0;
    const uqTagId = generateMdTagPrefix();
    const generateMessageTag = () => `${uqTagId}${epoch++}`;
    if (browser[1].toLocaleLowerCase().includes('android')) {
        logger.warn('⚠️ Using the Android browser is experimental and may lead to unexpected behavior. Use at your own risk.');
    }
    const syncDisabled = PROCESSABLE_HISTORY_TYPES.map(syncType => config.shouldSyncHistoryMessage({ syncType })).filter(x => x === false)
        .length === PROCESSABLE_HISTORY_TYPES.length;
    if (syncDisabled) {
        logger.warn('⚠️ DANGER: DISABLING ALL SYNC BY shouldSyncHistoryMsg PREVENTS BAILEYS FROM ACCESSING INITIAL LID MAPPINGS, LEADING TO INSTABILIY AND SESSION ERRORS');
    }
    const url = typeof waWebSocketUrl === 'string' ? new URL(waWebSocketUrl) : waWebSocketUrl;
    if (config.mobile || url.protocol === 'tcp:') {
        throw new HttpError('Mobile API is not supported anymore', { statusCode: DisconnectReason.loggedOut });
    }
    if (url.protocol === 'wss' && authState?.creds?.routingInfo) {
        url.searchParams.append('ED', authState.creds.routingInfo.toString('base64url'));
    }
    /**
     * `true` (default): connect now, and every close destroys the socket (classic behaviour).
     * `false`: wait for `connect()`; a closed socket can connect again and reconnects by itself.
     */
    const autoConnect = config.autoConnect !== false;
    const reconnectPolicy = config.reconnect === false
        ? undefined
        : typeof config.reconnect === 'function'
            ? config.reconnect
            : defaultReconnectPolicy;
    if (autoConnect && config.reconnect !== undefined) {
        logger.warn('the reconnect option only applies to sockets created with autoConnect: false; ignoring it');
    }
    const makeConnectionNoise = () => {
        /** ephemeral key pair used to encrypt/decrypt communication. Unique for each connection */
        const keyPair = Curve.generateKeyPair();
        /** WA noise protocol wrapper */
        const handler = makeNoiseHandler({
            keyPair,
            NOISE_HEADER: NOISE_WA_HEADER,
            logger,
            routingInfo: authState?.creds?.routingInfo,
            certificateRoot: config.noiseCertificateRoot
        });
        return { keyPair, handler };
    };
    let { keyPair: ephemeralKeyPair, handler: noise } = makeConnectionNoise();
    const currentNoise = () => noise;
    /** one client for the whole life of the socket; it opens a new WebSocket for every connection */
    const ws = new WebSocketClient(url, config);
    const sendPromise = promisify(ws.send);
    /** send a raw buffer */
    const sendRawMessage = async (data) => {
        if (!ws.isOpen) {
            throw new HttpError('Connection Closed', { statusCode: DisconnectReason.connectionClosed });
        }
        const bytes = noise.encodeFrame(data);
        await promiseTimeout(connectTimeoutMs, async (resolve, reject) => {
            try {
                await sendPromise.call(ws, bytes);
                resolve();
            }
            catch (error) {
                reject(error);
            }
        });
    };
    /** send a binary node */
    const sendNode = (frame) => {
        if (logger.level === 'trace') {
            logger.trace({ xml: binaryNodeToString(frame), msg: 'xml send' });
        }
        const buff = encodeBinaryNode(frame);
        return sendRawMessage(buff);
    };
    /**
     * Wait for a message with a certain tag to be received
     * @param msgId the message tag to await
     * @param timeoutMs timeout after which the promise will reject
     */
    const waitForMessage = async (msgId, timeoutMs = defaultQueryTimeoutMs) => {
        let onRecv;
        let onErr;
        try {
            const result = await promiseTimeout(timeoutMs, (resolve, reject) => {
                onRecv = data => {
                    resolve(data);
                };
                onErr = err => {
                    reject(err ||
                        new HttpError('Connection Closed', {
                            statusCode: DisconnectReason.connectionClosed
                        }));
                };
                ws.on(`TAG:${msgId}`, onRecv);
                ws.on('close', onErr);
                ws.on('error', onErr);
                return () => reject(new HttpError('Query Cancelled'));
            });
            return result;
        }
        catch (error) {
            // timeouts reject with a Boom-compatible 408 (DisconnectReason.timedOut)
            // instead of resolving to undefined
            if (error instanceof HttpError && error.output?.statusCode === DisconnectReason.timedOut) {
                logger?.debug?.({ msgId }, 'timed out waiting for message');
                throw new HttpError(`Timed out waiting for response to ${msgId}`, {
                    statusCode: DisconnectReason.timedOut,
                    data: { msgId, timeoutMs }
                });
            }
            throw error;
        }
        finally {
            if (onRecv)
                ws.off(`TAG:${msgId}`, onRecv);
            if (onErr) {
                ws.off('close', onErr);
                ws.off('error', onErr);
            }
        }
    };
    /** send a query, and wait for its response. auto-generates message ID if not provided */
    /** ids of queries still waiting for their response */
    const pendingQueryIds = new Set();
    /**
     * send a query, and wait for its response. auto-generates message ID if not provided.
     * - rejects with a 408 (DisconnectReason.timedOut) when no response arrives in time
     * - rejects with a 409 when `node.attrs.id` belongs to a query that is still waiting
     */
    const query = async (node, timeoutMs) => {
        if (!node.attrs.id) {
            node.attrs.id = generateMessageTag();
        }
        const msgId = node.attrs.id;
        if (pendingQueryIds.has(msgId)) {
            throw new HttpError(`A query with id ${msgId} is still awaiting its response`, {
                statusCode: 409,
                data: { msgId }
            });
        }
        pendingQueryIds.add(msgId);
        let result;
        try {
            result = await promiseTimeout(timeoutMs ?? defaultQueryTimeoutMs, async (resolve, reject) => {
                const result = waitForMessage(msgId, timeoutMs ?? defaultQueryTimeoutMs).catch(reject);
                sendNode(node)
                    .then(async () => resolve(await result))
                    .catch(reject);
            });
        }
        catch (error) {
            if (error instanceof HttpError && error.output?.statusCode === DisconnectReason.timedOut && !error.data?.msgId) {
                throw new HttpError(`Timed out waiting for response to ${msgId}`, {
                    statusCode: DisconnectReason.timedOut,
                    data: { msgId, timeoutMs: timeoutMs ?? defaultQueryTimeoutMs }
                });
            }
            throw error;
        }
        finally {
            pendingQueryIds.delete(msgId);
        }
        if (result && 'tag' in result) {
            assertNodeErrorFree(result);
        }
        return result;
    };
    // Validate current key-bundle on server; on failure, trigger pre-key upload and rethrow
    const digestKeyBundle = async () => {
        const res = await query({
            tag: 'iq',
            attrs: { to: S_WHATSAPP_NET, type: 'get', xmlns: 'encrypt' },
            content: [{ tag: 'digest', attrs: {} }]
        });
        const digestNode = getBinaryNodeChild(res, 'digest');
        if (!digestNode) {
            await uploadPreKeys();
            throw new Error('encrypt/get digest returned no digest node');
        }
    };
    // Rotate our signed pre-key on server; on failure, run digest as fallback and rethrow
    const rotateSignedPreKey = async () => {
        const newId = (creds.signedPreKey.keyId || 0) + 1;
        const skey = await signedKeyPair(creds.signedIdentityKey, newId);
        await query({
            tag: 'iq',
            attrs: { to: S_WHATSAPP_NET, type: 'set', xmlns: 'encrypt' },
            content: [
                {
                    tag: 'rotate',
                    attrs: {},
                    content: [xmppSignedPreKey(skey)]
                }
            ]
        });
        // Persist new signed pre-key in creds
        ev.emit('creds.update', { signedPreKey: skey });
    };
    const executeUSyncQuery = async (usyncQuery) => {
        if (usyncQuery.protocols.length === 0) {
            throw new HttpError('USyncQuery must have at least one protocol');
        }
        // todo: validate users, throw WARNING on no valid users
        // variable below has only validated users
        const validUsers = usyncQuery.users;
        const userNodes = validUsers.map(user => {
            return {
                tag: 'user',
                attrs: {
                    jid: !user.phone ? user.id : undefined
                },
                content: usyncQuery.protocols.map(a => a.getUserElement(user)).filter(a => a !== null)
            };
        });
        const listNode = {
            tag: 'list',
            attrs: {},
            content: userNodes
        };
        const queryNode = {
            tag: 'query',
            attrs: {},
            content: usyncQuery.protocols.map(a => a.getQueryElement())
        };
        const iq = {
            tag: 'iq',
            attrs: {
                to: S_WHATSAPP_NET,
                type: 'get',
                xmlns: 'usync'
            },
            content: [
                {
                    tag: 'usync',
                    attrs: {
                        context: usyncQuery.context,
                        mode: usyncQuery.mode,
                        sid: generateMessageTag(),
                        last: 'true',
                        index: '0'
                    },
                    content: [queryNode, listNode]
                }
            ]
        };
        const result = await query(iq);
        return usyncQuery.parseUSyncQueryResult(result);
    };
    const onWhatsApp = async (...phoneNumber) => {
        let usyncQuery = new USyncQuery();
        let contactEnabled = false;
        for (const jid of phoneNumber) {
            if (isLidUser(jid)) {
                logger?.warn('LIDs are not supported with onWhatsApp');
                continue;
            }
            else {
                if (!contactEnabled) {
                    contactEnabled = true;
                    usyncQuery = usyncQuery.withContactProtocol();
                }
                const phone = `+${jid.replace('+', '').split('@')[0]?.split(':')[0]}`;
                usyncQuery.withUser(new USyncUser().withPhone(phone));
            }
        }
        if (usyncQuery.users.length === 0) {
            return []; // return early without forcing an empty query
        }
        const results = await executeUSyncQuery(usyncQuery);
        if (results) {
            return results.list.filter(a => !!a.contact).map(({ contact, id }) => ({ jid: id, exists: contact }));
        }
    };
    const pnFromLIDUSync = async (jids) => {
        const usyncQuery = new USyncQuery().withLIDProtocol().withContext('background');
        for (const jid of jids) {
            if (isLidUser(jid)) {
                logger?.warn('LID user found in LID fetch call');
                continue;
            }
            else {
                usyncQuery.withUser(new USyncUser().withId(jid));
            }
        }
        if (usyncQuery.users.length === 0) {
            return []; // return early without forcing an empty query
        }
        const results = await executeUSyncQuery(usyncQuery);
        if (results) {
            return results.list.filter(a => !!a.lid).map(({ lid, id }) => ({ pn: id, lid: lid }));
        }
        return [];
    };
    const ev = makeEventBuffer(logger);
    const { creds } = authState;
    // add transaction capability
    // a store that already went through addTransactionCapability is used as is
    // (wrapping it twice would nest two lock layers)
    const keys = authState.keys?.[TRANSACTION_CAPABLE]
        ? authState.keys
        : addTransactionCapability(authState.keys, logger, transactionOpts);
    const signalRepository = makeSignalRepository({ creds, keys }, logger, pnFromLIDUSync);
    let lastDateRecv;
    let epoch = 1;
    let keepAliveReq;
    let qrTimer;
    /** no connection is open (or opening) */
    let closed = !autoConnect;
    /** see `SocketStatus`: idle | connecting | open | closing | reconnecting | closed | destroyed */
    let status = 'idle';
    /** set by `disconnect()` / `destroy()` / `logout()`: do not reconnect until `connect()` is called again */
    let stopReconnecting = false;
    let reconnectAttempt = 0;
    let reconnectTimer;
    /** settles the promise `connect()` returned */
    let pendingConnect;
    /** resolves when the connection that is closing has finished closing */
    let closingPromise;
    /** set once `end()` or `destroy()` starts */
    let destroying = false;
    /** events are being buffered until the offline batch is handled */
    let didStartBuffer = false;
    /**
     * increases with every connection. Async work started by one connection (handshake,
     * pairing, login steps) checks it before acting, so a late failure of a connection that
     * already ended can never close the next one.
     */
    let connectionId = 0;
    /** `onConnectionEnd`, but only while connection `id` is still the current one */
    const endConnection = (id, error, initiatedBy) => {
        if (id !== connectionId) {
            logger.debug({ trace: error?.stack, initiatedBy }, 'ignoring the end of a connection that already ended');
            return;
        }
        return onConnectionEnd(error, initiatedBy);
    };
    /** run every time a connection ends; the socket may connect again */
    const connectionEndHandlers = [];
    /** run once, when the socket is destroyed */
    const socketEndHandlers = [];
    /** log & process any unexpected errors */
    const onUnexpectedError = (err, msg) => {
        logger.error({ err }, `unexpected error in '${msg}'`);
    };
    /** await the next incoming message */
    const awaitNextMessage = async (sendMsg) => {
        if (!ws.isOpen) {
            throw new HttpError('Connection Closed', {
                statusCode: DisconnectReason.connectionClosed
            });
        }
        let onOpen;
        let onClose;
        const result = promiseTimeout(connectTimeoutMs, (resolve, reject) => {
            onOpen = resolve;
            onClose = mapWebSocketError(reject);
            ws.on('frame', onOpen);
            ws.on('close', onClose);
            ws.on('error', onClose);
        }).finally(() => {
            ws.off('frame', onOpen);
            ws.off('close', onClose);
            ws.off('error', onClose);
        });
        if (sendMsg) {
            sendRawMessage(sendMsg).catch(onClose);
        }
        return result;
    };
    /** connection handshake */
    const validateConnection = async () => {
        // this connection's id and noise handler: a handshake that outlives its connection
        // must not touch the next connection's state
        const id = connectionId;
        const noise = currentNoise();
        let helloMsg = {
            clientHello: { ephemeral: ephemeralKeyPair.public }
        };
        helloMsg = proto.HandshakeMessage.fromObject(helloMsg);
        logger.info({ browser, helloMsg }, 'connected to WA');
        const init = proto.HandshakeMessage.encode(helloMsg).finish();
        const result = await awaitNextMessage(init);
        const handshake = proto.HandshakeMessage.decode(result);
        logger.trace({ handshake }, 'handshake recv from WA');
        const keyEnc = noise.processHandshake(handshake, creds.noiseKey);
        let node;
        if (!creds.me || (!!creds.pairingCode && !creds.registered)) {
            node = generateRegistrationNode(creds, config);
            logger.info({ node }, 'not logged in, attempting registration...');
        }
        else {
            node = generateLoginNode(creds.me.id, config);
            logger.info({ node }, 'logging in...');
        }
        const payloadEnc = noise.encrypt(proto.ClientPayload.encode(node).finish());
        await sendRawMessage(proto.HandshakeMessage.encode({
            clientFinish: {
                static: keyEnc,
                payload: payloadEnc
            }
        }).finish());
        await noise.finishInit();
        if (id !== connectionId) {
            throw new HttpError('Connection Closed', { statusCode: DisconnectReason.connectionClosed });
        }
        startKeepAliveRequest();
    };
    const getAvailablePreKeysOnServer = async () => {
        const result = await query({
            tag: 'iq',
            attrs: {
                id: generateMessageTag(),
                xmlns: 'encrypt',
                type: 'get',
                to: S_WHATSAPP_NET
            },
            content: [{ tag: 'count', attrs: {} }]
        });
        const countChild = getBinaryNodeChild(result, 'count');
        return +countChild.attrs.value;
    };
    // WAWeb has no time throttle here; the server drives uploads via PreKeyLow notifications.
    let uploadPreKeysPromise = null;
    /** generates and uploads a set of pre-keys to the server */
    const uploadPreKeys = async (count = MIN_PREKEY_COUNT) => {
        if (uploadPreKeysPromise) {
            logger.debug('Pre-key upload already in progress, waiting for completion');
            await uploadPreKeysPromise;
            return;
        }
        const uploadLogic = async (retryCount) => {
            logger.info({ count, retryCount }, 'uploading pre-keys');
            // Generate and save pre-keys atomically (prevents ID collisions on retry)
            const node = await keys.transaction(async () => {
                logger.debug({ requestedCount: count }, 'generating pre-keys with requested count');
                const { update, node } = await getNextPreKeysNode({ creds, keys }, count);
                // Update credentials immediately to prevent duplicate IDs on retry
                ev.emit('creds.update', update);
                return node;
            }, creds?.me?.id || 'upload-pre-keys');
            // Upload to server (outside transaction, can fail without affecting local keys)
            try {
                await query(node);
                logger.info({ count }, 'uploaded pre-keys successfully');
            }
            catch (uploadError) {
                logger.error({ uploadError: uploadError.toString(), count }, 'Failed to upload pre-keys to server');
                // Recurse into uploadLogic; calling uploadPreKeys would await its own in-flight promise.
                if (retryCount < 3) {
                    const backoffDelay = Math.min(1000 * Math.pow(2, retryCount), 10000);
                    logger.info(`Retrying pre-key upload in ${backoffDelay}ms`);
                    await new Promise(resolve => setTimeout(resolve, backoffDelay));
                    return uploadLogic(retryCount + 1);
                }
                throw uploadError;
            }
        };
        // Add timeout protection
        uploadPreKeysPromise = Promise.race([
            uploadLogic(0),
            new Promise((_, reject) => setTimeout(() => reject(new HttpError('Pre-key upload timeout', { statusCode: 408 })), UPLOAD_TIMEOUT))
        ]);
        try {
            await uploadPreKeysPromise;
        }
        finally {
            uploadPreKeysPromise = null;
        }
    };
    const verifyCurrentPreKeyExists = async () => {
        const currentPreKeyId = creds.nextPreKeyId - 1;
        if (currentPreKeyId <= 0) {
            return { exists: false, currentPreKeyId: 0 };
        }
        const preKeys = await keys.get('pre-key', [currentPreKeyId.toString()]);
        const exists = !!preKeys[currentPreKeyId.toString()];
        return { exists, currentPreKeyId };
    };
    const uploadPreKeysToServerIfRequired = async () => {
        try {
            let count = 0;
            const preKeyCount = await getAvailablePreKeysOnServer();
            if (preKeyCount === 0)
                count = INITIAL_PREKEY_COUNT;
            else
                count = MIN_PREKEY_COUNT;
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
                logger.info(`Uploading PreKeys due to: ${reasons.join(', ')}`);
                await uploadPreKeys(count);
            }
            else {
                logger.info(`PreKey validation passed - Server: ${preKeyCount}, Current prekey ${currentPreKeyId} exists`);
            }
        }
        catch (error) {
            logger.error({ error }, 'Failed to check/upload pre-keys during initialization');
            // Don't throw - allow connection to continue even if pre-key check fails
        }
    };
    const logListenerError = (err, event) => {
        logger.error({ err, event: String(event) }, 'error in handling received frame');
    };
    // async stanza listeners that reject are logged here instead of becoming unhandled
    // rejections, which end the process on default Node (GHSA-mpch-h3qj-2v56)
    ws.onListenerError = logListenerError;
    /**
     * Emits one event for a frame. A listener that throws is logged, so it can't stop
     * the frame from reaching the other events, or take down the process.
     */
    const emitFrameEvent = (event, frame) => {
        try {
            return ws.emit(event, frame);
        }
        catch (err) {
            logListenerError(err, event);
            return true;
        }
    };
    const handleFrame = (frame) => {
        // reset ping timeout
        lastDateRecv = new Date();
        let anyTriggered = false;
        anyTriggered = emitFrameEvent('frame', frame);
        // if it's a binary node
        if (!(frame instanceof Uint8Array)) {
            const msgId = frame.attrs.id;
            if (logger.level === 'trace') {
                logger.trace({ xml: binaryNodeToString(frame), msg: 'recv xml' });
            }
            /* Check if this is a response to a message we sent */
            anyTriggered = emitFrameEvent(`${DEF_TAG_PREFIX}${msgId}`, frame) || anyTriggered;
            /* Check if this is a response to a message we are expecting */
            const l0 = frame.tag;
            const l1 = frame.attrs || {};
            const l2 = Array.isArray(frame.content) ? frame.content[0]?.tag : '';
            for (const key of Object.keys(l1)) {
                anyTriggered = emitFrameEvent(`${DEF_CALLBACK_PREFIX}${l0},${key}:${l1[key]},${l2}`, frame) || anyTriggered;
                anyTriggered = emitFrameEvent(`${DEF_CALLBACK_PREFIX}${l0},${key}:${l1[key]}`, frame) || anyTriggered;
                anyTriggered = emitFrameEvent(`${DEF_CALLBACK_PREFIX}${l0},${key}`, frame) || anyTriggered;
            }
            anyTriggered = emitFrameEvent(`${DEF_CALLBACK_PREFIX}${l0},,${l2}`, frame) || anyTriggered;
            anyTriggered = emitFrameEvent(`${DEF_CALLBACK_PREFIX}${l0}`, frame) || anyTriggered;
            if (!anyTriggered && logger.level === 'debug') {
                logger.debug({ unhandled: true, msgId, fromMe: false, frame }, 'communication recv');
            }
        }
    };
    const onMessageReceived = async (data) => {
        const id = connectionId;
        try {
            await noise.decodeFrame(data, frame => {
                // A listener that throws on one malformed stanza must not take down the process
                // (this promise has no other handler) or drop the other frames in this chunk.
                try {
                    handleFrame(frame);
                }
                catch (err) {
                    logger.error({ err, tag: frame instanceof Uint8Array ? undefined : frame.tag }, 'error in handling received frame');
                }
            });
        }
        catch (err) {
            // the encrypted stream can't be read past this point: end this connection
            logger.error({ err }, 'error in decoding frame');
            void endConnection(id, err instanceof Error ? err : new Error(String(err)), 'transport');
        }
    };
    const runHandlers = async (handlers, error) => {
        for (const handler of handlers) {
            try {
                await handler(error);
            }
            catch (err) {
                logger.error({ err }, 'error in socket end handler');
            }
        }
    };
    const settleConnect = (error) => {
        const pending = pendingConnect;
        pendingConnect = undefined;
        if (!pending)
            return;
        if (error)
            pending.reject(error);
        else
            pending.resolve();
    };
    /** Starts a new connection: fresh noise keys, a new WebSocket, `connecting` emitted on the next tick. */
    const startConnection = () => {
        if (!closed && status !== 'idle') {
            return;
        }
        if (status !== 'idle') {
            // every connection after the first needs its own handshake keys
            ({ keyPair: ephemeralKeyPair, handler: noise } = makeConnectionNoise());
        }
        closed = false;
        status = 'connecting';
        connectionId += 1;
        lastDateRecv = undefined;
        ws.connect();
        process.nextTick(() => {
            if (closed)
                return;
            if (creds.me?.id) {
                // start buffering important events
                // if we're logged in
                ev.buffer();
                didStartBuffer = true;
            }
            ev.emit('connection.update', { connection: 'connecting', receivedPendingNotifications: false, qr: undefined });
        });
    };
    /**
     * Closes the current connection but keeps the socket: listeners, caches and
     * the event emitter stay, and `connect()` can start a new connection.
     * Returns false if no connection was open.
     * @param initiatedBy who ended it: 'local' (this process), 'server' (WhatsApp) or 'transport' (network/WebSocket)
     * @param beforeCloseEvent runs right before `connection: 'close'` is emitted — the reconnect
     * decision goes here, so a close listener already reads `sock.status === 'reconnecting'`
     */
    const closeConnection = async (error, initiatedBy, beforeCloseEvent) => {
        if (closed) {
            logger.trace({ trace: error?.stack }, 'connection already closed');
            return false;
        }
        closed = true;
        status = 'closing';
        logger.info({ trace: error?.stack, initiatedBy }, error ? 'connection errored' : 'connection closed');
        let finishClosing;
        closingPromise = new Promise(resolve => (finishClosing = resolve));
        try {
            clearInterval(keepAliveReq);
            clearTimeout(qrTimer);
            try {
                await ws.close();
            }
            catch { }
            await runHandlers(connectionEndHandlers, error);
            // events still buffered (the offline batch never finished) must not be lost
            if (ev.isBuffering()) {
                ev.flush();
            }
            didStartBuffer = false;
            status = 'closed';
            beforeCloseEvent?.();
            ev.emit('connection.update', {
                connection: 'close',
                lastDisconnect: {
                    error,
                    date: new Date(),
                    initiatedBy
                }
            });
        }
        finally {
            closingPromise = undefined;
            finishClosing();
        }
        return true;
    };
    /** Decides whether to reconnect after a connection ended by itself, and schedules it. */
    const afterConnectionEnded = (error, initiatedBy) => {
        if (!closed || destroying) {
            // connect() already started a new connection, or the socket is being destroyed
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
            }
            catch (err) {
                logger.error({ err }, 'reconnect policy threw; not reconnecting');
            }
        }
        if (typeof delay !== 'number' || !Number.isFinite(delay) || delay < 0 || status === 'destroyed') {
            reconnectAttempt = 0;
            settleConnect(error ?? new HttpError('Connection Closed', { statusCode: DisconnectReason.connectionClosed }));
            return;
        }
        reconnectAttempt += 1;
        status = 'reconnecting';
        logger.info({ attempt: reconnectAttempt, delayMs: delay, statusCode }, 'reconnecting');
        reconnectTimer = setTimeout(() => {
            reconnectTimer = undefined;
            if (status === 'reconnecting' && !stopReconnecting && !destroying) {
                startConnection();
            }
        }, delay);
    };
    /**
     * Called whenever the server, the network or a local failure ends the connection.
     * With `autoConnect` (the default) this destroys the socket, as in every release so far.
     */
    const onConnectionEnd = async (error, initiatedBy) => {
        if (autoConnect) {
            return end(error, initiatedBy);
        }
        // decide (and schedule) the reconnect before the close event goes out
        await closeConnection(error, initiatedBy, () => afterConnectionEnded(error, initiatedBy));
    };
    const cancelReconnect = () => {
        stopReconnecting = true;
        if (reconnectTimer) {
            clearTimeout(reconnectTimer);
            reconnectTimer = undefined;
        }
        if (status === 'reconnecting') {
            status = 'closed';
        }
    };
    /**
     * Connects to WhatsApp. Resolves once the connection is open (logged in), and
     * rejects with the error that closed it if it closes first and no reconnect follows.
     * Calling it while connecting or open returns the same promise or resolves at once.
     *
     * Not an async function on purpose: the returned promise already has a no-op handler,
     * so `void sock.connect()` (common in QR / pairing flows) never becomes an unhandled rejection.
     */
    const connect = () => {
        if (destroying) {
            const err = new HttpError('The socket was destroyed', { statusCode: DisconnectReason.connectionClosed });
            logger.warn('connect() called on a destroyed socket');
            const rejected = Promise.reject(err);
            rejected.catch(() => { });
            return rejected;
        }
        stopReconnecting = false;
        if (status === 'open') {
            return Promise.resolve();
        }
        if (!pendingConnect) {
            let resolve;
            let reject;
            const promise = new Promise((res, rej) => {
                resolve = res;
                reject = rej;
            });
            promise.catch(() => { });
            pendingConnect = { promise, resolve, reject };
        }
        const { promise } = pendingConnect;
        if (status === 'connecting') {
            return promise;
        }
        const start = () => {
            if (destroying || stopReconnecting) {
                // disconnect()/destroy() ran while the previous connection was closing; they settled the promise
                return;
            }
            if (reconnectTimer) {
                clearTimeout(reconnectTimer);
                reconnectTimer = undefined;
            }
            reconnectAttempt = 0;
            startConnection();
        };
        if (closingPromise) {
            void closingPromise.then(start);
        }
        else {
            start();
        }
        return promise;
    };
    /**
     * Closes the connection and keeps the socket for a later `connect()`.
     * No reconnect happens until `connect()` is called again.
     */
    const disconnect = async (error) => {
        cancelReconnect();
        if (destroying) {
            return;
        }
        const reason = error ?? new HttpError('Disconnected', { statusCode: DisconnectReason.connectionClosed });
        // detach the pending connect() now: a connect() called while this connection is
        // closing must get its own promise, not this disconnect's rejection
        const pending = pendingConnect;
        pendingConnect = undefined;
        if (!(await closeConnection(reason, 'local'))) {
            if (closingPromise)
                await closingPromise;
        }
        pending?.reject(reason);
    };
    /** Releases the socket for good: closes the connection, caches and listeners. It cannot connect again. */
    const destroy = async (error) => {
        if (destroying) {
            return;
        }
        destroying = true;
        cancelReconnect();
        const reason = error ?? new HttpError('Socket destroyed', { statusCode: DisconnectReason.connectionClosed });
        if (!(await closeConnection(reason, 'local')) && closingPromise) {
            await closingPromise;
        }
        status = 'destroyed';
        settleConnect(reason);
        signalRepository.close?.();
        await runHandlers(socketEndHandlers, reason);
        ws.removeAllListeners();
        ev.removeAllListeners('connection.update');
        ev.destroy();
    };
    /**
     * Ends the connection and destroys the socket, exactly as in earlier releases.
     * Prefer `disconnect()` to keep the socket, or `destroy()` to release it.
     * @param initiatedBy who ended it: 'local' (this process), 'server' (WhatsApp) or 'transport' (network/WebSocket)
     */
    const end = async (error, initiatedBy = 'local') => {
        if (destroying) {
            logger.trace({ trace: error?.stack }, 'connection already closed');
            return;
        }
        destroying = true;
        if (closingPromise) {
            // a disconnect() is finishing; let it emit its close first
            await closingPromise;
        }
        const hadConnection = !closed;
        closed = true;
        cancelReconnect();
        status = 'closing';
        logger.info({ trace: error?.stack, initiatedBy }, error ? 'connection errored' : 'connection closed');
        clearInterval(keepAliveReq);
        clearTimeout(qrTimer);
        ws.removeAllListeners('close');
        ws.removeAllListeners('open');
        ws.removeAllListeners('message');
        signalRepository.close?.();
        if (!ws.isClosed && !ws.isClosing) {
            try {
                await ws.close();
            }
            catch { }
        }
        if (hadConnection) {
            await runHandlers(connectionEndHandlers, error);
        }
        await runHandlers(socketEndHandlers, error);
        // events still buffered (the offline batch never finished) must not be lost
        if (ev.isBuffering()) {
            ev.flush();
        }
        status = 'destroyed';
        settleConnect(error ?? new HttpError('Connection Closed', { statusCode: DisconnectReason.connectionClosed }));
        if (hadConnection) {
            ev.emit('connection.update', {
                connection: 'close',
                lastDisconnect: {
                    error,
                    date: new Date(),
                    initiatedBy
                }
            });
        }
        ev.removeAllListeners('connection.update');
        ev.destroy();
    };
    const waitForSocketOpen = async () => {
        if (ws.isOpen) {
            return;
        }
        if (ws.isClosed || ws.isClosing) {
            throw new HttpError('Connection Closed', { statusCode: DisconnectReason.connectionClosed });
        }
        let onOpen;
        let onClose;
        await new Promise((resolve, reject) => {
            onOpen = () => resolve(undefined);
            onClose = mapWebSocketError(reject);
            ws.on('open', onOpen);
            ws.on('close', onClose);
            ws.on('error', onClose);
        }).finally(() => {
            ws.off('open', onOpen);
            ws.off('close', onClose);
            ws.off('error', onClose);
        });
    };
    const startKeepAliveRequest = () => (clearInterval(keepAliveReq), keepAliveReq = setInterval(() => {
        if (!lastDateRecv) {
            lastDateRecv = new Date();
        }
        const diff = Date.now() - lastDateRecv.getTime();
        /*
            check if it's been a suspicious amount of time since the server responded with our last seen
            it could be that the network is down
        */
        if (diff > keepAliveIntervalMs + 5000) {
            void onConnectionEnd(new HttpError('Connection was lost', { statusCode: DisconnectReason.connectionLost }), 'transport');
        }
        else if (ws.isOpen) {
            // if its all good, send a keep alive request
            query({
                tag: 'iq',
                attrs: {
                    id: generateMessageTag(),
                    to: S_WHATSAPP_NET,
                    type: 'get',
                    xmlns: 'w:p'
                },
                content: [{ tag: 'ping', attrs: {} }]
            }).catch(err => {
                logger.error({ trace: err.stack }, 'error in sending keep alive');
            });
        }
        else {
            logger.warn('keep alive called when WS not open');
        }
    }, keepAliveIntervalMs));
    /** i have no idea why this exists. pls enlighten me */
    const sendPassiveIq = (tag) => query({
        tag: 'iq',
        attrs: {
            to: S_WHATSAPP_NET,
            xmlns: 'passive',
            type: 'set'
        },
        content: [{ tag, attrs: {} }]
    });
    /** logout & invalidate connection */
    const logout = async (msg) => {
        const jid = authState.creds.me?.id;
        if (jid) {
            await sendNode({
                tag: 'iq',
                attrs: {
                    to: S_WHATSAPP_NET,
                    type: 'set',
                    id: generateMessageTag(),
                    xmlns: 'md'
                },
                content: [
                    {
                        tag: 'remove-companion-device',
                        attrs: {
                            jid,
                            reason: 'user_initiated'
                        }
                    }
                ]
            });
        }
        const reason = new HttpError(msg || 'Intentional Logout', { statusCode: DisconnectReason.loggedOut });
        if (autoConnect) {
            void end(reason);
            return;
        }
        // the session is gone: never reconnect, whatever the policy says
        cancelReconnect();
        await closeConnection(reason, 'local');
        settleConnect(reason);
    };
    const requestPairingCode = async (phoneNumber, customPairingCode) => {
        const pairingCode = customPairingCode ?? bytesToCrockford(randomBytes(5));
        if (customPairingCode && customPairingCode?.length !== 8) {
            throw new Error('Custom pairing code must be exactly 8 chars');
        }
        authState.creds.pairingCode = pairingCode;
        authState.creds.me = {
            id: jidEncode(phoneNumber, 's.whatsapp.net'),
            name: '~'
        };
        ev.emit('creds.update', authState.creds);
        await sendNode({
            tag: 'iq',
            attrs: {
                to: S_WHATSAPP_NET,
                type: 'set',
                id: generateMessageTag(),
                xmlns: 'md'
            },
            content: [
                {
                    tag: 'link_code_companion_reg',
                    attrs: {
                        jid: authState.creds.me.id,
                        stage: 'companion_hello',
                        should_show_push_notification: 'true'
                    },
                    content: [
                        {
                            tag: 'link_code_pairing_wrapped_companion_ephemeral_pub',
                            attrs: {},
                            content: await generatePairingKey()
                        },
                        {
                            tag: 'companion_server_auth_key_pub',
                            attrs: {},
                            content: authState.creds.noiseKey.public
                        },
                        {
                            tag: 'companion_platform_id',
                            attrs: {},
                            content: getCompanionPlatformId(browser)
                        },
                        {
                            tag: 'companion_platform_display',
                            attrs: {},
                            content: `${browser[1]} (${browser[0]})`
                        },
                        {
                            tag: 'link_code_pairing_nonce',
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
        const salt = randomBytes(32);
        const randomIv = randomBytes(16);
        const key = await derivePairingCodeKey(authState.creds.pairingCode, salt);
        const ciphered = aesEncryptCTR(authState.creds.pairingEphemeralKeyPair.public, key, randomIv);
        return Buffer.concat([salt, randomIv, ciphered]);
    }
    const sendWAMBuffer = (wamBuffer) => {
        return query({
            tag: 'iq',
            attrs: {
                to: S_WHATSAPP_NET,
                id: generateMessageTag(),
                xmlns: 'w:stats'
            },
            content: [
                {
                    tag: 'add',
                    attrs: { t: Math.round(Date.now() / 1000) + '' },
                    content: wamBuffer
                }
            ]
        });
    };
    ws.on('message', onMessageReceived);
    ws.on('open', async () => {
        const id = connectionId;
        try {
            await validateConnection();
        }
        catch (err) {
            if (id !== connectionId || closed) {
                // that connection already ended (its close event carries the reason)
                logger.debug({ err }, 'handshake of a connection that already ended failed');
                return;
            }
            logger.error({ err }, 'error in validating connection');
            void endConnection(id, err, 'transport');
        }
    });
    ws.on('error', mapWebSocketError(err => void onConnectionEnd(err, 'transport')));
    ws.on('close', (code, reason) => {
        // Surface the WebSocket close frame in the error itself:
        // a 1000/1001 close is the server recycling the connection,
        // 1006 is the TCP path dying without a frame,
        // 1011/1012/1013 are server-side faults.
        const reasonText = reason ? String(reason).trim() : '';
        const detail = typeof code === 'number'
            ? ` (ws close ${code}${reasonText ? `: ${reasonText}` : ''})`
            : '';
        void onConnectionEnd(new HttpError(`Connection Terminated${detail}`, { statusCode: DisconnectReason.connectionClosed }), 'transport');
    });
    // the server terminated the connection
    ws.on('CB:xmlstreamend', () => void onConnectionEnd(new HttpError('Connection Terminated by Server', { statusCode: DisconnectReason.connectionClosed }), 'server'));
    // QR gen
    ws.on('CB:iq,type:set,pair-device', async (stanza) => {
        const id = connectionId;
        const iq = {
            tag: 'iq',
            attrs: {
                to: S_WHATSAPP_NET,
                type: 'result',
                id: stanza.attrs.id
            }
        };
        await sendNode(iq);
        const pairDeviceNode = getBinaryNodeChild(stanza, 'pair-device');
        const refNodes = getBinaryNodeChildren(pairDeviceNode, 'ref');
        const noiseKeyB64 = Buffer.from(creds.noiseKey.public).toString('base64');
        const identityKeyB64 = Buffer.from(creds.signedIdentityKey.public).toString('base64');
        const advB64 = creds.advSecretKey;
        let qrMs = qrTimeout || 60000; // time to let a QR live
        const genPairQR = () => {
            if (!ws.isOpen || id !== connectionId) {
                return;
            }
            const refNode = refNodes.shift();
            if (!refNode) {
                void endConnection(id, new HttpError('QR refs attempts ended', { statusCode: DisconnectReason.timedOut }), 'local');
                return;
            }
            const ref = refNode.content.toString('utf-8');
            const qr = buildPairingQRData(ref, noiseKeyB64, identityKeyB64, advB64, browser);
            if (printQRInTerminal) {
                encodeQR(qr).then(encodedQr => {
                    console.log(encodedQr.ascii);
                    ev.emit('connection.update', { ...encodedQr, qr });
                });
            }
            else
                ev.emit('connection.update', { qr });
            qrTimer = setTimeout(genPairQR, qrMs);
            qrMs = qrTimeout || 20000; // shorter subsequent qrs
        };
        genPairQR();
    });
    // device paired for the first time
    // if device pairs successfully, the server asks to restart the connection
    ws.on('CB:iq,,pair-success', async (stanza) => {
        const id = connectionId;
        logger.debug('pair success recv');
        try {
            updateServerTimeOffset(stanza);
            const { reply, creds: updatedCreds } = configureSuccessfulPairing(stanza, creds);
            logger.info({ me: updatedCreds.me, platform: updatedCreds.platform }, 'pairing configured successfully, expect to restart the connection...');
            ev.emit('creds.update', updatedCreds);
            ev.emit('connection.update', { isNewLogin: true, qr: undefined });
            await sendNode(reply);
            void sendUnifiedSession();
        }
        catch (error) {
            logger.info({ trace: error.stack }, 'error in pairing');
            void endConnection(id, error, 'local');
        }
    });
    // login complete
    ws.on('CB:success', async (node) => {
        const id = connectionId;
        try {
            updateServerTimeOffset(node);
            await uploadPreKeysToServerIfRequired();
            await sendPassiveIq('active');
            // After successful login, validate our key-bundle against server
            try {
                await digestKeyBundle();
            }
            catch (e) {
                logger.warn({ e }, 'failed to run digest after login');
            }
        }
        catch (err) {
            logger.warn({ err }, 'failed to send initial passive iq');
        }
        logger.info('opened connection to WA');
        clearTimeout(qrTimer); // will never happen in all likelyhood -- but just in case WA sends success on first try
        if (closed || id !== connectionId) {
            // this connection ended while the login steps above were running
            return;
        }
        ev.emit('creds.update', { me: { ...authState.creds.me, lid: node.attrs.lid } });
        status = 'open';
        reconnectAttempt = 0;
        ev.emit('connection.update', { connection: 'open' });
        settleConnect();
        void sendUnifiedSession();
        if (node.attrs.lid && authState.creds.me?.id) {
            const myLID = node.attrs.lid;
            process.nextTick(async () => {
                try {
                    const myPN = authState.creds.me.id;
                    // Store our own LID-PN mapping
                    await signalRepository.lidMapping.storeLIDPNMappings([{ lid: myLID, pn: myPN }]);
                    // Create device list for our own user (needed for bulk migration)
                    const { user, device } = jidDecode(myPN);
                    await authState.keys.set({
                        'device-list': {
                            [user]: [device?.toString() || '0']
                        }
                    });
                    // migrate our own session
                    await signalRepository.migrateSession(myPN, myLID);
                    logger.info({ myPN, myLID }, 'Own LID session created successfully');
                }
                catch (error) {
                    logger.error({ error, lid: myLID }, 'Failed to create own LID session');
                }
            });
        }
    });
    ws.on('CB:stream:error', (node) => {
        const [reasonNode] = getAllBinaryNodeChildren(node);
        logger.error({ reasonNode, fullErrorNode: node }, 'stream errored out');
        const { reason, statusCode } = getErrorCodeFromStreamError(node);
        void onConnectionEnd(new HttpError(`Stream Errored (${reason})`, { statusCode, data: reasonNode || node }), 'server');
    });
    // stream fail, possible logout
    ws.on('CB:failure', (node) => {
        const reason = +(node.attrs.reason || 500);
        void onConnectionEnd(new HttpError('Connection Failure', { statusCode: reason, data: node.attrs }), 'server');
    });
    ws.on('CB:ib,,downgrade_webclient', () => {
        void onConnectionEnd(new HttpError('Multi-device beta not joined', { statusCode: DisconnectReason.multideviceMismatch }), 'server');
    });
    ws.on('CB:ib,,offline_preview', async (node) => {
        logger.info('offline preview received', JSON.stringify(node));
        await sendNode({
            tag: 'ib',
            attrs: {},
            content: [{ tag: 'offline_batch', attrs: { count: '100' } }]
        });
    });
    ws.on('CB:ib,,edge_routing', (node) => {
        const edgeRoutingNode = getBinaryNodeChild(node, 'edge_routing');
        const routingInfo = getBinaryNodeChild(edgeRoutingNode, 'routing_info');
        if (routingInfo?.content) {
            authState.creds.routingInfo = Buffer.from(routingInfo?.content);
            ev.emit('creds.update', authState.creds);
        }
    });
    if (autoConnect) {
        startConnection();
    }
    // called when all offline notifs are handled
    ws.on('CB:ib,,offline', (node) => {
        const child = getBinaryNodeChild(node, 'offline');
        const offlineNotifs = +(child?.attrs.count || 0);
        logger.info(`handled ${offlineNotifs} offline messages/notifications`);
        if (didStartBuffer) {
            ev.flush();
            logger.trace('flushed events for initial buffer');
        }
        ev.emit('connection.update', { receivedPendingNotifications: true });
    });
    // update credentials when required
    ev.on('creds.update', update => {
        const name = update.me?.name;
        // if name has just been received
        // a partial update carries no `me`, which would otherwise send a nameless <presence/>.
        // an attribute-less presence node is read as "available" by the server, which marks the
        // account online and suppresses push notifications to the user's phone.
        if (typeof name === 'string' && name.length > 0 && creds.me?.name !== name) {
            logger.debug({ name }, 'updated pushName');
            sendNode({
                tag: 'presence',
                attrs: { name }
            }).catch(err => {
                logger.warn({ trace: err.stack }, 'error in sending presence update on name change');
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
        serverTimeOffsetMs = parsed * 1000 - localMs;
        logger.debug({ offset: serverTimeOffsetMs }, 'calculated server time offset');
    };
    const getUnifiedSessionId = () => {
        const offsetMs = 3 * TimeMs.Day;
        const now = Date.now() + serverTimeOffsetMs;
        const id = (now + offsetMs) % TimeMs.Week;
        return id.toString();
    };
    const sendUnifiedSession = async () => {
        if (!ws.isOpen) {
            return;
        }
        const node = {
            tag: 'ib',
            attrs: {},
            content: [
                {
                    tag: 'unified_session',
                    attrs: {
                        id: getUnifiedSessionId()
                    }
                }
            ]
        };
        try {
            await sendNode(node);
        }
        catch (error) {
            logger.debug({ error }, 'failed to send unified_session telemetry');
        }
    };
    /** Runs `handler` once, when the socket is destroyed (`end()`, `destroy()`, or any close with `autoConnect`). */
    const registerSocketEndHandler = (handler) => {
        socketEndHandlers.push(handler);
    };
    /** Runs `handler` every time a connection ends, before `connection: 'close'` is emitted. */
    const registerConnectionEndHandler = (handler) => {
        connectionEndHandlers.push(handler);
    };
    // free the per-socket AsyncLocalStorage created by addTransactionCapability -
    // end() runs every handler unconditionally and is reached from ws.on('close'),
    // so this also fires for abnormal closes (1006)
    registerSocketEndHandler(() => {
        keys.disposeTransactionStorage();
    });
    /**
     * Fetches your account's standing when it comes to restrictions.
     * @returns Returns the state of the restrictions.
     */
    const fetchAccountReachoutTimelock = async () => {
        const queryResult = await executeWMexQuery({}, QueryIds.REACHOUT_TIMELOCK, XWAPaths.xwa2_fetch_account_reachout_timelock, query, generateMessageTag);
        const result = {
            isActive: !!queryResult?.is_active,
            timeEnforcementEnds: queryResult?.time_enforcement_ends && queryResult?.time_enforcement_ends !== '0'
                ? new Date(parseInt(queryResult.time_enforcement_ends, 10) * 1000)
                : undefined,
            enforcementType: queryResult?.enforcement_type ?? ReachoutTimelockEnforcementType.DEFAULT
        };
        ev.emit('connection.update', { reachoutTimeLock: result });
        return result;
    };
    /**
     * Fetches your account's new chat limits.
     * @returns Returns the quota and the usage.
     */
    const fetchNewChatMessageCap = async () => {
        return executeWMexQuery({ input: { type: 'INDIVIDUAL_NEW_CHAT_MSG' } }, QueryIds.MESSAGE_CAPPING_INFO, XWAPaths.xwa2_message_capping_info, query, generateMessageTag);
    };
    return {
        type: 'md',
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
        waitForConnectionUpdate: bindWaitForConnectionUpdate(ev),
        sendWAMBuffer,
        executeUSyncQuery,
        onWhatsApp,
        fetchAccountReachoutTimelock,
        fetchNewChatMessageCap
    };
};
/**
 * map the websocket error to the right type
 * so it can be retried by the caller
 * */
function mapWebSocketError(handler) {
    return (error) => {
        handler(new HttpError(`WebSocket Error (${error?.message})`, { statusCode: getCodeFromWSError(error), data: error }));
    };
}

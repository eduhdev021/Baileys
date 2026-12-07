/**
 * Behavioral tests for the 1.5.0 API surface ported from zapo-js 1.12.2:
 * username handles, Meta-AI bots and the newsletter directory.
 * No network — every check runs against synthetic nodes / mocked sockets.
 *
 * Run: node tests/username-bots-directory-test.mjs
 */
import { createRequire } from 'node:module';
import { randomBytes } from 'node:crypto';
import {
    validateUsernameLocally, isValidUsername, isUsernameKey, normalizeUsername,
    displayUsername, splitUsernameHandle, parseUsernameHandle,
    makeUsernameSocket, USERNAME_LIMITS, USERNAME_VALIDATION_ERRORS
} from '../lib/Socket/username.js';
import {
    BOT_KNOWN_JIDS, BOT_DEFAULT_CAPABILITIES, BOT_MSG_EDIT_TYPES,
    resolveBotFbidJid, genBotMsgSecret, makeBotsSocket, BLOKS_VERSIONING_ID
} from '../lib/Socket/bots.js';
import { QueryIds, XWAPaths } from '../lib/Types/Mex.js';
import { hkdf, aesEncryptGCM } from '../lib/Utils/crypto.js';

const require = createRequire(import.meta.url);
let pass = 0, fail = 0;
const ok = (name, cond, detail = '') => {
    if (cond) { pass++; console.log(`  PASS ${name}`); }
    else { fail++; console.log(`  FAIL ${name} ${detail}`); }
};

console.log('== username: local validation (WhatsApp Web rule order) ==');
{
    ok('valid handle', validateUsernameLocally('eduh.dev21').isValid === true);
    ok('shortest valid (3 chars)', validateUsernameLocally('abc').isValid === true);
    ok('too short -> INVALID_LENGTH', validateUsernameLocally('ab').errorType === 'INVALID_LENGTH');
    ok('too long -> INVALID_LENGTH', validateUsernameLocally('a'.repeat(36)).errorType === 'INVALID_LENGTH');
    ok('uppercase allowed', validateUsernameLocally('ABCdef').isValid === true);
    ok('digits+underscore allowed', validateUsernameLocally('a_1_b').isValid === true);
    ok('emoji -> INVALID_CHARACTER', validateUsernameLocally('eduh🎉').errorType === 'INVALID_CHARACTER');
    ok('no letters -> INVALID_NO_LETTERS', validateUsernameLocally('12345').errorType === 'INVALID_NO_LETTERS');
    ok('leading dot -> INVALID_PERIODS', validateUsernameLocally('.eduh').errorType === 'INVALID_PERIODS');
    ok('trailing dot -> INVALID_PERIODS', validateUsernameLocally('eduh.').errorType === 'INVALID_PERIODS');
    ok('double dot -> INVALID_PERIODS', validateUsernameLocally('ed..uh').errorType === 'INVALID_PERIODS');
    ok('www. prefix rejected', validateUsernameLocally('www.eduh').errorType === 'INVALID_WWW_PREFIX');
    ok('.com suffix rejected', validateUsernameLocally('eduh.com').errorType === 'INVALID_DOMAIN_SUFFIX');
    ok('.xml suffix rejected', validateUsernameLocally('eduh.xml').errorType === 'INVALID_DOMAIN_SUFFIX');
    ok('reserved word whatsapp', validateUsernameLocally('mywhatsapp').errorType === 'INVALID_WORD');
    ok('reserved word facebook', validateUsernameLocally('facebookdev').errorType === 'INVALID_WORD');
    // rule order: character check fires before length
    ok('rule order: character before length', validateUsernameLocally('a!').errorType === 'INVALID_CHARACTER');
    ok('isValidUsername helper', isValidUsername('eduh') === true && isValidUsername('ed..uh') === false);
}

console.log('== username: key / handle helpers ==');
{
    ok('isUsernameKey(1234)', isUsernameKey('1234') === true);
    ok('isUsernameKey(123)', isUsernameKey('123') === false);
    ok('isUsernameKey(abcd)', isUsernameKey('abcd') === false);
    ok('normalizeUsername strips @', normalizeUsername('@eduh') === 'eduh');
    ok('normalizeUsername passthrough', normalizeUsername('eduh') === 'eduh');
    ok('displayUsername adds @', displayUsername('eduh') === '@eduh');
    ok('split @user:1234', JSON.stringify(splitUsernameHandle('@eduh.dev21:1234')) === JSON.stringify({ username: 'eduh.dev21', usernameKey: '1234' }));
    ok('split bare user', JSON.stringify(splitUsernameHandle('eduh')) === JSON.stringify({ username: 'eduh', usernameKey: null }));
    ok('parseUsernameHandle valid', parseUsernameHandle('@eduh.dev21:1234')?.usernameKey === '1234');
    ok('parseUsernameHandle invalid -> null', parseUsernameHandle('ed..uh') === null);
    ok('parseUsernameHandle bad key -> null', parseUsernameHandle('@eduh:abcd') === null);
    ok('limits exported', USERNAME_LIMITS.MIN_LENGTH === 3 && USERNAME_LIMITS.MAX_LENGTH === 35 && USERNAME_LIMITS.KEY_LENGTH === 4);
}

console.log('== username: MEX docIds registered ==');
{
    ok('QueryIds.GET_USERNAME', QueryIds.GET_USERNAME === '25347099718279209');
    ok('QueryIds.SET_USERNAME', QueryIds.SET_USERNAME === '25757341163897635');
    ok('QueryIds.SET_USERNAME_KEY', QueryIds.SET_USERNAME_KEY === '9749436995157074');
    ok('QueryIds.USERNAME_AVAILABILITY', QueryIds.USERNAME_AVAILABILITY === '26122779627399568');
    ok('XWAPaths username paths', XWAPaths.xwa2_username_get === 'xwa2_username_get' && XWAPaths.xwa2_username_set === 'xwa2_username_set');
}

console.log('== username: socket ops (mocked usync/mex) ==');
{
    const sentIQs = [];
    const mockBase = {
        query: async (node) => {
            sentIQs.push(node);
            return {
                tag: 'iq', attrs: { type: 'result' },
                content: [{ tag: 'result', attrs: {}, content: JSON.stringify({ data: { xwa2_username_get: { username_info: { username: 'eduh.dev21', state: 'ACTIVE', pin: '1234' } } } }) }]
            };
        },
        generateMessageTag: (() => { let i = 0; return () => `T${++i}`; })(),
        executeUSyncQuery: async () => ({ list: [{ id: '7771234@lid', username: 'eduh', contact: true }, { id: '123@s.whatsapp.net', username: 'eduh' }] })
    };
    const uSock = makeUsernameSocket(mockBase);
    const r = await uSock.resolveUsername('@eduh.dev21');
    ok('resolveUsername resolves to LID', r.status === 'ok' && r.jid === '7771234@lid');
    const r2 = await uSock.resolveUsername('@eduh.dev21', '1234');
    ok('resolveUsername accepts explicit key', r2.status === 'ok');
    // invalid handle throws locally before any round-trip
    let threw = false;
    try { await uSock.resolveUsername('@ed..uh'); } catch { threw = true; }
    ok('resolveUsername throws on invalid handle', threw === true);
    const got = await uSock.getUsernames(['123@s.whatsapp.net', '456@s.whatsapp.net']);
    ok('getUsernames returns jid+username list', Array.isArray(got) && got[0].jid === '7771234@lid' && got[0].username === 'eduh' && got[1].jid === '123@s.whatsapp.net');
    const own = await uSock.getOwnUsername();
    ok('getOwnUsername parses username_info', own.username === 'eduh.dev21' && own.state === 'ACTIVE' && own.pin === '1234');
    // MEX IQ wire shape: iq -> query(query_id) with JSON body
    await uSock.setUsername('eduh.dev21').catch(() => { });
    const iq = sentIQs.at(-1);
    ok('setUsername sends w:mex iq', iq.tag === 'iq' && iq.attrs.xmlns === 'w:mex' && iq.attrs.type === 'get');
    const qNode = iq.content.find((c) => c.tag === 'query');
    ok('setUsername body carries docId + variables', qNode.attrs.query_id === '25757341163897635' && JSON.parse(qNode.content.toString()).variables.input === 'eduh.dev21');
    threw = false;
    try { await uSock.setUsernameKey('12'); } catch { threw = true; }
    ok('setUsernameKey rejects short pin locally', threw === true);
}

console.log('== bots: constants and jid mapping ==');
{
    ok('META_AI_PN', BOT_KNOWN_JIDS.META_AI_PN === '13135550002@s.whatsapp.net');
    ok('META_AI_FBID', BOT_KNOWN_JIDS.META_AI_FBID === '867051314767696@bot');
    ok('resolveBotFbidJid maps PN -> FBID', resolveBotFbidJid('13135550002@s.whatsapp.net') === '867051314767696@bot');
    ok('resolveBotFbidJid passthrough @bot', resolveBotFbidJid('1807055946647696@bot') === '1807055946647696@bot');
    ok('resolveBotFbidJid null for unknown', resolveBotFbidJid('1234@s.whatsapp.net') === null);
    ok('BOT_DEFAULT_CAPABILITIES = 15 rich-response caps', Array.isArray(BOT_DEFAULT_CAPABILITIES) && BOT_DEFAULT_CAPABILITIES.length === 15);
    ok('BOT_MSG_EDIT_TYPES', BOT_MSG_EDIT_TYPES.FIRST === 'first' && BOT_MSG_EDIT_TYPES.LAST === 'last');
    ok('BLOKS_VERSIONING_ID is 64-hex', /^[0-9a-f]{64}$/.test(BLOKS_VERSIONING_ID));
}

console.log('== bots: message secret derivation (HKDF Bot Message) ==');
{
    const parentSecret = randomBytes(32);
    const sec = genBotMsgSecret(parentSecret);
    ok('genBotMsgSecret returns 32 bytes', sec.length === 32);
    // same input -> same output; different input -> different output
    ok('deterministic', genBotMsgSecret(parentSecret).equals(sec));
    ok('differs per parent secret', !genBotMsgSecret(randomBytes(32)).equals(sec));
    let threw = false;
    try { genBotMsgSecret(randomBytes(16)); } catch { threw = true; }
    ok('rejects short secret', threw === true);
}

console.log('== bots: chunk decrypt round-trip ==');
{
    // full round-trip: derive key like the lib, encrypt, decrypt via socket
    const parentSecret = randomBytes(32);
    const botMsgSecret = genBotMsgSecret(parentSecret);
    const saltId = 'salt123';
    const targetSenderJid = '867051314767696@bot';
    const authorJid = '123@s.whatsapp.net';
    const info = Buffer.from(saltId + targetSenderJid + authorJid, 'utf-8');
    const key = hkdf(botMsgSecret, 32, { info });
    const iv = randomBytes(12);
    const plaintext = Buffer.from('chunk de resposta do Meta AI', 'utf-8');
    const aad = Buffer.from(saltId + authorJid, 'utf-8');
    const encPayload = aesEncryptGCM(plaintext, key, iv, aad);
    const mockBase = {
        query: async () => ({}),
        executeUSyncQuery: async () => ({}),
        sendMessage: async () => ({})
    };
    const bSock = makeBotsSocket(mockBase);
    const out = bSock.decryptBotChunk({
        parentMessageSecret: parentSecret,
        saltId, targetSenderJid, authorJid,
        encIv: iv, encPayload
    });
    ok('decryptBotChunk round-trips plaintext', out?.toString('utf-8') === plaintext.toString('utf-8'));
    const bad = bSock.decryptBotChunk({
        parentMessageSecret: randomBytes(32), // wrong secret
        saltId, targetSenderJid, authorJid,
        encIv: iv, encPayload
    });
    ok('wrong secret -> null (no throw)', bad === null);
}

console.log('== bots: listBots wire (iq xmlns=bot v=2) ==');
{
    const sent = [];
    const mockBase = {
        query: async (node) => {
            sent.push(node);
            return {
                tag: 'iq', attrs: { type: 'result' },
                content: [{
                    tag: 'bot', attrs: {},
                    content: [
                        { tag: 'default', attrs: { jid: '13135550002@s.whatsapp.net' } },
                        {
                            tag: 'section', attrs: { name: 'meta' },
                            content: [
                                { tag: 'bot', attrs: { jid: '13135550002@s.whatsapp.net', persona_id: '1', count: '4' } },
                                { tag: 'bot', attrs: { jid: '1807055946647696@bot', persona_id: '2' } }
                            ]
                        }
                    ]
                }]
            };
        },
        executeUSyncQuery: async () => ({ list: [] }),
        sendMessage: async () => ({})
    };
    const bSock = makeBotsSocket(mockBase);
    const bots = await bSock.listBots();
    ok('listBots parses sections', bots.length === 2);
    ok('listBots marks default', bots[0].isDefault === true && bots[1].isDefault === false);
    ok('listBots derives fbidJid', bots[0].fbidJid === '13135550002@bot');
    ok('listBots keeps section+personaId', bots[0].section === 'meta' && bots[0].personaId === '1');
    ok('listBots parses count', bots[0].count === 4);
    const iq = sent[0];
    ok('listBots iq wire: get/bot/v2', iq.tag === 'iq' && iq.attrs.xmlns === 'bot' && iq.attrs.type === 'get' && iq.content[0].attrs.v === '2');
}

console.log('== bots: sendBotPrompt direct + mention paths ==');
{
    const sent = [];
    const mockBase = {
        query: async () => ({}),
        executeUSyncQuery: async () => ({}),
        sendMessage: async (to, content) => { sent.push({ to, content }); return { key: { remoteJid: to } }; }
    };
    const bSock = makeBotsSocket(mockBase);
    // direct
    await bSock.sendBotPrompt('867051314767696@bot', 'oi meta');
    const d = sent[0];
    ok('direct: goes to FBID bot jid', d.to === '867051314767696@bot');
    const mci = d.content.messageContextInfo;
    ok('direct: thread attached', !!mci?.threadId?.[0]?.threadKey?.id && mci.threadId[0].threadType === 2 /* AI_THREAD */);
    ok('direct: capabilities attached', mci?.botMetadata?.capabilityMetadata?.capabilities?.length === 15);
    ok('direct: thread default type', mci?.botMetadata?.botThreadInfo?.clientInfo?.type === 1 /* DEFAULT */);
    // direct with reused thread id
    await bSock.sendBotPrompt('867051314767696@bot', 'de novo', { aiThreadId: 'fixed-thread' });
    ok('direct: reuses aiThreadId', sent[1].content.messageContextInfo?.threadId?.[0]?.threadKey?.id === 'fixed-thread');
    // mention path
    await bSock.sendBotPrompt('120363@g.us', 'resuma isso', { botJid: '13135550002@s.whatsapp.net' });
    const m = sent[2];
    ok('mention: goes to group jid', m.to === '120363@g.us');
    ok('mention: botInvokeMessage envelope', !!m.content.botInvokeMessage);
    ok('mention: mentionedJid carries FBID', m.content.botInvokeMessage.message.contextInfo?.mentionedJid?.[0] === '867051314767696@bot');
    ok('mention: bloks rendering metadata', m.content.messageContextInfo?.botMetadata?.botRenderingConfigMetadata?.bloksVersioningId === BLOKS_VERSIONING_ID);
    ok('mention: no thread (Meta drops it otherwise)', m.content.messageContextInfo?.threadId?.length === 0);
    // mention without botJid -> throws
    let threw = false;
    try { await bSock.sendBotPrompt('120363@g.us', 'x'); } catch { threw = true; }
    ok('mention without botJid throws', threw === true);
}

console.log('== newsletter directory: docIds registered ==');
{
    ok('DIRECTORY_SEARCH', QueryIds.DIRECTORY_SEARCH === '26301059626252132');
    ok('DIRECTORY_LIST', QueryIds.DIRECTORY_LIST === '26125047313831973');
    ok('DIRECTORY_CATEGORIES_PREVIEW', QueryIds.DIRECTORY_CATEGORIES_PREVIEW === '35266481849605779');
    ok('FETCH_RECOMMENDED', QueryIds.FETCH_RECOMMENDED_NEWSLETTERS === '25806748772361516');
    ok('FETCH_SIMILAR', QueryIds.FETCH_SIMILAR_NEWSLETTERS === '26217043484590756');
    ok('FETCH_DEHYDRATED', QueryIds.FETCH_NEWSLETTER_DEHYDRATED === '26944199458535748');
    ok('IS_DOMAIN_PREVIEWABLE', QueryIds.FETCH_NEWSLETTER_IS_DOMAIN_PREVIEWABLE === '9849510985088294');
}

console.log('== newsletter directory: MEX wire (mocked result) ==');
{
    // Exercise the directory ops by mounting makeNewsletterSocket around a
    // mocked query+generateMessageTag (the same deps executeWMexQuery needs).
    const sent = [];
    const mexData = {
        xwa2_newsletter_directory_search_results: {
            newsletters: [{ id: '111@newsletter', name: 'Canal 1' }, { id: '222@newsletter', name: 'Canal 2' }],
            cursor: 'next-page-token'
        }
    };
    const mockQuery = async (node) => {
        sent.push(node);
        return {
            tag: 'iq', attrs: { type: 'result' },
            content: [{ tag: 'result', attrs: {}, content: JSON.stringify({ data: mexData }) }]
        };
    };
    // Directly drive executeWMexQuery with the newsletter directory variables,
    // replicating exactly what newsletterDirectorySearch passes down.
    const { executeWMexQuery } = await import('../lib/Socket/mex.js');
    const tag = (() => { let i = 0; return () => `T${++i}`; })();
    const data = await executeWMexQuery(
        {
            input: { search_text: 'tech', categories: ['news'], limit: 50 },
            fetch_status_metadata: false
        },
        QueryIds.DIRECTORY_SEARCH,
        XWAPaths.xwa2_newsletter_directory_search_results,
        mockQuery,
        tag
    );
    ok('search parses newsletters', data?.newsletters?.length === 2 && data.newsletters[0].id === '111@newsletter');
    ok('search returns cursor', data?.cursor === 'next-page-token');
    const iq = sent[0];
    const qNode = iq.content.find((c) => c.tag === 'query');
    const body = JSON.parse(qNode.content.toString());
    ok('search iq: correct docId', qNode.attrs.query_id === '26301059626252132');
    ok('search iq: variables shaped like zapo', body.variables.input.search_text === 'tech' && body.variables.input.limit === 50 && body.variables.fetch_status_metadata === false);
    ok('search iq: w:mex envelope', iq.tag === 'iq' && iq.attrs.xmlns === 'w:mex' && iq.attrs.type === 'get');
}

console.log('== CJS build parity ==');
{
    const cjs = require('../cjs/lib/index.js');
    ok('CJS: username fns exported', typeof cjs.validateUsernameLocally === 'function' && typeof cjs.makeUsernameSocket === 'function');
    ok('CJS: parseUsernameHandle parity', JSON.stringify(cjs.parseUsernameHandle('@eduh.dev21:1234')) === JSON.stringify(parseUsernameHandle('@eduh.dev21:1234')));
    ok('CJS: validation parity (rule order)', cjs.validateUsernameLocally('ed..uh').errorType === 'INVALID_PERIODS');
    ok('CJS: bots constants parity', cjs.BOT_KNOWN_JIDS.META_AI_FBID === BOT_KNOWN_JIDS.META_AI_FBID);
    ok('CJS: BOT_DEFAULT_CAPABILITIES parity', cjs.BOT_DEFAULT_CAPABILITIES.length === 15);
    ok('CJS: QueryIds parity', cjs.QueryIds.GET_USERNAME === QueryIds.GET_USERNAME);
    const cjsSock = cjs.makeUsernameSocket({
        query: async () => ({ tag: 'iq', attrs: { type: 'result' }, content: [] }),
        generateMessageTag: () => 'T1',
        executeUSyncQuery: async () => ({ list: [{ id: '9@lid', contact: true }] })
    });
    const rr = await cjsSock.resolveUsername('@eduh');
    ok('CJS: resolveUsername works', rr.status === 'ok' && rr.jid === '9@lid');
    ok('CJS: genBotMsgSecret parity', cjs.genBotMsgSecret(randomBytes(32)).length === 32);
}

console.log(`\n=== RESULT: ${pass} PASS, ${fail} FAIL ===`);
process.exit(fail === 0 ? 0 : 1);

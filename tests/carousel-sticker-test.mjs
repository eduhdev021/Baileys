/**
 * Automated tests: carousel / interactive messages and sticker reactions.
 * Follows the repo's self-contained test style (no network, no external
 * packages, synthetic media + mocked upload).
 *
 * Covers the reported regressions:
 *   1. "TypeError: Cannot convert undefined or null to object at Object.assign
 *      (…) at generateWAMessageContent (…)" with the official README carousel
 *      example (cards with image + body + footer + nativeFlow).
 *   2. Sticker reactions failing when media arrives as a file path string,
 *      { url: <local path> }, or an animated WebP (firstFrameLength/sidecar).
 *
 * Run: node tests/carousel-sticker-test.mjs
 * (ESM paths; the CJS build is smoke-tested at the end via require().)
 */
import { writeFileSync, rmSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

// ---- synthetic media ----
const tinyJpeg = Buffer.concat([
    Buffer.from([0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46, 0x49, 0x46, 0x00]),
    Buffer.alloc(2048, 0x7F)
]);
function staticWebP() {
    const size = 1024;
    return Buffer.concat([
        Buffer.from('RIFF'),
        (() => { const b = Buffer.alloc(4); b.writeUInt32LE(size + 4); return b; })(),
        Buffer.from('WEBP'),
        Buffer.from('VP8 '), (() => { const b = Buffer.alloc(4); b.writeUInt32LE(size); return b; })(),
        Buffer.alloc(size, 0x7F)
    ]);
}
function animatedWebP2Frames() {
    const frame = 256;
    return Buffer.concat([
        Buffer.from('RIFF'),
        (() => { const b = Buffer.alloc(4); b.writeUInt32LE(2048); return b; })(),
        Buffer.from('WEBP'),
        Buffer.from('VP8X'), (() => { const b = Buffer.alloc(4); b.writeUInt32LE(4); return b; })(),
        Buffer.from([0x02, 0, 0, 0]),
        Buffer.from('ANMF'), (() => { const b = Buffer.alloc(4); b.writeUInt32LE(frame); return b; })(),
        Buffer.alloc(frame, 0x11),
        Buffer.from('ANMF'), (() => { const b = Buffer.alloc(4); b.writeUInt32LE(frame); return b; })(),
        Buffer.alloc(frame, 0x22)
    ]);
}

const TMP = '/tmp/baileys-fix-tests';
existsSync(TMP) || (() => { })(); // no-op; files below are created explicitly
writeFileSync(`${TMP}_p1.jpg`, tinyJpeg);
writeFileSync(`${TMP}_p2.jpg`, tinyJpeg);
writeFileSync(`${TMP}_static.webp`, staticWebP());
writeFileSync(`${TMP}_anim.webp`, animatedWebP2Frames());

const fakeUpload = async () => ({
    mediaUrl: 'https://mmg.whatsapp.net/fake.img',
    directPath: '/v/t62.7118-24/fake.img'
});

let pass = 0, fail = 0;
const ok = (name, cond, detail = '') => {
    if (cond) { pass++; console.log(`  PASS ${name}`); }
    else { fail++; console.log(`  FAIL ${name} ${detail}`); }
};
const throws = async (name, fn, match) => {
    try {
        await fn();
        ok(name, false, 'did not throw');
    }
    catch (e) {
        ok(name, match ? match.test(e.message || String(e)) : true, `got: ${e.message}`);
    }
};

// =====================================================================
console.log('== Carousel (generateWAMessageContent) ==');
// =====================================================================
const { generateWAMessageContent, prepareNativeFlowButtons } = await import('../lib/Utils/messages.js');
const { proto } = await import('../WAProto/index.js');

// 1. the OFFICIAL README example, verbatim shape (image+body+footer+nativeFlow)
{
    const m = await generateWAMessageContent({
        text: 'Check our products',
        footer: 'My Store',
        cards: [
            {
                image: { url: `${TMP}_p1.jpg` },
                body: 'Great shoes',
                footer: 'R$ 299,90',
                nativeFlow: [
                    { name: 'cta_url', paramsJson: JSON.stringify({ display_text: 'Buy', url: 'https://mystore.com/1' }) }
                ]
            },
            {
                image: { url: `${TMP}_p2.jpg` },
                body: 'Blue shirt',
                footer: 'R$ 99,90',
                nativeFlow: [
                    { name: 'cta_url', paramsJson: JSON.stringify({ display_text: 'Buy', url: 'https://mystore.com/2' }) }
                ]
            }
        ]
    }, { upload: fakeUpload });
    const im = m.interactiveMessage;
    ok('README example generates interactiveMessage', !!im);
    ok('top-level body text', im.body?.text === 'Check our products');
    ok('top-level footer text', im.footer?.text === 'My Store');
    const cards = im.carouselMessage?.cards || [];
    ok('2 cards produced', cards.length === 2);
    ok('card has header (no undefined Object.assign target)', !!cards[0].header, 'header missing');
    ok('card header carries imageMessage', !!cards[0].header.imageMessage);
    ok('card header hasMediaAttachment', cards[0].header.hasMediaAttachment === true);
    ok('card body from "body" key', cards[0].body?.text === 'Great shoes');
    ok('card footer text', cards[0].footer?.text === 'R$ 299,90');
    ok('card nativeFlow button count', cards[0].nativeFlowMessage?.buttons?.length === 1);
    ok('card nativeFlow button name', cards[0].nativeFlowMessage?.buttons?.[0]?.name === 'cta_url');
    ok('nativeFlowMessage messageVersion', cards[0].nativeFlowMessage?.messageVersion === 1);
    ok('carousel messageVersion', im.carouselMessage?.messageVersion === 1);
    // proto round-trip: what encode/decode keeps is what WhatsApp actually gets
    const dec = proto.Message.decode(proto.Message.encode(proto.Message.fromObject(m)).finish());
    const rtCards = dec.interactiveMessage?.carouselMessage?.cards || [];
    ok('round-trip keeps both cards', rtCards.length === 2);
    ok('round-trip keeps header image', !!rtCards[0].header?.imageMessage);
    ok('round-trip keeps body text', rtCards[0].body?.text === 'Great shoes');
    ok('round-trip keeps button name', rtCards[0].nativeFlowMessage?.buttons?.[0]?.name === 'cta_url');
}

// 2. caption-style cards (other documented format) still work
{
    const m = await generateWAMessageContent({
        cards: [
            {
                image: { url: `${TMP}_p1.jpg` },
                caption: 'Great shoes',
                title: 'Tênis',
                subtitle: 'Edição especial',
                footer: 'R$ 299,90',
                nativeFlow: [{ name: 'cta_url', paramsJson: '{}' }]
            }
        ]
    }, { upload: fakeUpload });
    const card = m.interactiveMessage.carouselMessage.cards[0];
    ok('caption card: header.title', card.header?.title === 'Tênis');
    ok('caption card: header.subtitle', card.header?.subtitle === 'Edição especial');
    ok('caption card: body from caption', card.body?.text === 'Great shoes');
}

// 3. video and document card media
{
    const m = await generateWAMessageContent({
        cards: [{ video: { url: `${TMP}_p1.jpg` }, body: 'Clip' }]
    }, { upload: fakeUpload });
    const card = m.interactiveMessage.carouselMessage.cards[0];
    ok('video card: header.videoMessage', !!card.header?.videoMessage, 'videoMessage missing');
}
{
    // document cards: pass a real detectable file (JPEG) — mimetype detection
    // runs on the original file, so anything detectFileType can read works
    const m = await generateWAMessageContent({
        cards: [{ document: { url: `${TMP}_p1.jpg` }, body: 'Doc' }]
    }, { upload: fakeUpload });
    const card = m.interactiveMessage.carouselMessage.cards[0];
    ok('document card: header.documentMessage', !!card.header?.documentMessage, 'documentMessage missing');
}

// 4. card without nativeFlow — no crash, no bogus "card as buttons" passthrough
{
    const m = await generateWAMessageContent({
        cards: [{ image: { url: `${TMP}_p1.jpg` }, body: 'No buttons here' }]
    }, { upload: fakeUpload });
    const card = m.interactiveMessage.carouselMessage.cards[0];
    ok('no-nativeFlow card: buttons array empty', Array.isArray(card.nativeFlowMessage?.buttons)
        && card.nativeFlowMessage.buttons.length === 0, `got ${JSON.stringify(card.nativeFlowMessage?.buttons)}`);
    ok('no-nativeFlow card: body kept', card.body?.text === 'No buttons here');
}

// 5. error paths are HttpErrors, not TypeError crashes
await throws('empty cards array → HttpError', () => generateWAMessageContent({ cards: [] }, { upload: fakeUpload }), /cards/);
await throws('cards not array → HttpError', () => generateWAMessageContent({ cards: 'nope' }, { upload: fakeUpload }), /cards/);
await throws('>10 cards → HttpError', () => generateWAMessageContent({
    cards: Array.from({ length: 11 }, () => ({ image: { url: `${TMP}_p1.jpg` }, body: 'x' }))
}, { upload: fakeUpload }), /maximum of 10/);
await throws('non-media card → HttpError', () => generateWAMessageContent({ cards: [{ body: 'no media' }] }, { upload: fakeUpload }), /Invalid media type for carousel card/);
await throws('missing file → clear error (no silent empty header)', () => generateWAMessageContent({
    cards: [{ image: { url: './does-not-exist.jpg' }, body: 'x' }]
}, { upload: fakeUpload }), /Failed to prepare media/);

// 6. prepareNativeFlowButtons defensive behavior
{
    const r1 = prepareNativeFlowButtons({ nativeFlow: [{ name: 'cta_url', paramsJson: '{}' }] });
    ok('nativeFlow array → buttons built', r1.buttons.length === 1);
    const r2 = prepareNativeFlowButtons({ nativeFlow: { buttons: [{ name: 'cta_copy', paramsJson: '{}' }] } });
    ok('nativeFlow {buttons} object → buttons built', r2.buttons.length === 1);
    const r3 = prepareNativeFlowButtons({});
    ok('missing nativeFlow → empty buttons, no crash', Array.isArray(r3.buttons) && r3.buttons.length === 0);
    const r4 = prepareNativeFlowButtons(null);
    ok('null message → empty buttons, no crash', Array.isArray(r4.buttons) && r4.buttons.length === 0);
    const r5 = prepareNativeFlowButtons(undefined);
    ok('undefined message → empty buttons, no crash', Array.isArray(r5.buttons) && r5.buttons.length === 0);
    const r6 = prepareNativeFlowButtons({ nativeFlow: null });
    ok('null nativeFlow → empty buttons, no crash', Array.isArray(r6.buttons) && r6.buttons.length === 0);
}

// =====================================================================
console.log('== NativeFlow / interactive (non-carousel) ==');
// =====================================================================
{
    const m = await generateWAMessageContent({
        image: { url: `${TMP}_p1.jpg` },
        caption: 'Interactive!',
        nativeFlow: [{ name: 'cta_url', paramsJson: '{}' }]
    }, { upload: fakeUpload });
    const im = m.interactiveMessage;
    ok('nativeFlow+caption → header present', !!im.header, 'header missing');
    ok('nativeFlow+caption → header.imageMessage', !!im.header?.imageMessage);
    ok('nativeFlow+caption → body.text', im.body?.text === 'Interactive!');
}
{
    // nativeFlow + text (no media): must not throw "Invalid media type"
    const m = await generateWAMessageContent({
        text: 'Pick one',
        nativeFlow: [{ name: 'quick_reply', paramsJson: '{}' }]
    }, { upload: fakeUpload });
    const im = m.interactiveMessage;
    ok('nativeFlow+text → interactiveMessage', !!im?.nativeFlowMessage);
    ok('nativeFlow+text → body.text', im.body?.text === 'Pick one');
    ok('nativeFlow+text → buttons 1', im.nativeFlowMessage?.buttons?.length === 1);
}

// =====================================================================
console.log('== Sticker reactions ==');
// =====================================================================
const {
    prepareStickerMessage, sendStickerReaction, extractFirstFrameLength, resolveParentKey
} = await import('../lib/Utils/sticker-reaction.js');

// input formats
{
    const n1 = await prepareStickerMessage(Buffer.from(staticWebP()), { upload: fakeUpload });
    ok('Buffer → stickerMessage.url', !!n1.url && n1.mimetype === 'image/webp');
    const n2 = await prepareStickerMessage(`${TMP}_static.webp`, { upload: fakeUpload });
    ok('file path string → stickerMessage.url', !!n2.url, 'used to crash: "in" on string');
    const n3 = await prepareStickerMessage({ url: `${TMP}_static.webp` }, { upload: fakeUpload });
    ok('{url: path} → stickerMessage.url', !!n3.url, 'used to crash: fetch on local path');
    const n4 = await prepareStickerMessage({
        fileSha256: Buffer.alloc(32, 1), mediaKey: Buffer.alloc(32, 2),
        url: 'https://mmg.whatsapp.net/x.webp', directPath: '/v/x.webp'
    }, { upload: fakeUpload });
    ok('uploaded node reused', n4.url === 'https://mmg.whatsapp.net/x.webp' && n4.width === 64);
}
for (const bad of [null, undefined, 42, {}, { nope: 1 }]) {
    await throws(`invalid source ${JSON.stringify(String(bad))} → HttpError`, () => prepareStickerMessage(bad, { upload: fakeUpload }), /Invalid sticker source/);
}
await throws('missing path → HttpError 404', () => prepareStickerMessage('/no/such/file.webp', { upload: fakeUpload }), /not found/);
await throws('missing {url} path → HttpError 404', () => prepareStickerMessage({ url: '/no/such/file.webp' }, { upload: fakeUpload }), /not found/);

// animated stickers
{
    const anim = animatedWebP2Frames();
    ok('extractFirstFrameLength = first ANMF end (288)', extractFirstFrameLength(anim) === 288, `got ${extractFirstFrameLength(anim)}`);
    ok('static → null', extractFirstFrameLength(staticWebP()) === null);
    const node = await prepareStickerMessage(anim, { upload: fakeUpload });
    ok('animated → isAnimated true', node.isAnimated === true);
    ok('animated → firstFrameLength set', node.firstFrameLength === 288, `got ${node.firstFrameLength}`);
    ok('animated → firstFrameSidecar 10 bytes', node.firstFrameSidecar?.length === 10, `got ${node.firstFrameSidecar?.length}`);
    // fields must survive the proto round-trip (what relayMessage encodes)
    const dec = proto.Message.decode(proto.Message.encode(proto.Message.fromObject({
        stickerMessage: node
    })).finish());
    ok('round-trip keeps firstFrameLength', dec.stickerMessage?.firstFrameLength === 288);
    ok('round-trip keeps firstFrameSidecar', dec.stickerMessage?.firstFrameSidecar?.length === 10);
}

// resolveParentKey + sendStickerReaction with a mocked sock
{
    const pk = resolveParentKey('123@s.whatsapp.net', { id: 'A1', remoteJid: '123@s.whatsapp.net', fromMe: false });
    ok('resolveParentKey basic', pk.id === 'A1' && pk.fromMe === false);
    const relays = [];
    const sock = {
        user: { id: '5511@s.whatsapp.net' },
        waUploadToServer: fakeUpload,
        relayMessage: async (jid, message, opts) => { relays.push({ jid, message, opts }); return 'ok'; }
    };
    const results = await sendStickerReaction(sock, '123@s.whatsapp.net',
        { id: 'MSG-1', remoteJid: '123@s.whatsapp.net', fromMe: false },
        Buffer.from(staticWebP()), { count: 2, delayMs: 1 });
    ok('2 relays for count=2', relays.length === 2 && results.length === 2);
    const first = relays[0].message;
    const assoc = first.messageContextInfo?.messageAssociation;
    ok('associationType STICKER_ANNOTATION (11)', assoc?.associationType === 11, `got ${assoc?.associationType}`);
    ok('parentMessageKey.id', assoc?.parentMessageKey?.id === 'MSG-1');
    ok('child sticker url present', !!first.associatedChildMessage?.message?.stickerMessage?.url);
    ok('messageSecret 32 bytes', first.messageContextInfo?.messageSecret?.length === 32);
    await throws('target without id → HttpError', () => sendStickerReaction(sock, '123@s.whatsapp.net', {}, Buffer.from(staticWebP())), /target message id/);
}

// =====================================================================
console.log('== CJS build smoke test ==');
// =====================================================================
{
    const cjsMessages = require('../cjs/lib/Utils/messages.js');
    const cjsSticker = require('../cjs/lib/Utils/sticker-reaction.js');
    const m = await cjsMessages.generateWAMessageContent({
        text: 'Check our products', footer: 'My Store',
        cards: [{ image: { url: `${TMP}_p1.jpg` }, body: 'Great shoes', footer: 'R$ 299,90',
            nativeFlow: [{ name: 'cta_url', paramsJson: '{}' }] }]
    }, { upload: fakeUpload });
    const card = m.interactiveMessage.carouselMessage.cards[0];
    ok('CJS: README carousel works', !!card.header?.imageMessage && card.body?.text === 'Great shoes');
    const node = await cjsSticker.prepareStickerMessage(animatedWebP2Frames(), { upload: fakeUpload });
    ok('CJS: animated sticker ffl+sidecar', node.firstFrameLength === 288 && node.firstFrameSidecar?.length === 10);
    const node2 = await cjsSticker.prepareStickerMessage(`${TMP}_static.webp`, { upload: fakeUpload });
    ok('CJS: path-string sticker works', !!node2.url);
}

// =====================================================================
console.log('== Regression hardening (v1.2.2 bugs) ==');
// =====================================================================
{
    // invoice token must be a real message id, not serialized function source
    const { generateWAMessageContent: g, generateForwardMessageContent: fwdContent } = await import('../lib/Utils/messages.js');
    const r = await g({ invoiceNote: 'order note', image: { url: `${TMP}_p1.jpg` } }, { upload: fakeUpload });
    const token = r.invoiceMessage?.token;
    ok('invoice token is a real id (3EB0…)', typeof token === 'string' && /^3EB0/.test(token), `got ${typeof token}`);
    // forward of empty/partial content: clear HttpError, no TypeError
    await throws('forward of empty content → HttpError',
        () => fwdContent({ key: { remoteJid: 'x' }, message: {} }, false),
        /no forwardable content/);
    const fwd = fwdContent({ key: { remoteJid: 'x', fromMe: false }, message: { conversation: 'oi' } }, false);
    ok('forward keeps conversation → extendedTextMessage', fwd.extendedTextMessage?.text === 'oi'
        && fwd.extendedTextMessage?.contextInfo?.isForwarded === true);
    // extensionForMediaMessage: valid → ext, empty → clear HttpError
    const media = await import('../lib/Utils/messages-media.js');
    ok('extensionForMediaMessage(image/jpeg) → jpeg', media.extensionForMediaMessage({ imageMessage: { mimetype: 'image/jpeg' } }) === 'jpeg');
    await throws('extensionForMediaMessage({}) → HttpError', () => media.extensionForMediaMessage({}), /no media content/);
    // audio-sticker sidecar: hkdfSync must yield Buffer (no silent catch)
    // — verified indirectly through the animated sticker sidecar already
    // being non-null in the sticker section (same hkdf code shape).

    // CJS twins for the same regressions
    const cg = require('../cjs/lib/Utils/messages.js');
    const cr = await cg.generateWAMessageContent({ invoiceNote: 'order note', image: { url: `${TMP}_p1.jpg` } }, { upload: fakeUpload });
    ok('CJS: invoice token is a real id', /^3EB0/.test(String(cr.invoiceMessage?.token)));
    const cMedia = require('../cjs/lib/Utils/messages-media.js');
    ok('CJS: extensionForMediaMessage jpeg', cMedia.extensionForMediaMessage({ imageMessage: { mimetype: 'image/jpeg' } }) === 'jpeg');
    let cjsForwardErr = null;
    try { cg.generateForwardMessageContent({ key: { remoteJid: 'x' }, message: {} }, false); }
    catch (e) { cjsForwardErr = e; }
    ok('CJS: forward of empty content → HttpError', /no forwardable content/.test(cjsForwardErr?.message || ''));
}

// =====================================================================
console.log('== Sticker pack (README format) & audio sticker (native fields) ==');
// =====================================================================
{
    const packWebP = () => {
        const size = 1024;
        return Buffer.concat([
            Buffer.from('RIFF'), (() => { const b = Buffer.alloc(4); b.writeUInt32LE(size + 4); return b; })(),
            Buffer.from('WEBP'),
            Buffer.from('VP8 '), (() => { const b = Buffer.alloc(4); b.writeUInt32LE(size); return b; })(),
            Buffer.alloc(size, 0x7F)
        ]);
    };
    const webp = packWebP();
    // 1) README format { sticker, emoji } — used to crash ("Invalid media input")
    const packMsg = await generateWAMessageContent({
        stickers: [{ sticker: webp, emoji: '😎' }, { data: webp, emojis: ['🎉'] }],
        cover: webp,
        name: 'My Pack', publisher: 'My Bot', description: 'Stickers made by my bot'
    }, { upload: fakeUpload });
    const sp = packMsg.stickerPackMessage;
    ok('pack README format: stickerPackMessage', !!sp);
    ok('pack README format: 2 stickers', sp?.stickers?.length === 2);
    ok('pack README format: emojis preservados', sp?.stickers?.[0]?.emojis?.[0] === '😎' && sp?.stickers?.[1]?.emojis?.[0] === '🎉');
    ok('pack README format: trayIcon + directPath', !!sp?.trayIconFileName && !!sp?.directPath);
    // proto round-trip of the whole pack
    const rt = proto.Message.decode(proto.Message.encode(proto.Message.fromObject(packMsg)).finish());
    ok('pack round-trip: 2 stickers', rt.stickerPackMessage?.stickers?.length === 2);
    ok('pack round-trip: emojis', rt.stickerPackMessage?.stickers?.[0]?.emojis?.[0] === '😎');
    // 2) per-item guard
    await throws('pack item sem mídia → HttpError claro', () => generateWAMessageContent({
        stickers: [{ emoji: 'x' }], cover: webp
    }, { upload: fakeUpload }), /is missing its media/);
    await throws('pack vazio → HttpError', () => generateWAMessageContent({ stickers: [], cover: webp }, { upload: fakeUpload }), /at least one/);
    await throws('pack sem cover → HttpError', () => generateWAMessageContent({ stickers: [{ sticker: webp }] }, { upload: fakeUpload }), /must contain a cover/);
    await throws('pack > 60 stickers → HttpError', () => generateWAMessageContent({
        stickers: Array.from({ length: 61 }, () => ({ sticker: webp })), cover: webp
    }, { upload: fakeUpload }), /maximum limit of 60/);
    // 3) pack to a channel (@newsletter) — newsletter upload path
    const uploadsChannel = [];
    const chanUpload = async (fp, { mediaType } = {}) => { uploadsChannel.push(mediaType); return { mediaUrl: 'https://mmg.whatsapp.net/f', directPath: '/v/f' }; };
    const chanPack = await generateWAMessageContent({
        stickers: [{ sticker: webp, emoji: '😎' }], cover: webp, name: 'Canal Pack'
    }, { upload: chanUpload, jid: '120363025857034293@newsletter' });
    ok('pack p/ canal: stickerPackMessage', !!chanPack.stickerPackMessage);
    ok('pack p/ canal: upload sticker-pack', uploadsChannel.includes('sticker-pack'));
    // 4) audio sticker with NATIVE fields (26/134) + round-trip + legacy compat
    const { buildAudioStickerPayload, isAudioSticker } = await import('../lib/Utils/audio-sticker.js');
    const payload = buildAudioStickerPayload(
        { url: 'https://mmg.whatsapp.net/s.webp', directPath: '/v/s.webp', mediaKey: Buffer.alloc(32, 1), mimetype: 'image/webp', width: 512, height: 512, fileLength: 2048, stickerSentTs: Date.now() },
        { url: 'https://mmg.whatsapp.net/a.ogg', directPath: '/v/a.ogg', mediaKey: Buffer.alloc(32, 2), mimetype: 'audio/ogg; codecs=opus', fileLength: 4096, seconds: 4 }
    );
    const inner = payload.audioStickerMessage?.message?.stickerMessage;
    ok('audioSticker: campo 26 nativo com áudio', !!inner?.audioMessage?.url);
    ok('audioSticker: messageSecret 32B', payload.messageContextInfo?.messageSecret?.length === 32);
    const dec = proto.Message.decode(proto.Message.encode(proto.Message.fromObject(payload)).finish());
    const decInner = dec.audioStickerMessage?.message?.stickerMessage;
    ok('audioSticker round-trip: áudio legível', decInner?.audioMessage?.url === 'https://mmg.whatsapp.net/a.ogg');
    ok('audioSticker round-trip: sticker url', decInner?.url === 'https://mmg.whatsapp.net/s.webp');
    ok('isAudioSticker detecta', isAudioSticker(payload));
    ok('isAudioSticker sticker simples = false', !isAudioSticker({ stickerMessage: { url: 'x' } }));
    // wire bytes: field 134 tag 0xB2 0x08; field 26 tag 0xD2 0x01
    const msgBytes = proto.Message.encode(proto.Message.fromObject({ audioStickerMessage: payload.audioStickerMessage })).finish();
    ok('wire: tag campo 134 (0xB2 0x08)', msgBytes.some((_, i) => msgBytes[i] === 0xB2 && msgBytes[i + 1] === 0x08));
    const smBytes = proto.Message.StickerMessage.encode(proto.Message.StickerMessage.fromObject(inner)).finish();
    ok('wire: tag campo 26 (0xD2 0x01)', smBytes.some((_, i) => smBytes[i] === 0xD2 && smBytes[i + 1] === 0x01));
    // 5) CJS twins
    const cg2 = require('../cjs/lib/Utils/messages.js');
    const cjsPack = await cg2.generateWAMessageContent({
        stickers: [{ sticker: webp, emoji: 'C' }], cover: webp
    }, { upload: fakeUpload });
    ok('CJS: pack README format', cjsPack.stickerPackMessage?.stickers?.length === 1);
    const { buildAudioStickerPayload: cjsBuild } = require('../cjs/lib/Utils/audio-sticker.js');
    const cjsPayload = cjsBuild(
        { url: 'https://x/s.webp', mediaKey: Buffer.alloc(32, 1) },
        { url: 'https://x/a.ogg', mediaKey: Buffer.alloc(32, 2), mimetype: 'audio/ogg; codecs=opus', seconds: 4 }
    );
    const cjsDec = proto.Message.decode(proto.Message.encode(proto.Message.fromObject(cjsPayload)).finish());
    ok('CJS: audioSticker nativo round-trip', cjsDec.audioStickerMessage?.message?.stickerMessage?.audioMessage?.url === 'https://x/a.ogg');
}

// cleanup
for (const f of [`${TMP}_p1.jpg`, `${TMP}_p2.jpg`, `${TMP}_static.webp`, `${TMP}_anim.webp`]) {
    try { rmSync(f); } catch { }
}

console.log(`\n${pass} pass, ${fail} fail${fail ? '' : ' — all green'}`);
process.exit(fail ? 1 : 0);

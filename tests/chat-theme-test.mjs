import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import * as baileysEsm from '../lib/index.js';

const require = createRequire(import.meta.url);
const baileysCjs = require('../cjs/lib/index.js');

for (const [label, mod] of [['ESM', baileysEsm], ['CJS', baileysCjs]]) {
    assert.ok(Array.isArray(mod.CHAT_THEMES) && mod.CHAT_THEMES.length === 9, `${label}: 9 verified official CHAT_THEMES exported`);
    assert.ok(mod.CHAT_THEME_PRESETS?.CYBERPUNK, `${label}: CHAT_THEME_PRESETS exported`);
    assert.ok(mod.ANIMATED_WALLPAPERS?.AURORA, `${label}: ANIMATED_WALLPAPERS exported`);
    assert.equal(mod.MEDIA_PATH_MAP['chat-wallpaper-image'], '/mms/chat-wallpaper-image', `${label}: MEDIA_PATH_MAP has chat-wallpaper-image`);
    assert.equal(mod.MEDIA_HKDF_KEY_MAPPING['chat-wallpaper-image'], 'Chat Wallpaper', `${label}: MEDIA_HKDF_KEY_MAPPING has Chat Wallpaper`);
    assert.equal(mod.hexToArgb('#128C7E'), 0xFF128C7E >>> 0, `${label}: hexToArgb 6-digit`);
    assert.equal(mod.argbToHex(0xFF128C7E), '#FF128C7E', `${label}: argbToHex`);
    assert.equal(typeof mod.getAudioDuration, 'function', `${label}: 1.1.12 getAudioDuration preserved`);
    assert.equal(typeof mod.getAudioWaveform, 'function', `${label}: 1.1.12 getAudioWaveform preserved`);

    // 1. Official colorSchemeId via generateWAMessageContent (no clearTheme=false or defaultWallpaper)
    const msgOfficial = await mod.generateWAMessageContent(
        { chatTheme: 'Royal-Blue@Minimal' },
        { upload: async () => ({ directPath: '/v/test' }) }
    );
    assert.equal(msgOfficial.protocolMessage.type, mod.proto.Message.ProtocolMessage.Type.CHAT_THEME_SETTING);
    assert.equal(msgOfficial.protocolMessage.chatThemeSetting.colorSchemeId, 'Royal-Blue@Minimal');
    assert.equal(msgOfficial.protocolMessage.chatThemeSetting.defaultWallpaper ?? null, null);
    assert.equal(Object.prototype.hasOwnProperty.call(msgOfficial.protocolMessage.chatThemeSetting, 'clearTheme'), false);
    assert.equal(mod.isChatThemeMessage({ message: msgOfficial }), true);

    // 2. Animated wallpaper via generateWAMessageContent
    const msgAnim = await mod.generateWAMessageContent(
        {
            chatTheme: {
                colorSchemeId: 'Royal-Blue@Tonal',
                animatedWallpaper: { id: 'AURORA', dimLevel: 25 }
            }
        },
        { upload: async () => ({ directPath: '/v/test' }) }
    );
    assert.equal(msgAnim.protocolMessage.chatThemeSetting.animatedWallpaper.animatedWallpaperId, 'wallpaper-1');
    assert.ok(Math.abs(msgAnim.protocolMessage.chatThemeSetting.animatedWallpaper.dimLevel - 0.25) < 1e-5);

    // 3. Custom HEX solid color + doodle colors
    const msgSolid = await mod.generateWAMessageContent(
        {
            chatTheme: {
                colorSchemeId: 'Emerald@Minimal',
                solidColor: {
                    colorLight: '#10B981',
                    colorDark: '#064E3B',
                    doodleColorLight: '#6EE7B7',
                    doodleColorDark: '#047857',
                    isDoodleEnabled: true
                }
            }
        },
        { upload: async () => ({ directPath: '/v/test' }) }
    );
    assert.equal(msgSolid.protocolMessage.chatThemeSetting.solidColor.backgroundLightArgb, 0xFF10B981 >>> 0);
    assert.equal(msgSolid.protocolMessage.chatThemeSetting.solidColor.backgroundDarkArgb, 0xFF064E3B >>> 0);
    assert.equal(msgSolid.protocolMessage.chatThemeSetting.solidColor.doodleLightArgb, 0xFF6EE7B7 >>> 0);

    // 4. Custom image wallpaper encryption + upload via generateWAMessageContent
    let uploadedMediaType = null;
    const fakeJpg = Buffer.from([0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46, 0x49, 0x46, 0x00, 0x01, 0xFF, 0xD9]);
    const msgCustomImg = await mod.generateWAMessageContent(
        {
            chatTheme: {
                colorSchemeId: 'Pink@Minimal',
                image: fakeJpg,
                dimLevel: 0.15
            }
        },
        {
            upload: async (_path, opts) => {
                uploadedMediaType = opts.mediaType;
                return { directPath: '/v/t62.7118-24/wallpaper_enc.enc' };
            }
        }
    );
    assert.equal(uploadedMediaType, 'chat-wallpaper-image', `${label}: encrypted with chat-wallpaper-image`);
    assert.equal(msgCustomImg.protocolMessage.chatThemeSetting.customImage.directPath, '/v/t62.7118-24/wallpaper_enc.enc');
    assert.equal(msgCustomImg.protocolMessage.chatThemeSetting.customImage.mediaKey.length, 32);

    // 5. Clear theme & sendChatTheme relay verification
    let relayed = null;
    const mockSock = {
        user: { id: '5511999999999:1@s.whatsapp.net' },
        waUploadToServer: async () => ({ directPath: '/v/t62/custom.enc' }),
        relayMessage: async (jid, message, opts) => {
            relayed = { jid, message, opts };
        }
    };
    await mod.setAnimatedWallpaper(mockSock, '120363000000000000@g.us', 'COSMOS', { colorSchemeId: 'Tyrian-Purple@Minimal' });
    assert.equal(relayed.jid, '120363000000000000@g.us');
    assert.equal(relayed.opts.additionalAttributes.type, 'media', `${label}: sets stanza type="media"`);
    assert.equal(relayed.message.protocolMessage.chatThemeSetting.animatedWallpaper.animatedWallpaperId, 'wallpaper-4');

    await mod.clearChatTheme(mockSock, '5511888888888@s.whatsapp.net');
    assert.equal(relayed.message.protocolMessage.chatThemeSetting.clearTheme, true);

    // 6. Full WAProto binary encode/decode round-trip
    const encoded = mod.proto.Message.encode(msgCustomImg).finish();
    const decoded = mod.proto.Message.decode(encoded);
    assert.equal(decoded.protocolMessage.chatThemeSetting.customImage.directPath, '/v/t62.7118-24/wallpaper_enc.enc');
    console.log(`✓ ${label} chat-theme suite passed!`);
}

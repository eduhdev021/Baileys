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
var chat_theme_exports = {};
__export(chat_theme_exports, {
  ANIMATED_WALLPAPERS: () => ANIMATED_WALLPAPERS,
  CHAT_THEMES: () => CHAT_THEMES,
  CHAT_THEME_PRESETS: () => CHAT_THEME_PRESETS,
  STOCK_WALLPAPERS: () => STOCK_WALLPAPERS,
  argbToHex: () => argbToHex,
  buildChatThemeMessage: () => buildChatThemeMessage,
  clearChatTheme: () => clearChatTheme,
  extractChatThemeSetting: () => extractChatThemeSetting,
  formatChatThemeProtocolMessage: () => formatChatThemeProtocolMessage,
  hexToArgb: () => hexToArgb,
  isChatThemeMessage: () => isChatThemeMessage,
  resetGroupWallpaper: () => resetGroupWallpaper,
  resolveChatThemeSetting: () => resolveChatThemeSetting,
  sendChatTheme: () => sendChatTheme,
  setAnimatedWallpaper: () => setAnimatedWallpaper,
  setChatTheme: () => setChatTheme,
  setChatThemeColor: () => setChatThemeColor,
  setChatWallpaper: () => setChatWallpaper,
  setGroupWallpaper: () => setGroupWallpaper,
  uploadChatWallpaper: () => uploadChatWallpaper
});
module.exports = __toCommonJS(chat_theme_exports);
var import_promises = require("node:fs/promises");
var import_WAProto = require("../../WAProto/index.js");
var import_generics = require("./generics.js");
var import_messages_media = require("./messages-media.js");





/**
 * Official WhatsApp chat theme colorSchemeId values (Minimal & Tonal variants).
 */
const CHAT_THEMES = [
    'Default-Blue@Minimal',
    'Default-Blue@Tonal@Minimal',
    'Default-Blue@Tonal',
    'Emerald@Minimal',
    'Emerald@Tonal@Minimal',
    'Emerald@Tonal',
    'Pink@Minimal',
    'Pink@Tonal',
    'Red@Minimal',
    'Red@Tonal',
    'Royal-Blue@Minimal',
    'Royal-Blue@Tonal',
    'Tyrian-Purple@Minimal',
    'Tyrian-Purple@Tonal',
    'WhatsApp-Green@Minimal',
    'WhatsApp-Green@Tonal'
];

/**
 * Built-in WhatsApp animated wallpaper identifiers and presets.
 */
const ANIMATED_WALLPAPERS = {
    WALLPAPER_1: { id: 'wallpaper-1', animatedWallpaperId: 'wallpaper-1', name: 'Aurora Boreal', defaultDimLevel: 0.15 },
    WALLPAPER_2: { id: 'wallpaper-2', animatedWallpaperId: 'wallpaper-2', name: 'Ondas Oceânicas', defaultDimLevel: 0.2 },
    WALLPAPER_3: { id: 'wallpaper-3', animatedWallpaperId: 'wallpaper-3', name: 'Brilho Estelar', defaultDimLevel: 0.15 },
    WALLPAPER_4: { id: 'wallpaper-4', animatedWallpaperId: 'wallpaper-4', name: 'Cosmos Profundo', defaultDimLevel: 0.25 },
    WALLPAPER_5: { id: 'wallpaper-5', animatedWallpaperId: 'wallpaper-5', name: 'Pétalas Sakura', defaultDimLevel: 0.1 },
    WALLPAPER_6: { id: 'wallpaper-6', animatedWallpaperId: 'wallpaper-6', name: 'Pulso Neon', defaultDimLevel: 0.2 },
    WALLPAPER_7: { id: 'wallpaper-7', animatedWallpaperId: 'wallpaper-7', name: 'Pôr do Sol Dourado', defaultDimLevel: 0.15 },
    WALLPAPER_8: { id: 'wallpaper-8', animatedWallpaperId: 'wallpaper-8', name: 'Neblina Esmeralda', defaultDimLevel: 0.2 },
    AURORA: { id: 'wallpaper-1', animatedWallpaperId: 'wallpaper-1', name: 'Aurora Boreal', defaultDimLevel: 0.15 },
    OCEAN_WAVE: { id: 'wallpaper-2', animatedWallpaperId: 'wallpaper-2', name: 'Ondas Oceânicas', defaultDimLevel: 0.2 },
    SPARKLE: { id: 'wallpaper-3', animatedWallpaperId: 'wallpaper-3', name: 'Brilho Estelar', defaultDimLevel: 0.15 },
    COSMOS: { id: 'wallpaper-4', animatedWallpaperId: 'wallpaper-4', name: 'Cosmos Profundo', defaultDimLevel: 0.25 },
    SAKURA_PETALS: { id: 'wallpaper-5', animatedWallpaperId: 'wallpaper-5', name: 'Pétalas Sakura', defaultDimLevel: 0.1 },
    NEON_PULSE: { id: 'wallpaper-6', animatedWallpaperId: 'wallpaper-6', name: 'Pulso Neon', defaultDimLevel: 0.2 },
    SUNSET_GLOW: { id: 'wallpaper-7', animatedWallpaperId: 'wallpaper-7', name: 'Pôr do Sol Dourado', defaultDimLevel: 0.15 },
    EMERALD_MIST: { id: 'wallpaper-8', animatedWallpaperId: 'wallpaper-8', name: 'Neblina Esmeralda', defaultDimLevel: 0.2 }
};

/**
 * Built-in WhatsApp stock wallpaper identifiers.
 */
const STOCK_WALLPAPERS = [
    'wallpaper_1',
    'wallpaper_2',
    'wallpaper_3',
    'wallpaper_4',
    'wallpaper_5',
    'wallpaper_6'
];

/**
 * Rich preset catalog combining official colorSchemeId schemes and solid ARGB palettes.
 */
const CHAT_THEME_PRESETS = {
    DEFAULT: {
        id: 'DEFAULT',
        name: 'Padrão WhatsApp',
        colorSchemeId: 'WhatsApp-Green@Minimal',
        lightArgb: 0xFFEFEAE2,
        darkArgb: 0xFF0B141A,
        doodleLightArgb: 0xFFD9D2C5,
        doodleDarkArgb: 0xFF182229,
        isDoodleEnabled: true
    },
    WHATSAPP_GREEN: {
        id: 'WHATSAPP_GREEN',
        name: 'Verde WhatsApp',
        colorSchemeId: 'WhatsApp-Green@Minimal',
        lightArgb: 0xFFDCF8C6,
        darkArgb: 0xFF075E54,
        doodleLightArgb: 0xFFB8E994,
        doodleDarkArgb: 0xFF128C7E,
        isDoodleEnabled: true
    },
    EMERALD: {
        id: 'EMERALD',
        name: 'Esmeralda',
        colorSchemeId: 'Emerald@Minimal',
        lightArgb: 0xFF10B981,
        darkArgb: 0xFF064E3B,
        doodleLightArgb: 0xFF6EE7B7,
        doodleDarkArgb: 0xFF047857,
        isDoodleEnabled: true
    },
    EMERALD_TONAL: {
        id: 'EMERALD_TONAL',
        name: 'Esmeralda Tonal',
        colorSchemeId: 'Emerald@Tonal@Minimal',
        lightArgb: 0xFFD1FAE5,
        darkArgb: 0xFF065F46,
        doodleLightArgb: 0xFFA7F3D0,
        doodleDarkArgb: 0xFF047857,
        isDoodleEnabled: true
    },
    DEFAULT_BLUE: {
        id: 'DEFAULT_BLUE',
        name: 'Azul Clássico',
        colorSchemeId: 'Default-Blue@Minimal',
        lightArgb: 0xFF3B82F6,
        darkArgb: 0xFF1E3A8A,
        doodleLightArgb: 0xFF93C5FD,
        doodleDarkArgb: 0xFF1D4ED8,
        isDoodleEnabled: true
    },
    DEFAULT_BLUE_TONAL: {
        id: 'DEFAULT_BLUE_TONAL',
        name: 'Azul Tonal',
        colorSchemeId: 'Default-Blue@Tonal@Minimal',
        lightArgb: 0xFFDBEAFE,
        darkArgb: 0xFF1E40AF,
        doodleLightArgb: 0xFFBFDBFE,
        doodleDarkArgb: 0xFF2563EB,
        isDoodleEnabled: true
    },
    ROYAL_BLUE: {
        id: 'ROYAL_BLUE',
        name: 'Azul Royal',
        colorSchemeId: 'Royal-Blue@Minimal',
        lightArgb: 0xFF2563EB,
        darkArgb: 0xFF172554,
        doodleLightArgb: 0xFF60A5FA,
        doodleDarkArgb: 0xFF1E3A8A,
        isDoodleEnabled: true
    },
    TYRIAN_PURPLE: {
        id: 'TYRIAN_PURPLE',
        name: 'Roxo Imperial',
        colorSchemeId: 'Tyrian-Purple@Minimal',
        lightArgb: 0xFF9333EA,
        darkArgb: 0xFF3B0764,
        doodleLightArgb: 0xFFD8B4FE,
        doodleDarkArgb: 0xFF6B21A8,
        isDoodleEnabled: true
    },
    PINK: {
        id: 'PINK',
        name: 'Rosa Vibrante',
        colorSchemeId: 'Pink@Minimal',
        lightArgb: 0xFFEC4899,
        darkArgb: 0xFF831843,
        doodleLightArgb: 0xFFF9A8D4,
        doodleDarkArgb: 0xFF9D174D,
        isDoodleEnabled: true
    },
    RED: {
        id: 'RED',
        name: 'Vermelho Intenso',
        colorSchemeId: 'Red@Minimal',
        lightArgb: 0xFFEF4444,
        darkArgb: 0xFF7F1D1D,
        doodleLightArgb: 0xFFFCA5A5,
        doodleDarkArgb: 0xFF991B1B,
        isDoodleEnabled: true
    },
    OCEAN: {
        id: 'OCEAN',
        name: 'Oceano Profundo',
        colorSchemeId: 'Default-Blue@Tonal',
        lightArgb: 0xFF0284C7,
        darkArgb: 0xFF082F49,
        doodleLightArgb: 0xFF7DD3FC,
        doodleDarkArgb: 0xFF0369A1,
        isDoodleEnabled: true
    },
    MIDNIGHT: {
        id: 'MIDNIGHT',
        name: 'Meia-Noite',
        colorSchemeId: 'Royal-Blue@Tonal',
        lightArgb: 0xFF1E293B,
        darkArgb: 0xFF020617,
        doodleLightArgb: 0xFF475569,
        doodleDarkArgb: 0xFF0F172A,
        isDoodleEnabled: false
    },
    LAVENDER: {
        id: 'LAVENDER',
        name: 'Lavanda Suave',
        colorSchemeId: 'Tyrian-Purple@Tonal',
        lightArgb: 0xFFA78BFA,
        darkArgb: 0xFF2E1065,
        doodleLightArgb: 0xFFDDD6FE,
        doodleDarkArgb: 0xFF5B21B6,
        isDoodleEnabled: true
    },
    ROSE: {
        id: 'ROSE',
        name: 'Rosa Rubi',
        colorSchemeId: 'Pink@Tonal',
        lightArgb: 0xFFE11D48,
        darkArgb: 0xFF4C0519,
        doodleLightArgb: 0xFFFDA4AF,
        doodleDarkArgb: 0xFF9F1239,
        isDoodleEnabled: true
    },
    SUNSET: {
        id: 'SUNSET',
        name: 'Pôr do Sol',
        colorSchemeId: 'Red@Tonal',
        lightArgb: 0xFFEA580C,
        darkArgb: 0xFF431407,
        doodleLightArgb: 0xFFFDBA74,
        doodleDarkArgb: 0xFF9A3412,
        isDoodleEnabled: true
    },
    CYBERPUNK: {
        id: 'CYBERPUNK',
        name: 'Cyberpunk Neon',
        colorSchemeId: 'Royal-Blue@Minimal',
        lightArgb: 0xFF06B6D4,
        darkArgb: 0xFF090D16,
        doodleLightArgb: 0xFFF43F5E,
        doodleDarkArgb: 0xFF0E7490,
        isDoodleEnabled: true
    },
    AMBER: {
        id: 'AMBER',
        name: 'Âmbar Dourado',
        colorSchemeId: 'WhatsApp-Green@Tonal',
        lightArgb: 0xFFD97706,
        darkArgb: 0xFF451A03,
        doodleLightArgb: 0xFFFCD34D,
        doodleDarkArgb: 0xFF92400E,
        isDoodleEnabled: true
    },
    FOREST: {
        id: 'FOREST',
        name: 'Floresta',
        colorSchemeId: 'Emerald@Tonal',
        lightArgb: 0xFF15803D,
        darkArgb: 0xFF052E16,
        doodleLightArgb: 0xFF86EFAC,
        doodleDarkArgb: 0xFF166534,
        isDoodleEnabled: true
    },
    SAKURA: {
        id: 'SAKURA',
        name: 'Sakura',
        colorSchemeId: 'Pink@Minimal',
        lightArgb: 0xFFF9A8D4,
        darkArgb: 0xFF500724,
        doodleLightArgb: 0xFFFCE7F3,
        doodleDarkArgb: 0xFF831843,
        isDoodleEnabled: true
    },
    INDIGO: {
        id: 'INDIGO',
        name: 'Índigo Real',
        colorSchemeId: 'Royal-Blue@Minimal',
        lightArgb: 0xFF6366F1,
        darkArgb: 0xFF1E1B4B,
        doodleLightArgb: 0xFFA5B4FC,
        doodleDarkArgb: 0xFF3730A3,
        isDoodleEnabled: true
    },
    MONOCHROME: {
        id: 'MONOCHROME',
        name: 'Monocromático',
        colorSchemeId: 'Default-Blue@Minimal',
        lightArgb: 0xFF4B5563,
        darkArgb: 0xFF111827,
        doodleLightArgb: 0xFF9CA3AF,
        doodleDarkArgb: 0xFF1F2937,
        isDoodleEnabled: false
    },
    DRACULA: {
        id: 'DRACULA',
        name: 'Dracula Dark',
        colorSchemeId: 'Tyrian-Purple@Minimal',
        lightArgb: 0xFF44475A,
        darkArgb: 0xFF282A36,
        doodleLightArgb: 0xFFBD93F9,
        doodleDarkArgb: 0xFF6272A4,
        isDoodleEnabled: true
    },
    AKAME: {
        id: 'AKAME',
        name: 'Akame Crimson',
        colorSchemeId: 'Red@Minimal',
        lightArgb: 0xFFDC2626,
        darkArgb: 0xFF1A0508,
        doodleLightArgb: 0xFFF87171,
        doodleDarkArgb: 0xFF7F1D1D,
        isDoodleEnabled: true
    }
};

/**
 * Converts a hex string (#RGB, #RRGGBB, #AARRGGBB, 0x...) or number into an unsigned 32-bit ARGB integer.
 */
function hexToArgb(color, fallback = 0xFF128C7E) {
    if (typeof color === 'number' && Number.isFinite(color)) {
        if (color >= 0 && color <= 0xFFFFFF) {
            return (0xFF000000 | color) >>> 0;
        }
        return color >>> 0;
    }
    if (typeof color !== 'string') {
        return fallback >>> 0;
    }
    let hex = color.trim().replace(/^#/, '').replace(/^0x/i, '');
    if (hex.length === 3) {
        hex = hex.split('').map(c => c + c).join('');
    }
    if (/^[0-9a-f]{6}$/i.test(hex)) {
        return (0xFF000000 | parseInt(hex, 16)) >>> 0;
    }
    if (/^[0-9a-f]{8}$/i.test(hex)) {
        return (parseInt(hex, 16) || fallback) >>> 0;
    }
    return fallback >>> 0;
}

/**
 * Converts a 32-bit ARGB integer to an 8-character uppercase #AARRGGBB string.
 */
function argbToHex(argb) {
    return '#' + ((argb >>> 0).toString(16).padStart(8, '0').toUpperCase());
}

function normalizeDimLevel(dimLevel, opacity, fallback = 0) {
    if (typeof dimLevel === 'number' && Number.isFinite(dimLevel)) {
        const val = dimLevel > 1 ? dimLevel / 100 : dimLevel;
        return Math.max(0, Math.min(1, val));
    }
    if (typeof opacity === 'number' && Number.isFinite(opacity)) {
        const val = opacity > 1 ? opacity / 100 : opacity;
        return Math.max(0, Math.min(1, val));
    }
    return fallback;
}

/**
 * Resolves flexible user input (preset name, official colorSchemeId, solid color,
 * animated wallpaper, stock image, custom image, or clearTheme) into a valid
 * WAProto ChatThemeSetting object.
 */
function resolveChatThemeSetting(theme) {
    const now = Date.now();
    if (theme === null || theme === false || theme === 'clear' || theme === 'reset') {
        return {
            settingTimestampMs: now,
            clearTheme: true
        };
    }

    if (typeof theme === 'string') {
        const trimmed = theme.trim();
        if (!trimmed || /^(clear|reset|none|off)$/i.test(trimmed)) {
            return {
                settingTimestampMs: now,
                clearTheme: true
            };
        }
        if (trimmed.includes('@')) {
            return {
                settingTimestampMs: now,
                clearTheme: false,
                colorSchemeId: trimmed,
                defaultWallpaper: {
                    isDoodleEnabled: true
                }
            };
        }
        if (/^#?[0-9a-f]{3}([0-9a-f]{3})?([0-9a-f]{2})?$/i.test(trimmed) && trimmed.startsWith('#')) {
            const argb = hexToArgb(trimmed);
            return {
                settingTimestampMs: now,
                clearTheme: false,
                solidColor: {
                    backgroundLightArgb: argb,
                    backgroundDarkArgb: argb,
                    isDoodleEnabled: true
                }
            };
        }
        const upperKey = trimmed.toUpperCase().replace(/[\s-]+/g, '_');
        if (ANIMATED_WALLPAPERS[upperKey] || /^wallpaper-\d+$/i.test(trimmed)) {
            const anim = ANIMATED_WALLPAPERS[upperKey] || { animatedWallpaperId: trimmed.toLowerCase(), defaultDimLevel: 0.15 };
            return {
                settingTimestampMs: now,
                clearTheme: false,
                animatedWallpaper: {
                    animatedWallpaperId: anim.animatedWallpaperId,
                    dimLevel: anim.defaultDimLevel ?? 0.15
                }
            };
        }
        const preset = CHAT_THEME_PRESETS[upperKey];
        if (preset) {
            return {
                settingTimestampMs: now,
                clearTheme: false,
                colorSchemeId: preset.colorSchemeId,
                solidColor: {
                    backgroundLightArgb: preset.lightArgb >>> 0,
                    backgroundDarkArgb: preset.darkArgb >>> 0,
                    isDoodleEnabled: preset.isDoodleEnabled ?? true,
                    ...(preset.doodleLightArgb != null ? { doodleLightArgb: preset.doodleLightArgb >>> 0 } : {}),
                    ...(preset.doodleDarkArgb != null ? { doodleDarkArgb: preset.doodleDarkArgb >>> 0 } : {})
                }
            };
        }
        return {
            settingTimestampMs: now,
            clearTheme: false,
            colorSchemeId: trimmed + '@Tonal',
            defaultWallpaper: {
                isDoodleEnabled: true
            }
        };
    }

    if (typeof theme !== 'object') {
        throw new TypeError('Invalid chatTheme input');
    }

    const settingTimestampMs = theme.settingTimestampMs ?? now;
    if (theme.clearTheme === true) {
        return {
            settingTimestampMs,
            clearTheme: true
        };
    }

    const result = {
        settingTimestampMs,
        clearTheme: false
    };

    const presetRef = theme.preset ? CHAT_THEME_PRESETS[String(theme.preset).toUpperCase().replace(/[\s-]+/g, '_')] : null;
    if (theme.colorSchemeId || theme.chatThemeId || presetRef?.colorSchemeId) {
        const rawScheme = theme.colorSchemeId ||
            (theme.chatThemeId
                ? (String(theme.chatThemeId).includes('@') ? String(theme.chatThemeId) : String(theme.chatThemeId) + '@Tonal')
                : presetRef.colorSchemeId);
        result.colorSchemeId = String(rawScheme);
    }

    if (theme.customImage) {
        result.customImage = {
            directPath: theme.customImage.directPath,
            mediaKey: theme.customImage.mediaKey,
            fileEncSha256: theme.customImage.fileEncSha256,
            fileSha256: theme.customImage.fileSha256,
            dimLevel: normalizeDimLevel(theme.customImage.dimLevel, theme.customImage.opacity, normalizeDimLevel(theme.dimLevel, theme.opacity, 0))
        };
    }
    else if (theme.animatedWallpaper) {
        const animInput = typeof theme.animatedWallpaper === 'string'
            ? { id: theme.animatedWallpaper }
            : theme.animatedWallpaper;
        const rawAnimId = String(animInput.animatedWallpaperId || animInput.id || 'wallpaper-1').trim();
        const animPreset = ANIMATED_WALLPAPERS[rawAnimId.toUpperCase().replace(/[\s-]+/g, '_')];
        result.animatedWallpaper = {
            animatedWallpaperId: animPreset ? animPreset.animatedWallpaperId : rawAnimId,
            dimLevel: normalizeDimLevel(animInput.dimLevel, animInput.opacity, normalizeDimLevel(theme.dimLevel, theme.opacity, animPreset?.defaultDimLevel ?? 0))
        };
    }
    else if (theme.stockImage) {
        const stockInput = typeof theme.stockImage === 'string'
            ? { stockImageId: theme.stockImage }
            : theme.stockImage;
        result.stockImage = {
            stockImageId: String(stockInput.stockImageId || stockInput.id || 'wallpaper_1'),
            dimLevel: normalizeDimLevel(stockInput.dimLevel, stockInput.opacity, normalizeDimLevel(theme.dimLevel, theme.opacity, 0))
        };
    }
    else if (theme.solidColor != null || theme.backgroundColor != null || theme.colorLight != null || theme.lightColor != null || theme.color != null || theme.backgroundLightArgb != null) {
        const sc = typeof theme.solidColor === 'object' && theme.solidColor !== null
            ? theme.solidColor
            : (theme.solidColor != null ? { color: theme.solidColor } : theme);
        const lightSource = sc.backgroundLightArgb ?? sc.lightArgb ?? sc.colorLight ?? sc.lightColor ?? sc.backgroundColor ?? sc.color ?? presetRef?.lightArgb ?? '#128C7E';
        const darkSource = sc.backgroundDarkArgb ?? sc.darkArgb ?? sc.colorDark ?? sc.darkColor ?? sc.backgroundColor ?? sc.color ?? presetRef?.darkArgb ?? lightSource;
        const solid = {
            backgroundLightArgb: hexToArgb(lightSource, 0xFF128C7E),
            backgroundDarkArgb: hexToArgb(darkSource, 0xFF075E54),
            isDoodleEnabled: sc.isDoodleEnabled ?? theme.isDoodleEnabled ?? true
        };
        const dLight = sc.doodleLightArgb ?? sc.doodleColorLight ?? theme.doodleLightArgb ?? theme.doodleColorLight ?? presetRef?.doodleLightArgb;
        const dDark = sc.doodleDarkArgb ?? sc.doodleColorDark ?? theme.doodleDarkArgb ?? theme.doodleColorDark ?? presetRef?.doodleDarkArgb;
        if (dLight != null) {
            solid.doodleLightArgb = hexToArgb(dLight);
        }
        if (dDark != null) {
            solid.doodleDarkArgb = hexToArgb(dDark);
        }
        result.solidColor = solid;
    }
    else if (theme.defaultWallpaper != null) {
        const dw = typeof theme.defaultWallpaper === 'boolean'
            ? { isDoodleEnabled: theme.defaultWallpaper }
            : theme.defaultWallpaper;
        result.defaultWallpaper = {
            isDoodleEnabled: dw.isDoodleEnabled ?? true
        };
    }
    else if (presetRef) {
        result.solidColor = {
            backgroundLightArgb: presetRef.lightArgb >>> 0,
            backgroundDarkArgb: presetRef.darkArgb >>> 0,
            isDoodleEnabled: presetRef.isDoodleEnabled ?? true,
            ...(presetRef.doodleLightArgb != null ? { doodleLightArgb: presetRef.doodleLightArgb >>> 0 } : {}),
            ...(presetRef.doodleDarkArgb != null ? { doodleDarkArgb: presetRef.doodleDarkArgb >>> 0 } : {})
        };
    }
    else if (result.colorSchemeId) {
        if (theme.includeDefaultWallpaper !== false) {
            result.defaultWallpaper = {
                isDoodleEnabled: theme.isDoodleEnabled ?? true
            };
        }
    }
    else {
        throw new TypeError('chatTheme requires a preset, colorSchemeId, solidColor, animatedWallpaper, stockImage, customImage, defaultWallpaper, or clearTheme');
    }

    return result;
}

/**
 * Formats a theme setting into a WAProto ProtocolMessage wrapper (type = 34 / CHAT_THEME_SETTING).
 */
function formatChatThemeProtocolMessage(theme) {
    const setting = resolveChatThemeSetting(theme);
    return {
        protocolMessage: {
            type: import_WAProto.proto.Message.ProtocolMessage.Type.CHAT_THEME_SETTING,
            chatThemeSetting: import_WAProto.proto.Message.ChatThemeSetting.fromObject(setting)
        }
    };
}

const buildChatThemeMessage = formatChatThemeProtocolMessage;

/**
 * Encrypts and uploads a custom chat wallpaper image using WhatsApp's 'chat-wallpaper-image' media type.
 */
async function uploadChatWallpaper(sockOrUpload, image, options = {}) {
    const uploadFn = typeof sockOrUpload === 'function' ? sockOrUpload : sockOrUpload?.waUploadToServer;
    const logger = options.logger ?? sockOrUpload?.logger;
    if (typeof uploadFn !== 'function') {
        throw new TypeError('uploadChatWallpaper requires a connected socket with waUploadToServer or an upload function');
    }
    const media = Buffer.isBuffer(image)
        ? image
        : typeof image === 'string'
            ? { url: image }
            : image;
    const encrypted = await (0, import_messages_media.encryptedStream)(media, 'chat-wallpaper-image', { logger });
    let directPath;
    try {
        const uploaded = await uploadFn(encrypted.encFilePath, {
            mediaType: 'chat-wallpaper-image',
            fileEncSha256B64: encrypted.fileEncSha256.toString('base64'),
            timeoutMs: options.mediaUploadTimeoutMs
        });
        directPath = uploaded?.directPath;
    }
    finally {
        await (0, import_promises.unlink)(encrypted.encFilePath).catch(() => undefined);
    }
    if (!directPath) {
        throw new Error('Chat wallpaper upload did not return a directPath');
    }
    return {
        directPath,
        mediaKey: encrypted.mediaKey,
        fileEncSha256: encrypted.fileEncSha256,
        fileSha256: encrypted.fileSha256,
        dimLevel: normalizeDimLevel(options.dimLevel, options.opacity, 0)
    };
}

/**
 * Sends a CHAT_THEME_SETTING protocol message to a group or private chat with the proper
 * media/chat_theme envelope required by WhatsApp clients.
 */
async function sendChatTheme(sock, jid, theme, options = {}) {
    if (!sock || typeof sock.relayMessage !== 'function') {
        throw new TypeError('sendChatTheme requires a connected Baileys socket');
    }
    if (typeof jid !== 'string' || !jid) {
        throw new TypeError('sendChatTheme requires a destination JID');
    }

    let resolvedInput = theme;
    if (theme && typeof theme === 'object' && (theme.image || theme.wallpaperImage)) {
        const rawImg = theme.image || theme.wallpaperImage;
        const customImage = await uploadChatWallpaper(sock, rawImg, {
            dimLevel: theme.dimLevel,
            opacity: theme.opacity,
            mediaUploadTimeoutMs: options.mediaUploadTimeoutMs,
            logger: sock.logger
        });
        const { image: _i, wallpaperImage: _w, ...rest } = theme;
        resolvedInput = { ...rest, customImage };
    }

    const message = formatChatThemeProtocolMessage(resolvedInput);
    const messageId = options.messageId || (0, import_generics.generateMessageIDV2)(sock.user?.id);
    await sock.relayMessage(jid, message, {
        ...options,
        messageId,
        additionalAttributes: {
            type: 'media',
            ...(options.additionalAttributes || {})
        }
    });
    return {
        key: {
            remoteJid: jid,
            fromMe: true,
            id: messageId
        },
        message
    };
}

const setChatTheme = (sock, jid, theme, options = {}) => sendChatTheme(sock, jid, theme, options);

const setChatThemeColor = (sock, jid, colorOptions = {}, options = {}) => sendChatTheme(sock, jid, {
    ...(colorOptions.colorSchemeId ? { colorSchemeId: colorOptions.colorSchemeId } : {}),
    solidColor: colorOptions
}, options);

const setChatWallpaper = async (sock, jid, image, options = {}) => {
    if (image === null) {
        return clearChatTheme(sock, jid, options);
    }
    const customImage = await uploadChatWallpaper(sock, image, {
        dimLevel: options.dimLevel,
        opacity: options.opacity,
        mediaUploadTimeoutMs: options.mediaUploadTimeoutMs,
        logger: sock?.logger
    });
    return sendChatTheme(sock, jid, {
        ...(options.colorSchemeId ? { colorSchemeId: options.colorSchemeId } : {}),
        settingTimestampMs: options.settingTimestampMs,
        customImage
    }, options);
};

const setGroupWallpaper = setChatWallpaper;

const setAnimatedWallpaper = (sock, jid, animatedWallpaper, options = {}) => {
    const animObj = typeof animatedWallpaper === 'string'
        ? { animatedWallpaperId: animatedWallpaper, dimLevel: options.dimLevel, opacity: options.opacity }
        : animatedWallpaper;
    return sendChatTheme(sock, jid, {
        ...(options.colorSchemeId ? { colorSchemeId: options.colorSchemeId } : {}),
        settingTimestampMs: options.settingTimestampMs,
        animatedWallpaper: animObj
    }, options);
};

const clearChatTheme = (sock, jid, options = {}) => sendChatTheme(sock, jid, {
    clearTheme: true,
    settingTimestampMs: options.settingTimestampMs
}, options);

const resetGroupWallpaper = (sock, jid, options = {}) => sendChatTheme(sock, jid, {
    settingTimestampMs: options.settingTimestampMs,
    defaultWallpaper: {
        isDoodleEnabled: options.isDoodleEnabled ?? true
    }
}, options);

function isChatThemeMessage(message) {
    const content = message?.message || message;
    const protoMsg = content?.protocolMessage || content?.deviceSentMessage?.message?.protocolMessage;
    return Boolean(protoMsg && (protoMsg.type === import_WAProto.proto.Message.ProtocolMessage.Type.CHAT_THEME_SETTING || protoMsg.chatThemeSetting));
}

function extractChatThemeSetting(message) {
    const content = message?.message || message;
    const protoMsg = content?.protocolMessage || content?.deviceSentMessage?.message?.protocolMessage;
    if (!protoMsg) return null;
    if (protoMsg.type !== import_WAProto.proto.Message.ProtocolMessage.Type.CHAT_THEME_SETTING && !protoMsg.chatThemeSetting) {
        return null;
    }
    return protoMsg.chatThemeSetting || null;
}

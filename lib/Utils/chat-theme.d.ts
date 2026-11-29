import { proto } from '../../WAProto/index.js';
import type { MessageRelayOptions, WAMediaUpload } from '../Types/index.js';

export declare const CHAT_THEMES: readonly string[];
export declare const STOCK_WALLPAPERS: readonly string[];

export interface AnimatedWallpaperPreset {
    id: string;
    animatedWallpaperId: string;
    name: string;
    defaultDimLevel: number;
}
export declare const ANIMATED_WALLPAPERS: Record<string, AnimatedWallpaperPreset>;

export interface ChatThemePreset {
    id: string;
    name: string;
    colorSchemeId: string;
    lightArgb: number;
    darkArgb: number;
    doodleLightArgb?: number;
    doodleDarkArgb?: number;
    isDoodleEnabled: boolean;
}
export declare const CHAT_THEME_PRESETS: Record<string, ChatThemePreset>;

export interface ChatThemeColorOptions {
    backgroundLightArgb?: number | string;
    backgroundDarkArgb?: number | string;
    colorLight?: string | number;
    colorDark?: string | number;
    lightColor?: string | number;
    darkColor?: string | number;
    backgroundColor?: string | number;
    color?: string | number;
    doodleLightArgb?: number | string;
    doodleDarkArgb?: number | string;
    doodleColorLight?: string | number;
    doodleColorDark?: string | number;
    isDoodleEnabled?: boolean;
    colorSchemeId?: string;
}

export interface ChatThemeAnimatedInput {
    id?: string;
    animatedWallpaperId?: string;
    dimLevel?: number;
    opacity?: number;
}

export interface ChatThemeStockImageInput {
    id?: string;
    stockImageId?: string;
    dimLevel?: number;
    opacity?: number;
}

export interface ChatThemeInputObject {
    preset?: string;
    colorSchemeId?: string;
    chatThemeId?: string;
    clearTheme?: boolean;
    settingTimestampMs?: number;
    isDoodleEnabled?: boolean;
    dimLevel?: number;
    opacity?: number;
    solidColor?: ChatThemeColorOptions | string | number;
    colorLight?: string | number;
    colorDark?: string | number;
    backgroundColor?: string | number;
    color?: string | number;
    doodleColorLight?: string | number;
    doodleColorDark?: string | number;
    animatedWallpaper?: string | ChatThemeAnimatedInput;
    stockImage?: string | ChatThemeStockImageInput;
    customImage?: proto.Message.IChatCustomImageWallpaper;
    defaultWallpaper?: boolean | proto.Message.IChatDefaultWallpaper;
    image?: WAMediaUpload | string;
    wallpaperImage?: WAMediaUpload | string;
}

export type ChatThemeInput = string | ChatThemeInputObject | null | false;

export interface ChatWallpaperOptions extends MessageRelayOptions {
    dimLevel?: number;
    opacity?: number;
    colorSchemeId?: string;
    settingTimestampMs?: number;
    isDoodleEnabled?: boolean;
    mediaUploadTimeoutMs?: number;
}

export declare function hexToArgb(color: string | number, fallback?: number): number;
export declare function argbToHex(argb: number): string;
export declare function resolveChatThemeSetting(theme: ChatThemeInput): proto.Message.IChatThemeSetting;
export declare function formatChatThemeProtocolMessage(theme: ChatThemeInput): {
    protocolMessage: {
        type: proto.Message.ProtocolMessage.Type;
        chatThemeSetting: proto.Message.ChatThemeSetting;
    };
};
export declare const buildChatThemeMessage: typeof formatChatThemeProtocolMessage;
export declare function uploadChatWallpaper(sockOrUpload: any, image: WAMediaUpload | string, options?: ChatWallpaperOptions): Promise<proto.Message.IChatCustomImageWallpaper>;
export declare function sendChatTheme(sock: any, jid: string, theme: ChatThemeInput, options?: ChatWallpaperOptions): Promise<{
    key: { remoteJid: string; fromMe: boolean; id: string };
    message: ReturnType<typeof formatChatThemeProtocolMessage>;
}>;
export declare const setChatTheme: typeof sendChatTheme;
export declare function setChatThemeColor(sock: any, jid: string, colorOptions?: ChatThemeColorOptions, options?: MessageRelayOptions): ReturnType<typeof sendChatTheme>;
export declare function setChatWallpaper(sock: any, jid: string, image: WAMediaUpload | string | null, options?: ChatWallpaperOptions): ReturnType<typeof sendChatTheme>;
export declare const setGroupWallpaper: typeof setChatWallpaper;
export declare function setAnimatedWallpaper(sock: any, jid: string, animatedWallpaper: string | ChatThemeAnimatedInput, options?: ChatWallpaperOptions): ReturnType<typeof sendChatTheme>;
export declare function clearChatTheme(sock: any, jid: string, options?: ChatWallpaperOptions): ReturnType<typeof sendChatTheme>;
export declare function resetGroupWallpaper(sock: any, jid: string, options?: ChatWallpaperOptions): ReturnType<typeof sendChatTheme>;
export declare function isChatThemeMessage(message: any): boolean;
export declare function extractChatThemeSetting(message: any): proto.Message.IChatThemeSetting | null;

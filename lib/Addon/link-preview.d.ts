/** Reads Open Graph / Twitter / <title> metadata of a page. Public addresses only (SSRF-safe). */
export function getLinkPreview(url: string, timeout?: number, fetchOpts?: import('./safe-fetch.js').PublicFetchOptions): Promise<{
    url: string;
    title?: undefined;
    description?: undefined;
    favicon?: undefined;
    image?: undefined;
    video?: undefined;
} | {
    url: string;
    title: any;
    description: any;
    favicon: any;
    image: any;
    video: any;
}>;

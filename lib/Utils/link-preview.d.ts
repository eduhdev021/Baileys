export function getUrlInfo(text: any, opts?: {
    thumbnailWidth: number;
    fetchOpts: {
        /** timeout in ms */
        timeout: number;
        /** prefix proxy, e.g. 'https://proxy.example/?url=' */
        proxyUrl?: string;
        /** undici dispatcher (for example a ProxyAgent); the address is checked before each request */
        dispatcher?: any;
        /** refuse thumbnail images larger than this many bytes */
        maxContentLength?: number;
        headers?: HeadersInit;
    };
    uploadImage?: any;
    logger?: any;
}): Promise<{
    'canonical-url': string;
    'matched-text': any;
    title: any;
    description: any;
    originalThumbnailUrl: any;
    'preview-type': number;
} | undefined>;
/**
 * Throws unless `url` is http(s) and every address its host resolves to is public
 * (no loopback / private / link-local). Used by link previews against SSRF.
 * @returns the first resolved address
 */
export function assertPublicHttpUrl(url: string): Promise<string>;

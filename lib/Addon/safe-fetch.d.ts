import type { Readable } from 'stream';
/** whether `address` (an IP literal) is a public unicast address */
export function isPublicAddress(address: string): boolean;
/** Throws unless `url` is http(s) and every address its host resolves to is public. Returns the first address. */
export function assertPublicHttpUrl(url: string): Promise<string>;
/** Errors the stream once more than `maxBytes` have passed through */
export function limitBytes(body: Readable, maxBytes?: number): Readable;
export type PublicFetchOptions = {
    timeout?: number;
    signal?: AbortSignal;
    headers?: HeadersInit;
    dispatcher?: any;
    proxyUrl?: string;
};
/**
 * GETs an untrusted URL. Every hop, redirects included, must be http(s) and resolve to public
 * addresses only (checked before the request and again at connect time). Non-basic headers are
 * only sent to `credentialOrigin` (defaults to the origin of `url`). Throws for non-2xx.
 */
export function fetchPublicResource(url: string, fetchOpts?: PublicFetchOptions, credentialOrigin?: string): Promise<{
    url: string;
    status: number;
    headers: Record<string, string>;
    body: Readable;
}>;

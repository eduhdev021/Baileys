/**
 * Public-only HTTP fetching for URLs that come from untrusted input (message text,
 * fetched web pages). Every hop — redirects included — must be http(s) and resolve to
 * public addresses only, so a link preview can't be used to reach services on the
 * local network (SSRF, GHSA-cwvh-p3gm-x27q). Ported from the official Baileys v7.0.2.
 *
 * The address is checked twice: before each request, and again inside the socket's
 * DNS lookup when it connects, so a host can't pass the check and then resolve
 * somewhere else (DNS rebinding).
 */
import { promises as dns } from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import { BlockList, isIP } from 'node:net';
import { Readable, Transform } from 'node:stream';
import zlib from 'node:zlib';
import { HttpError } from './http-error.js';
const MAX_REDIRECTS = 5;
/** Addresses an untrusted URL must never reach: loopback, private, link-local and other non-public ranges */
const NON_PUBLIC_ADDRESSES = new BlockList();
for (const [network, prefix] of [
    ['0.0.0.0', 8],
    ['10.0.0.0', 8],
    ['100.64.0.0', 10],
    ['127.0.0.0', 8],
    ['169.254.0.0', 16],
    ['172.16.0.0', 12],
    ['192.0.0.0', 24],
    ['192.0.2.0', 24],
    ['192.168.0.0', 16],
    ['198.18.0.0', 15],
    ['198.51.100.0', 24],
    ['203.0.113.0', 24],
    ['224.0.0.0', 4],
    ['240.0.0.0', 4]
]) {
    NON_PUBLIC_ADDRESSES.addSubnet(network, prefix, 'ipv4');
}
for (const [network, prefix] of [
    // unspecified, loopback and IPv4-compatible (::a.b.c.d)
    ['::', 96],
    // IPv4-translated (SIIT)
    ['::ffff:0:0:0', 96],
    // NAT64, well-known and local-use prefixes
    ['64:ff9b::', 96],
    ['64:ff9b:1::', 48],
    ['100::', 64],
    ['2001:db8::', 32],
    ['3fff::', 20],
    ['2002::', 16],
    ['fc00::', 7],
    ['fe80::', 10],
    // deprecated site-local
    ['fec0::', 10],
    ['ff00::', 8]
]) {
    NON_PUBLIC_ADDRESSES.addSubnet(network, prefix, 'ipv6');
}
/** `::ffff:a.b.c.d` / `::ffff:7f00:1` → `a.b.c.d`, otherwise undefined */
const mappedIPv4 = (address) => {
    let host;
    try {
        host = new URL(`http://[${address}]/`).hostname;
    }
    catch {
        return undefined;
    }
    const m = /^\[::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})\]$/i.exec(host);
    if (!m)
        return undefined;
    const hi = parseInt(m[1], 16), lo = parseInt(m[2], 16);
    return `${hi >> 8}.${hi & 0xff}.${lo >> 8}.${lo & 0xff}`;
};
/** whether `address` (an IP literal) is a public unicast address */
export const isPublicAddress = (address) => {
    const family = isIP(address);
    if (!family)
        return false;
    if (family === 6) {
        const v4 = mappedIPv4(address);
        if (v4)
            return !NON_PUBLIC_ADDRESSES.check(v4, 'ipv4');
    }
    return !NON_PUBLIC_ADDRESSES.check(address, family === 6 ? 'ipv6' : 'ipv4');
};
const nonPublicAddressError = () => new HttpError('URL does not resolve to a public address', { statusCode: 403 });
const resolvePublicAddresses = async (hostname) => {
    const addresses = await dns.lookup(hostname, { all: true, verbatim: true });
    if (!addresses.length || addresses.some(({ address }) => !isPublicAddress(address))) {
        throw nonPublicAddressError();
    }
    return addresses;
};
/**
 * Throws unless `url` is http(s) and every address its host resolves to is public.
 * @returns the first resolved address
 */
export const assertPublicHttpUrl = async (url) => {
    let parsed;
    try {
        parsed = new URL(url);
    }
    catch {
        throw new HttpError('Invalid URL', { statusCode: 400 });
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        throw new HttpError('URL must use http or https', { statusCode: 400 });
    }
    const addresses = await resolvePublicAddresses(parsed.hostname.replace(/^\[|\]$/g, ''));
    return addresses[0].address;
};
/** DNS lookup used when the socket connects: the address is checked again right there */
const publicOnlyLookup = (hostname, options, callback) => {
    resolvePublicAddresses(hostname).then(addresses => {
        if (options.all) {
            callback(null, addresses);
        }
        else {
            callback(null, addresses[0].address, addresses[0].family);
        }
    }, error => callback(error, '', 0));
};
/** redirect statuses fetch follows; a 304 with a Location is not a redirect */
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
/**
 * Whether the app installed its own global undici dispatcher (setGlobalDispatcher),
 * for example a ProxyAgent. Requests then go through fetch so they keep using it.
 */
const hasGlobalDispatcher = () => {
    const dispatcher = globalThis[Symbol.for('undici.globalDispatcher.1')];
    return Boolean(dispatcher) && dispatcher.constructor?.name !== 'Agent';
};
/** Errors the stream once more than `maxBytes` have passed through */
export const limitBytes = (body, maxBytes) => {
    if (!maxBytes) {
        return body;
    }
    let seen = 0;
    const limited = new Transform({
        transform(chunk, _encoding, callback) {
            seen += chunk.length;
            if (seen > maxBytes) {
                callback(new HttpError('Response exceeds maxContentLength', { statusCode: 413 }));
            }
            else {
                callback(null, chunk);
            }
        }
    });
    body.on('error', err => limited.destroy(err));
    limited.on('close', () => body.destroy());
    return body.pipe(limited);
};
const toHeaderRecord = (headers) => {
    const record = {};
    new Headers(headers ?? {}).forEach((value, key) => {
        record[key] = value;
    });
    return record;
};
/**
 * Headers sent to an origin other than the one the request was made for.
 * Any other header (Authorization, Cookie, an API key) may be a credential
 * for the requested origin, so it is not sent elsewhere.
 */
const CROSS_ORIGIN_HEADERS = new Set(['accept', 'accept-language', 'accept-encoding', 'user-agent', 'cache-control', 'pragma']);
const headersForOrigin = (headers, credentialOrigin, url) => {
    if (url.origin === credentialOrigin) {
        return headers;
    }
    return Object.fromEntries(Object.entries(headers).filter(([name]) => CROSS_ORIGIN_HEADERS.has(name)));
};
const createDecoder = (coding) => {
    switch (coding) {
        case 'gzip':
        case 'x-gzip':
            return zlib.createGunzip();
        case 'deflate':
            return zlib.createInflate();
        case 'br':
            return zlib.createBrotliDecompress();
        default:
            throw new HttpError(`Unsupported content encoding: ${coding}`, { statusCode: 415 });
    }
};
/** node http does not decode response bodies, unlike fetch; codings are undone last to first */
const decodeBody = (res) => {
    const codings = (res.headers['content-encoding'] ?? '')
        .split(',')
        .map(coding => coding.trim().toLowerCase())
        .filter(coding => coding && coding !== 'identity')
        .reverse();
    let body = res;
    for (const coding of codings) {
        const decoder = createDecoder(coding);
        const source = body;
        source.on('error', err => decoder.destroy(err));
        decoder.on('close', () => source.destroy());
        body = source.pipe(decoder);
    }
    return body;
};
/** One request with node http(s), with the address checked at connect time */
const requestDirect = (url, headers, signal) => new Promise((resolve, reject) => {
    const client = url.protocol === 'https:' ? https : http;
    let responded = false;
    const req = client.request(url, { method: 'GET', headers, lookup: publicOnlyLookup, agent: false, signal }, res => {
        responded = true;
        const responseHeaders = {};
        for (const [key, value] of Object.entries(res.headers)) {
            if (typeof value !== 'undefined') {
                responseHeaders[key] = Array.isArray(value) ? value.join(', ') : value;
            }
        }
        const status = res.statusCode ?? 0;
        let body = res;
        try {
            // only a 2xx body is read; redirect and error bodies are discarded undecoded
            if (status >= 200 && status < 300) {
                body = decodeBody(res);
            }
        }
        catch (error) {
            res.destroy();
            reject(error);
            return;
        }
        resolve({ url: url.toString(), status, headers: responseHeaders, body });
    });
    req.on('error', reject);
    // some responses (an upgrade, for one) close the request without a response or an error
    req.on('close', () => {
        if (!responded) {
            reject(new HttpError('Request closed without a response', { statusCode: 502 }));
        }
    });
    req.end();
});
/**
 * One request through fetch. Used when the app routes requests through its own
 * dispatcher or a proxyUrl: the proxy connects, so only the pre-check applies.
 */
const requestViaFetch = async (url, headers, signal, { dispatcher, proxyUrl }) => {
    const response = await fetch(proxyUrl ? proxyUrl + url.toString() : url.toString(), {
        dispatcher,
        method: 'GET',
        headers,
        redirect: 'manual',
        signal
    });
    return {
        url: url.toString(),
        status: response.status,
        headers: toHeaderRecord(response.headers),
        body: response.body ? Readable.fromWeb(response.body) : Readable.from([])
    };
};
/** Ends the wait for `promise` when `signal` aborts; a late result is ignored */
const untilAborted = (promise, signal) => {
    if (!signal) {
        return promise;
    }
    signal.throwIfAborted();
    return new Promise((resolve, reject) => {
        const onAbort = () => reject(signal.reason);
        signal.addEventListener('abort', onAbort, { once: true });
        promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
    });
};
const parseUrl = (url, base) => {
    try {
        return new URL(url, base);
    }
    catch {
        return undefined;
    }
};
/**
 * Resolves a redirect. With a prefix proxy, a Location that points back through
 * the proxy at a full URL is unwrapped to that URL.
 */
const resolveRedirect = (location, current, proxyUrl) => {
    if (proxyUrl) {
        const viaProxy = parseUrl(location, proxyUrl + current.toString())?.toString();
        const target = viaProxy?.startsWith(proxyUrl) ? parseUrl(viaProxy.slice(proxyUrl.length)) : undefined;
        if (target?.protocol === 'http:' || target?.protocol === 'https:') {
            return target;
        }
    }
    return new URL(location, current);
};
/**
 * GETs an untrusted URL. Every hop, redirects included, must be http(s) and resolve
 * to public addresses only. Headers other than the basic content-negotiation ones are
 * only sent to `credentialOrigin` (defaults to the origin of `url`).
 *
 * @param fetchOpts `{ timeout?, headers?, dispatcher?, proxyUrl? }`
 * @returns `{ url, status, headers, body: Readable }` for a 2xx response; throws otherwise
 */
export const fetchPublicResource = async (url, fetchOpts = {}, credentialOrigin) => {
    const headers = toHeaderRecord(fetchOpts.headers);
    const signal = fetchOpts.signal ?? (typeof fetchOpts.timeout === 'number' ? AbortSignal.timeout(fetchOpts.timeout) : undefined);
    let current = new URL(url);
    credentialOrigin ?? (credentialOrigin = current.origin);
    for (let redirects = 0;; redirects++) {
        // also covers IP literals, which skip the connect-time lookup
        await untilAborted(assertPublicHttpUrl(current.toString()), signal);
        const hopHeaders = headersForOrigin(headers, credentialOrigin, current);
        const response = fetchOpts.dispatcher || fetchOpts.proxyUrl || hasGlobalDispatcher()
            ? await requestViaFetch(current, hopHeaders, signal, fetchOpts)
            : await requestDirect(current, hopHeaders, signal);
        const location = response.headers['location'];
        if (REDIRECT_STATUSES.has(response.status) && location) {
            response.body.destroy();
            if (redirects >= MAX_REDIRECTS) {
                throw new HttpError('Too many redirects', { statusCode: 400 });
            }
            current = resolveRedirect(location, current, fetchOpts.proxyUrl);
            continue;
        }
        if (response.status < 200 || response.status >= 300) {
            response.body.destroy();
            throw new HttpError(`HTTP ${response.status}`, {
                statusCode: response.status >= 400 ? response.status : 502,
                data: { status: response.status }
            });
        }
        // the final URL after redirects, like fetch's response.url
        response.url = current.toString();
        return response;
    }
};

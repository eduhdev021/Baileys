var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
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
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);
var safe_fetch_exports = {};
__export(safe_fetch_exports, {
  assertPublicHttpUrl: () => assertPublicHttpUrl,
  fetchPublicResource: () => fetchPublicResource,
  isPublicAddress: () => isPublicAddress,
  limitBytes: () => limitBytes
});
module.exports = __toCommonJS(safe_fetch_exports);
var import_node_dns = require("node:dns");
var import_node_http = __toESM(require("node:http"), 1);
var import_node_https = __toESM(require("node:https"), 1);
var import_node_net = require("node:net");
var import_node_stream = require("node:stream");
var import_node_zlib = __toESM(require("node:zlib"), 1);
var import_http_error = require("./http-error.js");
const MAX_REDIRECTS = 5;
const NON_PUBLIC_ADDRESSES = new import_node_net.BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4]
]) {
  NON_PUBLIC_ADDRESSES.addSubnet(network, prefix, "ipv4");
}
for (const [network, prefix] of [
  // unspecified, loopback and IPv4-compatible (::a.b.c.d)
  ["::", 96],
  // IPv4-translated (SIIT)
  ["::ffff:0:0:0", 96],
  // NAT64, well-known and local-use prefixes
  ["64:ff9b::", 96],
  ["64:ff9b:1::", 48],
  ["100::", 64],
  ["2001:db8::", 32],
  ["3fff::", 20],
  ["2002::", 16],
  ["fc00::", 7],
  ["fe80::", 10],
  // deprecated site-local
  ["fec0::", 10],
  ["ff00::", 8]
]) {
  NON_PUBLIC_ADDRESSES.addSubnet(network, prefix, "ipv6");
}
const mappedIPv4 = (address) => {
  let host;
  try {
    host = new URL(`http://[${address}]/`).hostname;
  } catch {
    return void 0;
  }
  const m = /^\[::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})\]$/i.exec(host);
  if (!m)
    return void 0;
  const hi = parseInt(m[1], 16), lo = parseInt(m[2], 16);
  return `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
};
const isPublicAddress = (address) => {
  const family = (0, import_node_net.isIP)(address);
  if (!family)
    return false;
  if (family === 6) {
    const v4 = mappedIPv4(address);
    if (v4)
      return !NON_PUBLIC_ADDRESSES.check(v4, "ipv4");
  }
  return !NON_PUBLIC_ADDRESSES.check(address, family === 6 ? "ipv6" : "ipv4");
};
const nonPublicAddressError = () => new import_http_error.HttpError("URL does not resolve to a public address", { statusCode: 403 });
const resolvePublicAddresses = async (hostname) => {
  const addresses = await import_node_dns.promises.lookup(hostname, { all: true, verbatim: true });
  if (!addresses.length || addresses.some(({ address }) => !isPublicAddress(address))) {
    throw nonPublicAddressError();
  }
  return addresses;
};
const assertPublicHttpUrl = async (url) => {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new import_http_error.HttpError("Invalid URL", { statusCode: 400 });
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new import_http_error.HttpError("URL must use http or https", { statusCode: 400 });
  }
  const addresses = await resolvePublicAddresses(parsed.hostname.replace(/^\[|\]$/g, ""));
  return addresses[0].address;
};
const publicOnlyLookup = (hostname, options, callback) => {
  resolvePublicAddresses(hostname).then((addresses) => {
    if (options.all) {
      callback(null, addresses);
    } else {
      callback(null, addresses[0].address, addresses[0].family);
    }
  }, (error) => callback(error, "", 0));
};
const REDIRECT_STATUSES = /* @__PURE__ */ new Set([301, 302, 303, 307, 308]);
const hasGlobalDispatcher = () => {
  const dispatcher = globalThis[/* @__PURE__ */ Symbol.for("undici.globalDispatcher.1")];
  return Boolean(dispatcher) && dispatcher.constructor?.name !== "Agent";
};
const limitBytes = (body, maxBytes) => {
  if (!maxBytes) {
    return body;
  }
  let seen = 0;
  const limited = new import_node_stream.Transform({
    transform(chunk, _encoding, callback) {
      seen += chunk.length;
      if (seen > maxBytes) {
        callback(new import_http_error.HttpError("Response exceeds maxContentLength", { statusCode: 413 }));
      } else {
        callback(null, chunk);
      }
    }
  });
  body.on("error", (err) => limited.destroy(err));
  limited.on("close", () => body.destroy());
  return body.pipe(limited);
};
const toHeaderRecord = (headers) => {
  const record = {};
  new Headers(headers ?? {}).forEach((value, key) => {
    record[key] = value;
  });
  return record;
};
const CROSS_ORIGIN_HEADERS = /* @__PURE__ */ new Set(["accept", "accept-language", "accept-encoding", "user-agent", "cache-control", "pragma"]);
const headersForOrigin = (headers, credentialOrigin, url) => {
  if (url.origin === credentialOrigin) {
    return headers;
  }
  return Object.fromEntries(Object.entries(headers).filter(([name]) => CROSS_ORIGIN_HEADERS.has(name)));
};
const createDecoder = (coding) => {
  switch (coding) {
    case "gzip":
    case "x-gzip":
      return import_node_zlib.default.createGunzip();
    case "deflate":
      return import_node_zlib.default.createInflate();
    case "br":
      return import_node_zlib.default.createBrotliDecompress();
    default:
      throw new import_http_error.HttpError(`Unsupported content encoding: ${coding}`, { statusCode: 415 });
  }
};
const decodeBody = (res) => {
  const codings = (res.headers["content-encoding"] ?? "").split(",").map((coding) => coding.trim().toLowerCase()).filter((coding) => coding && coding !== "identity").reverse();
  let body = res;
  for (const coding of codings) {
    const decoder = createDecoder(coding);
    const source = body;
    source.on("error", (err) => decoder.destroy(err));
    decoder.on("close", () => source.destroy());
    body = source.pipe(decoder);
  }
  return body;
};
const requestDirect = (url, headers, signal) => new Promise((resolve, reject) => {
  const client = url.protocol === "https:" ? import_node_https.default : import_node_http.default;
  let responded = false;
  const req = client.request(url, { method: "GET", headers, lookup: publicOnlyLookup, agent: false, signal }, (res) => {
    responded = true;
    const responseHeaders = {};
    for (const [key, value] of Object.entries(res.headers)) {
      if (typeof value !== "undefined") {
        responseHeaders[key] = Array.isArray(value) ? value.join(", ") : value;
      }
    }
    const status = res.statusCode ?? 0;
    let body = res;
    try {
      if (status >= 200 && status < 300) {
        body = decodeBody(res);
      }
    } catch (error) {
      res.destroy();
      reject(error);
      return;
    }
    resolve({ url: url.toString(), status, headers: responseHeaders, body });
  });
  req.on("error", reject);
  req.on("close", () => {
    if (!responded) {
      reject(new import_http_error.HttpError("Request closed without a response", { statusCode: 502 }));
    }
  });
  req.end();
});
const requestViaFetch = async (url, headers, signal, { dispatcher, proxyUrl }) => {
  const response = await fetch(proxyUrl ? proxyUrl + url.toString() : url.toString(), {
    dispatcher,
    method: "GET",
    headers,
    redirect: "manual",
    signal
  });
  return {
    url: url.toString(),
    status: response.status,
    headers: toHeaderRecord(response.headers),
    body: response.body ? import_node_stream.Readable.fromWeb(response.body) : import_node_stream.Readable.from([])
  };
};
const untilAborted = (promise, signal) => {
  if (!signal) {
    return promise;
  }
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", onAbort));
  });
};
const parseUrl = (url, base) => {
  try {
    return new URL(url, base);
  } catch {
    return void 0;
  }
};
const resolveRedirect = (location, current, proxyUrl) => {
  if (proxyUrl) {
    const viaProxy = parseUrl(location, proxyUrl + current.toString())?.toString();
    const target = viaProxy?.startsWith(proxyUrl) ? parseUrl(viaProxy.slice(proxyUrl.length)) : void 0;
    if (target?.protocol === "http:" || target?.protocol === "https:") {
      return target;
    }
  }
  return new URL(location, current);
};
const fetchPublicResource = async (url, fetchOpts = {}, credentialOrigin) => {
  const headers = toHeaderRecord(fetchOpts.headers);
  const signal = fetchOpts.signal ?? (typeof fetchOpts.timeout === "number" ? AbortSignal.timeout(fetchOpts.timeout) : void 0);
  let current = new URL(url);
  credentialOrigin ?? (credentialOrigin = current.origin);
  for (let redirects = 0; ; redirects++) {
    await untilAborted(assertPublicHttpUrl(current.toString()), signal);
    const hopHeaders = headersForOrigin(headers, credentialOrigin, current);
    const response = fetchOpts.dispatcher || fetchOpts.proxyUrl || hasGlobalDispatcher() ? await requestViaFetch(current, hopHeaders, signal, fetchOpts) : await requestDirect(current, hopHeaders, signal);
    const location = response.headers["location"];
    if (REDIRECT_STATUSES.has(response.status) && location) {
      response.body.destroy();
      if (redirects >= MAX_REDIRECTS) {
        throw new import_http_error.HttpError("Too many redirects", { statusCode: 400 });
      }
      current = resolveRedirect(location, current, fetchOpts.proxyUrl);
      continue;
    }
    if (response.status < 200 || response.status >= 300) {
      response.body.destroy();
      throw new import_http_error.HttpError(`HTTP ${response.status}`, {
        statusCode: response.status >= 400 ? response.status : 502,
        data: { status: response.status }
      });
    }
    response.url = current.toString();
    return response;
  }
};
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  assertPublicHttpUrl,
  fetchPublicResource,
  isPublicAddress,
  limitBytes
});

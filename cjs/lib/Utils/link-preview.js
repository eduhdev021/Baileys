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
var link_preview_exports = {};
__export(link_preview_exports, {
  assertPublicHttpUrl: () => import_Addon2.assertPublicHttpUrl,
  getUrlInfo: () => getUrlInfo
});
module.exports = __toCommonJS(link_preview_exports);
var import_Addon = require("../Addon/index.js");
var import_messages = require("./messages.js");
var import_messages_media = require("./messages-media.js");
var import_Addon2 = require("../Addon/index.js");
const URL_PROTOCOL_REGEX = /^https?:\/\//;
const THUMBNAIL_WIDTH_PX = 192;
const fetchPreviewImage = async (url, fetchOpts = {}, credentialOrigin) => {
  const { body } = await (0, import_Addon.fetchPublicResource)(url, fetchOpts, credentialOrigin);
  return (0, import_Addon.limitBytes)(body, fetchOpts.maxContentLength);
};
const getCompressedJpegThumbnail = async (url, { thumbnailWidth, fetchOpts }, credentialOrigin) => {
  const stream = await fetchPreviewImage(url, fetchOpts, credentialOrigin);
  const result = await (0, import_messages_media.extractImageThumb)(stream, thumbnailWidth ?? THUMBNAIL_WIDTH_PX);
  return result;
};
const getUrlInfo = async (text, opts = {
  thumbnailWidth: THUMBNAIL_WIDTH_PX,
  fetchOpts: { timeout: 3e3 }
}) => {
  try {
    const previewLink = URL_PROTOCOL_REGEX.test(text) ? text : "https://" + text;
    const fetchOpts = opts.fetchOpts ?? { timeout: 3e3 };
    const pageOrigin = new URL(previewLink).origin;
    const info = await (0, import_Addon.getLinkPreview)(previewLink, fetchOpts.timeout ?? 3e3, { headers: fetchOpts.headers, dispatcher: fetchOpts.dispatcher, proxyUrl: fetchOpts.proxyUrl });
    if (info?.title) {
      const urlInfo = {
        "canonical-url": info.url,
        "matched-text": text,
        title: info.title,
        description: info.description,
        originalThumbnailUrl: info.image,
        "preview-type": info.video ? 1 : 0
      };
      if (opts.uploadImage) {
        const upload = async (url) => (await (0, import_messages.prepareWAMessageMedia)({ image: { stream: await fetchPreviewImage(url, fetchOpts, pageOrigin) } }, {
          upload: opts.uploadImage,
          mediaTypeOverride: "thumbnail-link",
          options: fetchOpts
        })).imageMessage;
        await Promise.all([
          info.image ? upload(info.image).then((imageMessage) => {
            urlInfo.jpegThumbnail = imageMessage?.jpegThumbnail ? Buffer.from(imageMessage.jpegThumbnail) : void 0;
            urlInfo.highQualityThumbnail = imageMessage;
          }, (error) => opts.logger?.debug({ err: error?.stack, url: previewLink }, "error in generating thumbnail")) : void 0,
          info.favicon ? upload(info.favicon).then((imageMessage) => {
            urlInfo.favicon = imageMessage;
          }, (error) => opts.logger?.debug({ err: error?.stack, url: previewLink }, "error in uploading favicon")) : void 0
        ]);
      } else {
        try {
          urlInfo.jpegThumbnail = info.image ? (await getCompressedJpegThumbnail(info.image, { ...opts, fetchOpts }, pageOrigin)).buffer : void 0;
        } catch (error) {
          opts.logger?.debug({ err: error.stack, url: previewLink }, "error in generating thumbnail");
        }
      }
      return urlInfo;
    }
  } catch (error) {
    if (!error.message.includes("receive a valid")) {
      throw error;
    }
  }
};
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  assertPublicHttpUrl,
  getUrlInfo
});

import { fetchPublicResource, getLinkPreview, limitBytes } from '../Addon/index.js';
import { prepareWAMessageMedia } from './messages.js';
import { extractImageThumb } from './messages-media.js';
const URL_PROTOCOL_REGEX = /^https?:\/\//;
const THUMBNAIL_WIDTH_PX = 192;
/**
 * Fetches a preview image (public addresses only) as a size-limited stream.
 * The image URL comes from the fetched page, so it goes through the same address check,
 * and gets the caller's headers only if it is on the origin the preview was requested for.
 */
const fetchPreviewImage = async (url, fetchOpts = {}, credentialOrigin) => {
    const { body } = await fetchPublicResource(url, fetchOpts, credentialOrigin);
    return limitBytes(body, fetchOpts.maxContentLength);
};
/** Fetches an image and generates a thumbnail for it */
const getCompressedJpegThumbnail = async (url, { thumbnailWidth, fetchOpts }, credentialOrigin) => {
    const stream = await fetchPreviewImage(url, fetchOpts, credentialOrigin);
    const result = await extractImageThumb(stream, thumbnailWidth ?? THUMBNAIL_WIDTH_PX);
    return result;
};
/**
 * Given a piece of text, checks for any URL present, generates link preview for the same and returns it
 * Return undefined if the fetch failed or no URL was found
 * @param text first matched URL in text
 * @returns the URL info required to generate link preview
 */
export const getUrlInfo = async (text, opts = {
    thumbnailWidth: THUMBNAIL_WIDTH_PX,
    fetchOpts: { timeout: 3000 }
}) => {
    try {
        const previewLink = URL_PROTOCOL_REGEX.test(text) ? text : 'https://' + text;
        const fetchOpts = opts.fetchOpts ?? { timeout: 3000 };
        const pageOrigin = new URL(previewLink).origin;
        const info = await getLinkPreview(previewLink, fetchOpts.timeout ?? 3000, { headers: fetchOpts.headers, dispatcher: fetchOpts.dispatcher, proxyUrl: fetchOpts.proxyUrl });
        if (info?.title) {
            const urlInfo = {
                'canonical-url': info.url,
                'matched-text': text,
                title: info.title,
                description: info.description,
                originalThumbnailUrl: info.image,
                'preview-type': info.video ? 1 : 0
            };
            if (opts.uploadImage) {
                // a failed image keeps the text preview
                const upload = async (url) => (await prepareWAMessageMedia({ image: { stream: await fetchPreviewImage(url, fetchOpts, pageOrigin) } }, {
                    upload: opts.uploadImage,
                    mediaTypeOverride: 'thumbnail-link',
                    options: fetchOpts
                })).imageMessage;
                await Promise.all([
                    info.image
                        ? upload(info.image).then(imageMessage => {
                            urlInfo.jpegThumbnail = imageMessage?.jpegThumbnail ? Buffer.from(imageMessage.jpegThumbnail) : undefined;
                            urlInfo.highQualityThumbnail = imageMessage;
                        }, error => opts.logger?.debug({ err: error?.stack, url: previewLink }, 'error in generating thumbnail'))
                        : undefined,
                    info.favicon
                        ? upload(info.favicon).then(imageMessage => {
                            urlInfo.favicon = imageMessage;
                        }, error => opts.logger?.debug({ err: error?.stack, url: previewLink }, 'error in uploading favicon'))
                        : undefined
                ]);
            }
            else {
                try {
                    urlInfo.jpegThumbnail = info.image ? (await getCompressedJpegThumbnail(info.image, { ...opts, fetchOpts }, pageOrigin)).buffer : undefined;
                }
                catch (error) {
                    opts.logger?.debug({ err: error.stack, url: previewLink }, 'error in generating thumbnail');
                }
            }
            return urlInfo;
        }
    }
    catch (error) {
        if (!error.message.includes('receive a valid')) {
            throw error;
        }
    }
};
export { assertPublicHttpUrl } from '../Addon/index.js';

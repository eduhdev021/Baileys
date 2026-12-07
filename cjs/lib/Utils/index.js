var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __reExport = (target, mod, secondTarget) => (__copyProps(target, mod, "default"), secondTarget && __copyProps(secondTarget, mod, "default"));
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);
var index_exports = {};
module.exports = __toCommonJS(index_exports);
__reExport(index_exports, require("./generics.js"), module.exports);
__reExport(index_exports, require("./decode-wa-message.js"), module.exports);
__reExport(index_exports, require("./messages.js"), module.exports);
__reExport(index_exports, require("./messages-media.js"), module.exports);
__reExport(index_exports, require("./sticker-reaction.js"), module.exports);
__reExport(index_exports, require("./buttons.js"), module.exports);
__reExport(index_exports, require("./audio-sticker.js"), module.exports);
__reExport(index_exports, require("./chat-theme.js"), module.exports);
__reExport(index_exports, require("./validate-connection.js"), module.exports);
__reExport(index_exports, require("./crypto.js"), module.exports);
__reExport(index_exports, require("./signal.js"), module.exports);
__reExport(index_exports, require("./noise-handler.js"), module.exports);
__reExport(index_exports, require("./history.js"), module.exports);
__reExport(index_exports, require("./chat-utils.js"), module.exports);
__reExport(index_exports, require("./lt-hash.js"), module.exports);
__reExport(index_exports, require("./auth-utils.js"), module.exports);
__reExport(index_exports, require("./use-multi-file-auth-state.js"), module.exports);
__reExport(index_exports, require("./use-single-file-auth-state.js"), module.exports);
__reExport(index_exports, require("./use-sqlite-auth-state.js"), module.exports);
__reExport(index_exports, require("./migrate-auth-state.js"), module.exports);
__reExport(index_exports, require("./make-mutex.js"), module.exports);
__reExport(index_exports, require("./lock-manager.js"), module.exports);
__reExport(index_exports, require("./reconnect.js"), module.exports);
__reExport(index_exports, require("./link-preview.js"), module.exports);
__reExport(index_exports, require("./event-buffer.js"), module.exports);
__reExport(index_exports, require("./process-message.js"), module.exports);
__reExport(index_exports, require("./message-addon.js"), module.exports);
__reExport(index_exports, require("./message-secret-crypto.js"), module.exports);
__reExport(index_exports, require("./rich-message-utils.js"), module.exports);
__reExport(index_exports, require("./message-retry-manager.js"), module.exports);
__reExport(index_exports, require("./browser-utils.js"), module.exports);
__reExport(index_exports, require("./companion-reg-client-utils.js"), module.exports);
__reExport(index_exports, require("./identity-change-handler.js"), module.exports);
__reExport(index_exports, require("./stanza-ack.js"), module.exports);
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  ...require("./generics.js"),
  ...require("./decode-wa-message.js"),
  ...require("./messages.js"),
  ...require("./messages-media.js"),
  ...require("./sticker-reaction.js"),
  ...require("./buttons.js"),
  ...require("./audio-sticker.js"),
  ...require("./chat-theme.js"),
  ...require("./validate-connection.js"),
  ...require("./crypto.js"),
  ...require("./signal.js"),
  ...require("./noise-handler.js"),
  ...require("./history.js"),
  ...require("./chat-utils.js"),
  ...require("./lt-hash.js"),
  ...require("./auth-utils.js"),
  ...require("./use-multi-file-auth-state.js"),
  ...require("./use-single-file-auth-state.js"),
  ...require("./use-sqlite-auth-state.js"),
  ...require("./migrate-auth-state.js"),
  ...require("./make-mutex.js"),
  ...require("./lock-manager.js"),
  ...require("./reconnect.js"),
  ...require("./link-preview.js"),
  ...require("./event-buffer.js"),
  ...require("./process-message.js"),
  ...require("./message-addon.js"),
  ...require("./message-secret-crypto.js"),
  ...require("./rich-message-utils.js"),
  ...require("./message-retry-manager.js"),
  ...require("./browser-utils.js"),
  ...require("./companion-reg-client-utils.js"),
  ...require("./identity-change-handler.js"),
  ...require("./stanza-ack.js")
});

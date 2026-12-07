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
var types_exports = {};
__export(types_exports, {
  AbstractSocketClient: () => AbstractSocketClient
});
module.exports = __toCommonJS(types_exports);
var import_node_events = require("node:events");
var import_node_url = require("node:url");
class AbstractSocketClient extends import_node_events.EventEmitter {
  constructor(url, config) {
    super({ captureRejections: true });
    this.url = url;
    this.config = config;
    this.setMaxListeners(0);
  }
  /**
   * Called when an async listener on this client rejects. Stanza listeners are async,
   * and without this a rejection is unhandled, which ends the process on default Node.
   * Set `onListenerError` to handle it; otherwise an 'error' event is emitted.
   */
  [import_node_events.captureRejectionSymbol](err, event) {
    if (this.onListenerError) {
      this.onListenerError(err, event);
    } else {
      this.emit("error", err);
    }
  }
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  AbstractSocketClient
});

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
var deprecation_exports = {};
__export(deprecation_exports, {
  emitBaileysWarning: () => emitBaileysWarning
});
module.exports = __toCommonJS(deprecation_exports);
const emitted = /* @__PURE__ */ new Set();
const emitBaileysWarning = (code, message, type = "DeprecationWarning") => {
  if (emitted.has(code))
    return false;
  emitted.add(code);
  if (process.env.BAILEYS_SILENCE_DEPRECATIONS === "1")
    return false;
  try {
    process.emitWarning(message, { type, code });
  } catch {
  }
  return true;
};
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  emitBaileysWarning
});

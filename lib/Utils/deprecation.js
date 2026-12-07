// Emits a process warning only once per code. Set BAILEYS_SILENCE_DEPRECATIONS=1 to silence them.
const emitted = new Set();
export const emitBaileysWarning = (code, message, type = 'DeprecationWarning') => {
    if (emitted.has(code))
        return false;
    emitted.add(code);
    if (process.env.BAILEYS_SILENCE_DEPRECATIONS === '1')
        return false;
    try {
        process.emitWarning(message, { type, code });
    }
    catch { }
    return true;
};

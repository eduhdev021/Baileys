import type { NoiseCertificateRoot } from '../Types/Socket.js';
/**
 * Verifies the certificate chain the server sends in its Noise hello (WAVerifyChainCertificateWA6):
 * intermediate issued+signed by the root, leaf issued+signed by the intermediate, and the leaf key
 * equal to the server static key of this handshake. Throws an HttpError (400) when any check fails.
 */
export function verifyNoiseCertificateChain(certChain: Uint8Array, serverStaticKey: Uint8Array, root?: NoiseCertificateRoot): void;
export function makeNoiseHandler({ keyPair: { private: privateKey, public: publicKey }, NOISE_HEADER, logger, routingInfo, certificateRoot }: {
    keyPair: {
        private: any;
        public: any;
    };
    NOISE_HEADER: any;
    logger: any;
    routingInfo: any;
    /** overrides WhatsApp's root for the server certificate check; only for test servers */
    certificateRoot?: NoiseCertificateRoot;
}): {
    encrypt: (plaintext: any) => any;
    decrypt: (ciphertext: any) => any;
    authenticate: (data: any) => void;
    mixIntoKey: (data: any) => void;
    finishInit: () => Promise<void>;
    processHandshake: ({ serverHello }: {
        serverHello: any;
    }, noiseKey: any) => any;
    encodeFrame: (data: any) => any;
    decodeFrame: (newData: any, onFrame: any) => Promise<void>;
};

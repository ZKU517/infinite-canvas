// crypto.randomUUID is only available in secure contexts (HTTPS/localhost). The NAS deployment is
// served over plain HTTP on a LAN IP, so provide a UUID v4 fallback backed by getRandomValues.
const cryptoObject = globalThis.crypto as Crypto & { randomUUID?: () => string };
if (cryptoObject && typeof cryptoObject.randomUUID !== "function") {
    Object.defineProperty(cryptoObject, "randomUUID", {
        configurable: true,
        writable: true,
        value: () => {
            const bytes = cryptoObject.getRandomValues(new Uint8Array(16));
            bytes[6] = (bytes[6] & 0x0f) | 0x40;
            bytes[8] = (bytes[8] & 0x3f) | 0x80;
            const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
            return hex.slice(0, 8) + "-" + hex.slice(8, 12) + "-" + hex.slice(12, 16) + "-" + hex.slice(16, 20) + "-" + hex.slice(20);
        },
    });
}

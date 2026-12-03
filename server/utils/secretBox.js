// Secrets the server must be able to read back (WhatsApp gateway keys, mailbox passwords), sealed with
// AES-256-GCM. The key derives from WHATSAPP_SECRET (else JWT_SECRET): changing it means everyone links their
// WhatsApp and connects their mailbox again. The "wa-box:" label predates mailboxes; keep it or every stored key breaks.
const crypto = require("crypto");

const SECRET = process.env.WHATSAPP_SECRET || process.env.JWT_SECRET || "";
const boxKey = crypto.createHash("sha256").update(`wa-box:${SECRET}`).digest();

const seal = (text) => {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv("aes-256-gcm", boxKey, iv);
    const data = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
    return [iv, cipher.getAuthTag(), data].map((b) => b.toString("base64")).join(".");
};

const open = (sealed) => {
    try {
        const [iv, tag, data] = String(sealed).split(".").map((s) => Buffer.from(s, "base64"));
        const decipher = crypto.createDecipheriv("aes-256-gcm", boxKey, iv);
        decipher.setAuthTag(tag);
        return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
    } catch {
        return null;
    }
};

module.exports = { seal, open, boxKey };

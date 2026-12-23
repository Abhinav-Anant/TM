/**
 * Messages to customers. They go from the staff member's linked WhatsApp, else the shop's number; without a gateway
 * nothing is sent. `transport` is replaceable so tests never reach a gateway.
 */
const { sendWhatsApp } = require("../../utils/whatsapp.js");

const messages = {
    transport: sendWhatsApp,
    /** Resolves to "sent", "not-linked" or "failed"; a linked-phone failure falls back to the shop number. */
    send: async (to, text, from) => {
        const result = await messages.transport({ to, text, from });
        return result === "not-linked" && from ? messages.transport({ to, text }) : result;
    },
};
module.exports = messages;

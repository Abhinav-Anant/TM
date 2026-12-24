/** The manager chat for this app: the engine (chat.js) with this app's lookups. */
const ai = require("./ai.js");
const { createChat } = require("./chat.js");
const { lookups, pages, context, appNote } = require("./chatLookups.js");

module.exports = createChat({ ai, lookups, pages, context, appNote });

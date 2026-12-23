/**
 * Which industry this installation is. One installation is one edition (EDITION in .env): ISP is the default and is
 * the app as it always was; an industry edition swaps the screens departments grant and mounts its own API.
 */
const EDITIONS = {
    isp: { modules: ["sales", "leads"] },
    // Every signed-in person gets the jewellery screens; the routes gate who may change what.
    jewellery: { modules: [], always: ["jewellery"], api: () => require("./jewellery/routes.js"), mount: "/api/jewellery", openSunday: true, scan: () => require("./jewellery/recurring.js").spawnMissed() },
};

const current = () => {
    const name = String(process.env.EDITION || "isp").trim().toLowerCase();
    if (!EDITIONS[name]) throw new Error(`Unknown EDITION "${name}". Use one of: ${Object.keys(EDITIONS).join(", ")}`);
    return { name, always: [], ...EDITIONS[name] };
};

module.exports = { current };

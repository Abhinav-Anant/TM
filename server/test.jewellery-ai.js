/** The shop's AI helpers, against a stand-in AI service: nothing is saved without a person, and facts come from the app. */
const assert = require("assert");
const http = require("http");
const mongoose = require("mongoose");
const { MongoMemoryServer } = require("mongodb-memory-server");

(async () => {
    const calls = [];
    let reply = () => "- All quiet.";
    let stop = "end_turn";
    const fake = http.createServer((req, res) => {
        let body = "";
        req.on("data", (c) => { body += c; });
        req.on("end", () => {
            const request = JSON.parse(body);
            calls.push(request);
            res.writeHead(200, { "content-type": "application/json" });
            res.end(JSON.stringify({
                id: "msg_1", type: "message", role: "assistant", model: request.model, stop_reason: stop,
                content: [{ type: "text", text: reply(request) }], usage: { input_tokens: 100, output_tokens: 20 },
            }));
        });
    });
    await new Promise((done) => fake.listen(0, "127.0.0.1", done));
    process.env.EDITION = "jewellery";
    process.env.ANTHROPIC_API_KEY = "test-key";
    process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${fake.address().port}`;
    const mongo = await MongoMemoryServer.create();
    await mongoose.connect(mongo.getUri("jw_ai"));
    const m = require("./editions/jewellery/models.js");
    const service = require("./editions/jewellery/service.js");
    const shop = require("./editions/jewellery/ai.js");
    const ai = require("./utils/ai.js");
    try {
        await Promise.all(Object.values(mongoose.models).map((x) => x.init()));
        const today = service.today();
        const owner = { _id: new mongoose.Types.ObjectId(), role: "admin" };
        await m.Rate.create({ date: today, gold24: 10000, gold22: 9000, gold18: 7500, silver: 100 });
        const c = await m.Customer.create({ name: "Anita Sharma", phone: "919000000001" });
        const item = await m.Item.create({ tag: "T1", name: "Ring", category: "Ring", metal: "gold", purity: "22K", grossWt: 1, netWt: 1, makingType: "flat", making: 0 });
        await service.createBill({ customer: String(c._id), items: [String(item._id)] }, owner);

        const briefing = await shop.briefing(owner);
        assert.strictEqual(briefing.summary.text, "- All quiet.");
        assert.strictEqual(briefing.facts.salesToday.total, 9270);
        const sent = JSON.stringify(calls[0]);
        assert.ok(sent.includes("9270") && !sent.includes("919000000001"), "figures go to the AI, phone numbers do not");

        reply = () => "You sold one ring.";
        assert.strictEqual((await shop.ask("What sold this month?", owner)).summary.text, "You sold one ring.");
        assert.ok(JSON.stringify(calls.at(-1)).includes("What sold this month?"));
        await assert.rejects(shop.ask("", owner), /Question/);

        reply = () => "Namaste Anita, happy birthday from all of us.";
        assert.strictEqual((await shop.draftMessage({ customer: String(c._id), occasion: "Birthday" }, owner)).text, "Namaste Anita, happy birthday from all of us.");
        assert.strictEqual(await m.Customer.countDocuments({ messagedOn: today }), 0, "a draft is not sent");

        // A supplier's bill photo becomes lines to check, never stock on its own.
        reply = () => JSON.stringify({ supplier: "Mehta Bullion", billNo: "MB-7", date: "2026-02-30", lines: [
            { name: "Bangle", category: "Bangle", metal: "gold", purity: "22K", grossWt: 10.5, netWt: 10.2, quantity: 2 },
            { name: "Chain", category: "Chain", metal: "gold", purity: "21K", grossWt: -4, netWt: 0, quantity: 500 },
        ] });
        const draft = await shop.readSupplierBill({ buffer: Buffer.from("fake"), mimetype: "image/png" }, owner);
        assert.deepStrictEqual([draft.supplier, draft.billNo, draft.date], ["Mehta Bullion", "MB-7", ""]);
        assert.deepStrictEqual(draft.lines[1], { name: "Chain", category: "Chain", metal: "gold", purity: "", grossWt: 0, netWt: 0, quantity: 50 });
        const request = calls.at(-1);
        assert.strictEqual(request.output_config.format.type, "json_schema");
        assert.strictEqual(request.messages[0].content[0].source.media_type, "image/png");
        assert.strictEqual(await m.Item.countDocuments(), 1);
        await assert.rejects(shop.readSupplierBill(undefined, owner), /photo/);

        reply = () => JSON.stringify({ type: "Repair", customerName: "Meena", phone: "90000 00002", description: "Fix the clasp", dueDate: "2027-01-05", advance: 200, estWeight: 0, purity: "22K" });
        const job = await shop.draftJob("Meena 90000 00002 wants the clasp fixed by 5 Jan, gave 200", owner);
        assert.deepStrictEqual([job.type, job.phone, job.advance, job.dueDate], ["Repair", "919000000002", 200, "2027-01-05"]);
        assert.strictEqual(await m.Job.countDocuments(), 0);

        stop = "max_tokens";
        await assert.rejects(shop.draftJob("x y z", owner), /Try again/);
        stop = "end_turn";

        // Over HTTP: management only; counter staff get no AI.
        process.env.JWT_SECRET = "test-secret";
        const express = require("express");
        const jwt = require("jsonwebtoken");
        const User = require("./model/user.model.js");
        const app = express();
        app.use(express.json());
        app.use("/api/jewellery", require("./editions/jewellery/routes.js"));
        const server = await new Promise((done) => { const x = app.listen(0, "127.0.0.1", () => done(x)); });
        const as = async (role) => {
            const user = await User.create({ name: role, email: `${role}@demo.example`, password: "x", role });
            const token = jwt.sign({ id: user._id, tv: 0 }, process.env.JWT_SECRET);
            return (path, body) => fetch(`http://127.0.0.1:${server.address().port}/api/jewellery${path}`, {
                method: body ? "POST" : "GET", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: body && JSON.stringify(body),
            });
        };
        const boss = await as("admin");
        const clerk = await as("member");
        for (const [path, body] of [["/ai/briefing"], ["/ai/ask", { question: "x" }], ["/ai/message", {}], ["/ai/job-draft", { text: "x" }], ["/ai/read-bill", {}]]) {
            assert.strictEqual((await clerk(path, body)).status, 403, path);
        }
        reply = () => "- Fine.";
        assert.strictEqual((await (await boss("/ai/briefing?refresh=1")).json()).summary.text, "- Fine.");
        stop = "refusal";
        const failed = await boss("/ai/job-draft", { text: "ring" });
        assert.deepStrictEqual([failed.status, (await failed.json()).reason], [503, "failed"]);
        stop = "end_turn";
        server.close();

        await ai.updateSettings({ shop: false });
        await assert.rejects(shop.draftJob("x y z", owner), /turned off/);
        const off = await shop.briefing(owner, true);
        assert.strictEqual(off.summary, null);
        assert.ok(off.facts.salesToday, "the figures still show with AI off");
        assert.strictEqual((await ai.monthUsage()).byFeature.shop.requests, calls.length);
        console.log("jewellery AI: all checks passed");
    } finally {
        await mongoose.disconnect();
        await mongo.stop();
        fake.close();
    }
})().catch((error) => { console.error(error); process.exit(1); });

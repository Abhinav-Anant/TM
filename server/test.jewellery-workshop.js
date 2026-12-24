/** Job cards: advance, the ready message, billing a job. node server/test.jewellery-workshop.js */
const assert = require("assert");
const mongoose = require("mongoose");
const { MongoMemoryServer } = require("mongodb-memory-server");

(async () => {
    process.env.EDITION = "jewellery";
    const mongo = await MongoMemoryServer.create();
    await mongoose.connect(mongo.getUri("jw_workshop"));
    const m = require("./editions/jewellery/models.js");
    const service = require("./editions/jewellery/service.js");
    const workshop = require("./editions/jewellery/workshop.js");
    const messages = require("./editions/jewellery/messages.js");
    const sent = [];
    messages.transport = async (message) => { sent.push(message); return "sent"; }; // no gateway in tests
    try {
        await Promise.all(Object.values(mongoose.models).map((x) => x.init()));
        const today = service.today();
        const owner = { _id: new mongoose.Types.ObjectId(), role: "admin" };
        await m.Rate.create({ date: today, gold24: 10000, gold22: 9000, gold18: 7500, silver: 100 });
        const c = await m.Customer.create({ name: "Anita", phone: "919000000001", address: "Jaipur" });
        const card = { type: "Repair", customer: String(c._id), description: "Fix clasp", dueDate: today,
            photos: ["/api/files/0123456789abcdef01234567/clasp.jpg"], stones: [{ name: "Ruby", count: 2, carat: 0.4 }] };

        await assert.rejects(workshop.saveJob(null, { ...card, photos: ["https://evil.example/x.png"] }, owner), /photo/i);
        await assert.rejects(workshop.saveJob(null, { ...card, advance: 200000, advanceMode: "Cash" }, owner), /cash/i);
        const job = await workshop.saveJob(null, { ...card, advance: 500, advanceMode: "Cash" }, owner);
        assert.deepStrictEqual([job.number, job.stones[0].name, job.photos.length], ["JOB-00001", "Ruby", 1]);
        const cashToday = async () => (await m.CashDay.findById(`${c._id}:${today}`).lean())?.total || 0;
        assert.strictEqual(await cashToday(), 500);
        await workshop.saveJob(String(job._id), { ...card, advance: 800, advanceMode: "Cash" }, owner);
        assert.strictEqual(await cashToday(), 800);

        // Ready tells the customer once.
        await workshop.setStatus(String(job._id), "Ready", owner);
        await workshop.setStatus(String(job._id), "Quality check", owner);
        await workshop.setStatus(String(job._id), "Ready", owner);
        assert.strictEqual(sent.length, 1);
        assert.ok(sent[0].to === c.phone && sent[0].text.includes("JOB-00001"));

        // Billing a repair: 5% tax, the advance counts as paid, only once.
        const two = await Promise.allSettled([1, 2].map(() => workshop.billJob(String(job._id), { amount: 1000, payments: [{ mode: "UPI", amount: 250 }] }, owner)));
        assert.deepStrictEqual(two.map((r) => r.status).sort(), ["fulfilled", "rejected"]);
        const bill = two.find((r) => r.status === "fulfilled").value;
        assert.deepStrictEqual([bill.gstRate, bill.total, bill.paid, bill.balance, bill.lines[0].hsn], [5, 1050, 1050, 0, "9988"]);
        assert.strictEqual((await m.Job.findById(job._id).lean()).status, "Delivered");
        await assert.rejects(workshop.saveJob(String(job._id), card, owner), /billed/);
        await service.cancelBill(String(bill._id));
        assert.deepStrictEqual([(await m.Job.findById(job._id).lean()).status, (await m.Job.findById(job._id).lean()).bill], ["Ready", null]);
        assert.strictEqual(await cashToday(), 800, "the advance stays with the job");

        // A custom order is goods: metal at today's rate plus making, 3%.
        const order = await workshop.saveJob(null, { ...card, type: "Custom order", purity: "22K", advance: 50000, advanceMode: "UPI" }, owner);
        const sale = await workshop.billJob(String(order._id), { netWt: 10, making: 5000, stoneCharge: 1000 }, owner);
        assert.deepStrictEqual([sale.gstRate, sale.total, sale.balance, sale.lines[0].hsn], [3, 98880, 48880, "7113"]);

        // Cancelling a job gives the cash allowance back.
        const gone = await workshop.saveJob(null, { ...card, advance: 100, advanceMode: "Cash" }, owner);
        await workshop.setStatus(String(gone._id), "Cancelled", owner);
        assert.strictEqual(await cashToday(), 800);
        console.log("jewellery workshop: all checks passed");
    } finally {
        await mongoose.disconnect();
        await mongo.stop();
    }
})().catch((error) => { console.error(error); process.exit(1); });

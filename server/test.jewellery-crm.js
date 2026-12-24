/** Customer history, enquiries, messages, reports, Tally export, digest day and missed recurring tasks. */
const assert = require("assert");
const mongoose = require("mongoose");
const { MongoMemoryServer } = require("mongodb-memory-server");

(async () => {
    process.env.EDITION = "jewellery";
    const mongo = await MongoMemoryServer.create();
    await mongoose.connect(mongo.getUri("jw_crm"));
    const m = require("./editions/jewellery/models.js");
    const service = require("./editions/jewellery/service.js");
    const crm = require("./editions/jewellery/crm.js");
    const reports = require("./editions/jewellery/reports.js");
    const messages = require("./editions/jewellery/messages.js");
    const Task = require("./model/task.model.js");
    const { spawnMissed } = require("./editions/jewellery/recurring.js");
    const sent = [];
    messages.transport = async (message) => { sent.push(message); return "sent"; };
    try {
        await Promise.all(Object.values(mongoose.models).map((x) => x.init()));
        const today = service.today();
        const owner = { _id: new mongoose.Types.ObjectId(), role: "admin" };
        const clerk = { _id: new mongoose.Types.ObjectId(), role: "member" };
        await m.Rate.create({ date: today, gold24: 10000, gold22: 9000, gold18: 7500, silver: 100 });
        await service.saveShop({ name: "Soni & Sons <Jaipur>", gstin: "08ABCDE1234F1Z5" });
        const c = await m.Customer.create({ name: "Anita", phone: "919000000001", address: "Jaipur" });
        const item = await m.Item.create({ tag: "T1", name: "Ring", category: "Ring", metal: "gold", purity: "22K", grossWt: 1, netWt: 1, makingType: "flat", making: 0 });
        const bill = await service.createBill({ customer: String(c._id), items: [String(item._id)], payments: [{ mode: "UPI", amount: 9270 }] }, owner);

        const history = await crm.history(String(c._id), owner);
        assert.deepStrictEqual([history.bills[0].number, history.spent], [bill.number, 9270]);
        assert.strictEqual((await crm.history(String(c._id), clerk)).spent, undefined, "totals are for management");

        await assert.rejects(crm.saveEnquiry(null, { name: "Ravi" }, clerk), /mobile/);
        const e = await crm.saveEnquiry(null, { name: "Ravi", phone: "9000000002", interest: "Bridal set", occasion: "Wedding", followUp: today }, clerk);
        assert.strictEqual(e.stage, "New");
        assert.strictEqual((await crm.dueFollowUps(clerk)).length, 1);
        await crm.saveEnquiry(String(e._id), { stage: "Lost" }, clerk);
        assert.strictEqual((await crm.dueFollowUps(clerk)).length, 0);

        // Messages are sent by a person, once a day to each customer.
        assert.deepStrictEqual(await crm.message({ customers: [String(c._id)], text: "Wedding collection is in" }, owner), { sent: 1, skipped: 0, failed: 0 });
        assert.deepStrictEqual(await crm.message({ customers: [String(c._id)], text: "Again" }, owner), { sent: 0, skipped: 1, failed: 0 });
        await assert.rejects(crm.message({ customers: Array(51).fill(String(c._id)), text: "x" }, owner), /50/);
        assert.strictEqual(sent.length, 1);

        // A return shows as a negative row and comes off the tax.
        const other = await m.Item.create({ tag: "T2", name: "Ring", category: "Ring", metal: "gold", purity: "22K", grossWt: 2, netWt: 2, makingType: "flat", making: 0 });
        const second = await service.createBill({ customer: String(c._id), items: [String(other._id)] }, owner);
        await service.returnItems(String(second._id), { items: [String(other._id)] }, owner);
        const register = await reports.salesRegister({ from: today, to: today });
        assert.deepStrictEqual(register.map((r) => r.total), [9270, 18540, -18540]);
        const gst = await reports.gstSummary({ from: today, to: today });
        assert.deepStrictEqual(gst.rows, [{ rate: 3, taxable: 9000, cgst: 135, sgst: 135, igst: 0 }]);
        assert.strictEqual((await service.dashboard()).sales.today.total, 9270);
        assert.strictEqual((await reports.stockValue()).total, 18000);
        const xml = await reports.tallyXml({ from: today, to: today });
        assert.ok(xml.includes("<VOUCHERTYPENAME>Sales</VOUCHERTYPENAME>") && xml.includes("<VOUCHERTYPENAME>Credit Note</VOUCHERTYPENAME>"));
        assert.ok(xml.includes(bill.number) && !xml.includes("<Jaipur>"), "names are escaped");
        // Every voucher balances: debits and credits sum to zero.
        for (const voucher of xml.split("<VOUCHER ").slice(1)) {
            const sum = [...voucher.matchAll(/<AMOUNT>(-?[\d.]+)<\/AMOUNT>/g)].reduce((n, x) => n + Number(x[1]), 0);
            assert.ok(Math.abs(sum) < 0.001, `voucher off by ${sum}`);
        }

        // A repeating task whose day passed gets its next copy anyway.
        const boss = new mongoose.Types.ObjectId();
        await Task.create({ title: "Count trays", description: "x", createdBy: [boss], assignedTo: [boss], recurrence: "daily", dueDate: new Date(Date.now() - 3 * 86400000) });
        assert.strictEqual(await spawnMissed(), 1);
        assert.strictEqual(await spawnMissed(), 0);
        assert.strictEqual(await Task.countDocuments(), 2);
        console.log("jewellery customers and reports: all checks passed");
    } finally {
        await mongoose.disconnect();
        await mongo.stop();
    }
})().catch((error) => { console.error(error); process.exit(1); });

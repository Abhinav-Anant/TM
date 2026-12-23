/** Money and privacy rules found in review. node server/test.jewellery-review.js */
const assert = require("assert");
const mongoose = require("mongoose");
const { MongoMemoryServer } = require("mongodb-memory-server");

(async () => {
    process.env.EDITION = "jewellery";
    const mongo = await MongoMemoryServer.create();
    await mongoose.connect(mongo.getUri("jw_review"));
    const m = require("./editions/jewellery/models.js");
    const service = require("./editions/jewellery/service.js");
    const workshop = require("./editions/jewellery/workshop.js");
    const schemes = require("./editions/jewellery/schemes.js");
    const buying = require("./editions/jewellery/buying.js");
    const stock = require("./editions/jewellery/stock.js");
    const crm = require("./editions/jewellery/crm.js");
    const reports = require("./editions/jewellery/reports.js");
    const { date } = require("./editions/jewellery/input.js");
    const messages = require("./editions/jewellery/messages.js");
    messages.transport = async () => "sent";
    try {
        await Promise.all(Object.values(mongoose.models).map((x) => x.init()));
        const today = service.today();
        const owner = { _id: new mongoose.Types.ObjectId(), role: "admin" };
        const clerk = { _id: new mongoose.Types.ObjectId(), role: "member" };
        await m.Rate.create({ date: today, gold24: 10000, gold22: 9000, gold18: 7500, silver: 100 });
        let phone = 919000000100;
        const person = () => m.Customer.create({ name: "Test", phone: String(phone += 1), address: "Jaipur" });
        let tag = 0;
        const piece = (netWt = 1, making = 0) => m.Item.create({ tag: `R${tag += 1}`, name: "Ring", category: "Ring", metal: "gold", purity: "22K",
            grossWt: netWt, netWt, makingType: "flat", making });
        const cashOn = async (c, day = today) => (await m.CashDay.findById(`${c._id}:${day}`).lean())?.total || 0;
        const card = (c, extra = {}) => ({ type: "Repair", customer: String(c._id), description: "Fix clasp", dueDate: today, ...extra });

        // A cancelled card is closed for good, and its cash allowance comes back once.
        const a = await person();
        const job = await workshop.saveJob(null, card(a, { advance: 1000, advanceMode: "Cash" }), owner);
        await Promise.allSettled([1, 2].map(() => workshop.setStatus(String(job._id), "Cancelled", owner)));
        assert.strictEqual(await cashOn(a), 0, "given back once");
        await assert.rejects(workshop.saveJob(String(job._id), card(a, { advance: 1, advanceMode: "Cash" }), owner), /cancelled/i);
        assert.strictEqual(await cashOn(a), 0);
        const cancelled = await m.Job.findById(job._id).lean();
        assert.deepStrictEqual([cancelled.refund.amount, cancelled.refund.mode, cancelled.refund.date], [1000, "Cash", today]);

        // Raising a large cash advance only needs room for the new figure.
        const b = await person();
        const big = await workshop.saveJob(null, card(b, { advance: 150000, advanceMode: "Cash" }), owner);
        await workshop.saveJob(String(big._id), card(b, { advance: 160000, advanceMode: "Cash" }), owner);
        assert.strictEqual(await cashOn(b), 160000);
        await assert.rejects(workshop.saveJob(String(big._id), card(b, { advance: 200000, advanceMode: "Cash" }), owner), /cash/i);
        assert.strictEqual(await cashOn(b), 160000);
        // The limit is on the whole job too, not only on the day.
        await m.Job.updateOne({ _id: big._id }, { advanceDate: service.today(-1) });
        await assert.rejects(workshop.billJob(String(big._id), { amount: 250000, payments: [{ mode: "Cash", amount: 50000 }], pan: "ABCDE1234F" }, owner), /cash/i);

        // An advance bigger than the bill is paid back and recorded, never dropped.
        const c = await person();
        const over = await workshop.saveJob(null, card(c, { advance: 5000 }), owner);
        const small = await workshop.billJob(String(over._id), { amount: 1000 }, owner);
        assert.deepStrictEqual([small.total, small.paid, small.refundDue], [1050, 1050, 3950]);
        assert.strictEqual((await m.Job.findById(over._id).lean()).refund.amount, 3950);
        await service.cancelBill(String(small._id));
        const again = await workshop.billJob(String(over._id), { amount: 2000 }, owner);
        assert.deepStrictEqual([again.total, again.paid, again.balance, again.refundDue || 0], [2100, 1050, 1050, 0], "what was paid back is not counted again");

        // One bill cannot be paid two lakh in cash by spreading it over days.
        const d = await person();
        const chain = await piece(30);
        const sale = await service.createBill({ customer: String(d._id), items: [String(chain._id)], pan: "ABCDE1234F", payments: [{ mode: "Cash", amount: 150000 }] }, owner);
        await m.CashDay.deleteMany({ _id: `${d._id}:${today}` });
        await assert.rejects(service.addPayment(String(sale._id), { mode: "Cash", amount: 60000 }), /cash/i);
        assert.strictEqual(await cashOn(d), 0);
        assert.ok(await service.addPayment(String(sale._id), { mode: "Cash", amount: 40000 }));

        // Schemes: no paying ahead, nothing after a year, and the bonus is never refunded as money.
        const e = await person();
        const plan = await schemes.join({ customer: String(e._id), monthly: 9000, months: 2, bonus: 9000 }, owner);
        await schemes.pay(String(plan._id), { mode: "UPI" });
        await assert.rejects(schemes.pay(String(plan._id), { mode: "UPI" }), /next instalment/i);
        await m.Scheme.updateOne({ _id: plan._id }, { startDate: service.today(-400) });
        await assert.rejects(schemes.pay(String(plan._id), { mode: "UPI" }), /year/i);
        await m.Scheme.updateOne({ _id: plan._id }, { startDate: service.today(-35) });
        await schemes.pay(String(plan._id), { mode: "UPI" });
        const gold = await piece(3);
        const redeemed = await service.createBill({ customer: String(e._id), items: [String(gold._id)], schemeId: String(plan._id), payments: [{ mode: "UPI", amount: 810 }] }, owner);
        assert.deepStrictEqual([redeemed.total, redeemed.paid], [27810, 27810]);
        const note = await service.returnItems(String(redeemed._id), { items: [String(gold._id)] }, owner);
        assert.deepStrictEqual([note.total, note.bonusKept, note.refund], [27810, 9000, 18810]);
        const empty = await schemes.join({ customer: String(e._id), monthly: 1000, months: 11 }, owner);
        const spare = await piece();
        await assert.rejects(service.createBill({ customer: String(e._id), items: [String(spare._id)], schemeId: String(empty._id) }, owner), /nothing/i);

        // Returning every piece one at a time credits exactly the bill.
        const f = await person();
        const trio = [await piece(1.111, 7), await piece(1.111, 7), await piece(1.111, 7)];
        const three = await service.createBill({ customer: String(f._id), items: trio.map((p) => String(p._id)) }, owner);
        for (const p of trio) await service.returnItems(String(three._id), { items: [String(p._id)] }, owner);
        assert.strictEqual((await m.Bill.findById(three._id).lean()).returned, three.total);

        // Counter staff: old gold comes from a recorded purchase, at the card's rate.
        const g = await person();
        const band = await piece();
        await assert.rejects(service.createBill({ customer: String(g._id), items: [String(band._id)], oldGoldValue: 9270 }, clerk), /record the old gold/i);
        const bought = await buying.buyOldGold({ customer: String(g._id), netWt: 1, grossWt: 1, purityPct: 100, rate: 99999, settlement: "Exchange", idType: "PAN", idNumber: "ABCDE1234F" }, clerk);
        assert.deepStrictEqual([bought.rate, bought.value], [10000, 10000]);

        // Counter staff see only their own bills in a customer's past, and no one else's ID.
        const h = await person();
        const one = await piece();
        const two = await piece();
        await service.createBill({ customer: String(h._id), items: [String(one._id)] }, owner);
        const mine = await service.createBill({ customer: String(h._id), items: [String(two._id)] }, clerk);
        await service.createEstimate({ customer: String(h._id), items: [String((await piece())._id)] }, owner);
        await buying.buyOldGold({ customer: String(h._id), netWt: 1, grossWt: 1, purityPct: 90, rate: 10000, settlement: "Exchange", idType: "PAN", idNumber: "ABCDE1234F" }, owner);
        const seen = await crm.history(String(h._id), clerk);
        assert.deepStrictEqual([seen.bills.map((x) => x.number), seen.estimates.length, seen.returns.length, seen.oldGold.length, seen.spent], [[mine.number], 0, 0, 0, undefined]);
        const all = await crm.history(String(h._id), owner);
        assert.deepStrictEqual([all.bills.length, all.estimates.length, all.oldGold.length], [2, 1, 1]);

        // Cancelled bills stay in the sales register, at zero, so numbers have no gaps.
        await service.cancelBill(String(mine._id));
        const row = (await reports.salesRegister({})).find((r) => r.number === mine.number);
        assert.deepStrictEqual([row.type, row.total, row.taxable], ["Cancelled", 0, 0]);

        assert.throws(() => date("2026-02-30", "Date"), /date/);

        // Whoever scanned a count cannot also check it.
        await piece();
        const count = await stock.startCount({}, owner);
        await stock.scan(String(count._id), "R1", clerk);
        await stock.finishCount(String(count._id));
        await assert.rejects(stock.verifyCount(String(count._id), clerk), /someone else/);
        console.log("jewellery review fixes: all checks passed");
    } finally {
        await mongoose.disconnect();
        await mongo.stop();
    }
})().catch((error) => { console.error(error); process.exit(1); });

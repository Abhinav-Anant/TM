/** Loose lots, stock count, opening/closing checklists, buying, schemes, hallmarking. node server/test.jewellery-stock.js */
const assert = require("assert");
const mongoose = require("mongoose");
const { MongoMemoryServer } = require("mongodb-memory-server");

(async () => {
    process.env.EDITION = "jewellery";
    const mongo = await MongoMemoryServer.create();
    await mongoose.connect(mongo.getUri("jw_stock"));
    const m = require("./editions/jewellery/models.js");
    const service = require("./editions/jewellery/service.js");
    const stock = require("./editions/jewellery/stock.js");
    const buying = require("./editions/jewellery/buying.js");
    const schemes = require("./editions/jewellery/schemes.js");
    try {
        await Promise.all(Object.values(mongoose.models).map((x) => x.init()));
        const today = service.today();
        const owner = { _id: new mongoose.Types.ObjectId(), role: "admin" };
        const clerk = { _id: new mongoose.Types.ObjectId(), role: "member" };
        await m.Rate.create({ date: today, gold24: 10000, gold22: 9000, gold18: 7500, silver: 100 });
        const c = await m.Customer.create({ name: "Anita", phone: "919000000001", address: "Jaipur" });
        let n = 0;
        const piece = (tray = "A") => m.Item.create({ tag: `T${++n}`, name: "Ring", category: "Ring", metal: "gold", purity: "22K", grossWt: 1, netWt: 1, makingType: "flat", making: 0, tray });

        // Loose metal and stones never go below zero.
        const lot = await stock.saveLot(null, { name: "22K wire", kind: "Metal", unit: "g", purity: "22K" });
        await stock.moveLot(String(lot._id), { type: "In", qty: 10 }, owner);
        const moves = await Promise.allSettled([1, 2].map(() => stock.moveLot(String(lot._id), { type: "Out", qty: 7 }, owner)));
        assert.deepStrictEqual(moves.map((r) => r.status).sort(), ["fulfilled", "rejected"]);
        assert.strictEqual((await stock.lots())[0].qty, 3);

        // A count compares what was scanned with what should be there, and someone else signs it off.
        const [a, b] = [await piece(), await piece()];
        const elsewhere = await piece("B");
        const count = await stock.startCount({ tray: "A" }, clerk);
        await assert.rejects(stock.startCount({ tray: "A" }, clerk), /already open/);
        await stock.scan(String(count._id), " t1 ");
        await stock.scan(String(count._id), "T1");
        await stock.scan(String(count._id), elsewhere.tag);
        await assert.rejects(stock.scan(String(count._id), "NOPE"), /No piece/);
        const done = await stock.finishCount(String(count._id));
        assert.deepStrictEqual([done.scanned.length, done.missing, done.unexpected], [2, [b.tag], [elsewhere.tag]]);
        await assert.rejects(stock.verifyCount(String(count._id), clerk), /someone else/);
        assert.ok((await stock.verifyCount(String(count._id), owner)).verifiedAt);

        // Opening checklist: every line ticked, then checked by a second person.
        const list = await stock.checklist("Opening");
        assert.ok(list.lines.length >= 3);
        await assert.rejects(stock.signChecklist(String(list._id), owner), /ticked/);
        for (let i = 0; i < list.lines.length; i += 1) await stock.tick(String(list._id), { line: i, done: true }, clerk);
        await assert.rejects(stock.signChecklist(String(list._id), clerk), /someone else/);
        assert.ok((await stock.signChecklist(String(list._id), owner)).checkedAt);

        // Buying old gold: ID recorded (Aadhaar only by its last four), used once against a bill.
        const sale = { customer: String(c._id), netWt: 5, grossWt: 5, purityPct: 90, deductionPct: 2, rate: 10000, settlement: "Exchange", idType: "Aadhaar", idNumber: "1234 5678 9012" };
        await assert.rejects(buying.buyOldGold({ ...sale, idNumber: "" }, owner), /ID/);
        await assert.rejects(buying.buyOldGold({ ...sale, netWt: 30, grossWt: 30, settlement: "Cash" }, owner), /cash/i);
        const old = await buying.buyOldGold(sale, owner);
        assert.deepStrictEqual([old.number, old.value, old.idNumber], ["OG-00001", 44100, "XXXX9012"]);
        const big = await m.Item.create({ tag: "BIG", name: "Chain", category: "Chain", metal: "gold", purity: "22K", grossWt: 10, netWt: 10, makingType: "flat", making: 0 });
        const bill = await service.createBill({ customer: String(c._id), items: [String(big._id)], oldGoldId: String(old._id) }, owner);
        assert.deepStrictEqual([bill.oldGoldValue, bill.total], [44100, 48600]);
        await assert.rejects(service.createBill({ customer: String(c._id), items: [String(a._id)], oldGoldId: String(old._id) }, owner), /already used/);
        assert.strictEqual((await m.Item.findById(a._id).lean()).status, "In stock");
        await service.cancelBill(String(bill._id));
        assert.strictEqual((await buying.oldGoldList())[0].bill, null, "a cancelled bill frees the old gold");

        // Supplier purchases and what is still owed.
        const supplier = await buying.saveSupplier(null, { name: "Bullion Co", phone: "919000000009" });
        const purchase = await buying.purchase({ supplier: String(supplier._id), billNo: "B-7", description: "Gold bar", weight: 100, amount: 900000, gst: 27000, paid: 500000 }, owner);
        assert.deepStrictEqual([purchase.total, purchase.balance], [927000, 427000]);
        await assert.rejects(buying.payPurchase(String(purchase._id), { amount: 500000 }), /due/);
        assert.strictEqual((await buying.payPurchase(String(purchase._id), { amount: 427000 })).balance, 0);

        // Savings scheme: at most eleven months; the bonus only when all are paid; redeemed on a bill, once.
        await assert.rejects(schemes.join({ customer: String(c._id), monthly: 1000, months: 12 }, owner), /11/);
        const s = await schemes.join({ customer: String(c._id), monthly: 1000, months: 2, bonus: 500 }, owner);
        await m.Scheme.updateOne({ _id: s._id }, { startDate: service.today(-40) });
        await schemes.pay(String(s._id), { mode: "Cash" });
        assert.strictEqual(schemes.value(await schemes.get(String(s._id))), 1000);
        await schemes.pay(String(s._id), { mode: "UPI" });
        await assert.rejects(schemes.pay(String(s._id), { mode: "UPI" }), /paid|matured/i);
        assert.strictEqual(schemes.value(await schemes.get(String(s._id))), 2500);
        const ring = await piece();
        const redeemed = await service.createBill({ customer: String(c._id), items: [String(ring._id)], schemeId: String(s._id) }, owner);
        assert.deepStrictEqual([redeemed.total, redeemed.paid, redeemed.payments[0].mode], [9270, 2500, "Scheme"]);
        await assert.rejects(service.createBill({ customer: String(c._id), items: [String(b._id)], schemeId: String(s._id) }, owner), /redeemed/);
        const early = await schemes.join({ customer: String(c._id), monthly: 1000, months: 11 }, owner);
        await schemes.pay(String(early._id), { mode: "UPI" });
        const closed = await schemes.close(String(early._id), { refundMode: "UPI" });
        assert.deepStrictEqual([closed.status, closed.refunded], ["Closed", 1000]);

        // Hallmarking: pieces leave stock, come back with their HUID.
        const batch = await stock.sendForHallmarking({ centre: "Jaipur Assay", items: [String(a._id)] }, owner);
        assert.strictEqual((await m.Item.findById(a._id).lean()).status, "At hallmarking");
        await assert.rejects(stock.sendForHallmarking({ centre: "X", items: [String(a._id)] }, owner), /not in stock/);
        await stock.receiveHallmarking(String(batch._id), { results: [{ item: String(a._id), huid: "ab12cd" }], charges: 45 });
        const back = await m.Item.findById(a._id).lean();
        assert.deepStrictEqual([back.status, back.huid], ["In stock", "AB12CD"]);
        console.log("jewellery stock, buying and schemes: all checks passed");
    } finally {
        await mongoose.disconnect();
        await mongo.stop();
    }
})().catch((error) => { console.error(error); process.exit(1); });

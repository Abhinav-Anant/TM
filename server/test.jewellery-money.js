/** GST invoice rules, cash and PAN limits, estimates and returns. node server/test.jewellery-money.js */
const assert = require("assert");
const mongoose = require("mongoose");
const { MongoMemoryServer } = require("mongodb-memory-server");

(async () => {
    process.env.EDITION = "jewellery";
    const inv = require("./editions/jewellery/invoicing.js");
    assert.strictEqual(inv.fiscalYear("2027-03-31"), "26-27");
    assert.strictEqual(inv.fiscalYear("2027-04-01"), "27-28");
    assert.deepStrictEqual(inv.splitTax(100.01, false), { cgst: 50.01, sgst: 50, igst: 0 });
    assert.deepStrictEqual(inv.splitTax(90, true), { cgst: 0, sgst: 0, igst: 90 });

    const mongo = await MongoMemoryServer.create();
    await mongoose.connect(mongo.getUri("jw_money"));
    const m = require("./editions/jewellery/models.js");
    const service = require("./editions/jewellery/service.js");
    try {
        await Promise.all(Object.values(mongoose.models).map((x) => x.init()));
        const today = service.today();
        const owner = { _id: new mongoose.Types.ObjectId(), role: "admin" };
        await m.Rate.create({ date: today, gold24: 10000, gold22: 9000, gold18: 7500, silver: 100 });
        await service.saveShop({ name: "Soni", gstin: "08ABCDE1234F1Z5", address: "Jaipur" });
        await assert.rejects(service.saveShop({ gstin: "nonsense" }), /GSTIN/);
        const buyer = await m.Customer.create({ name: "Anita", phone: "919000000001", address: "Jaipur" });
        const outsider = await m.Customer.create({ name: "Ravi", phone: "919000000002", gstin: "27ABCDE1234F1Z5", address: "Pune" });
        let n = 0;
        const piece = async (netWt = 1) => String((await m.Item.create({ tag: `T${++n}`, name: "Ring", category: "Ring", metal: "gold", purity: "22K",
            grossWt: netWt, netWt, makingType: "flat", making: 0 }))._id);
        const sell = (customer, items, extra) => service.createBill({ customer: String(customer._id), items, ...extra }, owner);

        const fy = inv.fiscalYear(today);
        const first = await sell(buyer, [await piece()]);
        assert.strictEqual(first.number, `INV/${fy}/00001`);
        assert.ok(first.number.length <= 16);
        assert.deepStrictEqual([first.gst, first.cgst, first.sgst, first.igst, first.lines[0].hsn], [270, 135, 135, 0, "7113"]);
        const other = await sell(outsider, [await piece()]);
        assert.deepStrictEqual([other.cgst, other.igst, other.number], [0, 270, `INV/${fy}/00002`]);

        // Cash: under two lakh per person per day, across bills and later payments.
        const big = await sell(buyer, [await piece(10)], { payments: [{ mode: "Cash", amount: 92700 }] });
        const second = await sell(buyer, [await piece(10)], { payments: [{ mode: "Cash", amount: 92700 }] }); // 1,85,400 so far
        const third = await piece(10);
        await assert.rejects(sell(buyer, [third], { payments: [{ mode: "Cash", amount: 20000 }] }), /cash/i);
        assert.strictEqual((await m.Item.findById(third).lean()).status, "In stock", "a refused bill keeps its piece");
        const owing = await sell(buyer, [third], { payments: [{ mode: "UPI", amount: 1000 }] });
        await assert.rejects(service.addPayment(String(owing._id), { mode: "Cash", amount: 20000 }), /cash/i);
        await service.cancelBill(String(second._id)); // the cash goes back, so the allowance does too
        await service.addPayment(String(owing._id), { mode: "Cash", amount: 20000 });

        // PAN above two lakh, buyer address from fifty thousand.
        const heavy = await piece(30);
        await assert.rejects(sell(outsider, [heavy]), /PAN/);
        await assert.rejects(sell(outsider, [heavy], { pan: "123" }), /PAN/);
        assert.strictEqual((await sell(outsider, [heavy], { pan: "abcde1234f" })).pan, "ABCDE1234F");
        const nowhere = await m.Customer.create({ name: "Walk in", phone: "919000000003" });
        await assert.rejects(sell(nowhere, [await piece(10)]), /address/);

        // An estimate prices pieces without taking them out of stock.
        const kept = await piece(2);
        const est = await service.createEstimate({ customer: String(buyer._id), items: [kept] }, owner);
        assert.deepStrictEqual([est.number, est.total], ["EST-00001", 18540]);
        assert.strictEqual((await m.Item.findById(kept).lean()).status, "In stock");

        // A return gives a credit note, clears what is owed first, refunds the rest and restocks the piece.
        const a = await piece(1), b = await piece(2);
        const two = await sell(buyer, [a, b], { discount: 270, payments: [{ mode: "UPI", amount: 20000 }] }); // total 27532
        const results = await Promise.allSettled([1, 2].map(() => service.returnItems(String(two._id), { items: [b], reason: "Size" }, owner)));
        assert.deepStrictEqual(results.map((r) => r.status).sort(), ["fulfilled", "rejected"]);
        const note = results.find((r) => r.status === "fulfilled").value;
        assert.deepStrictEqual([note.number, note.total, note.refund], [`CN/${fy}/00001`, 18355, 10823]);
        assert.strictEqual((await m.Bill.findById(two._id).lean()).balance, 0);
        assert.strictEqual((await m.Item.findById(b).lean()).status, "In stock");
        await assert.rejects(service.cancelBill(String(two._id)), /return/);
        assert.ok(big && first);

        console.log("jewellery money rules: all checks passed");
    } finally {
        await mongoose.disconnect();
        await mongo.stop();
    }
})().catch((error) => { console.error(error); process.exit(1); });

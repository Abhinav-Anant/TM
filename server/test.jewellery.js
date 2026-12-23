/**
 * The jewellery edition: bill arithmetic, stock that cannot be sold twice, karigar gold, and demo data that only goes
 * into an empty jewellery installation. Run with: node server/test.jewellery.js   (also part of `npm test`)
 */
const assert = require("assert");
const mongoose = require("mongoose");
const { MongoMemoryServer } = require("mongodb-memory-server");
const { ratePerGram, priceItem, totals, fineWeight } = require("./editions/jewellery/calc.js");

(async () => {
    // --- arithmetic ------------------------------------------------------------------
    const card = { gold24: 10000, gold22: 9160, gold18: 7500, silver: 120 };
    assert.strictEqual(ratePerGram(card, "gold", "22K"), 9160);
    assert.strictEqual(ratePerGram(card, "silver", "925"), 111);
    const line = priceItem({ netWt: 10, makingType: "percent", making: 10, stoneCharge: 500 }, 9160);
    assert.deepStrictEqual([line.metalValue, line.making, line.amount], [91600, 9160, 101260]);
    assert.strictEqual(priceItem({ netWt: 4, makingType: "perGram", making: 650 }, 100).making, 2600);
    assert.strictEqual(priceItem({ netWt: 4, makingType: "flat", making: 450 }, 100).making, 450);
    const bill = totals([line], { discount: 260, oldGoldValue: 20000, paid: 50000, gst: 3 });
    assert.deepStrictEqual([bill.taxable, bill.gst, bill.total, bill.balance], [101000, 3030, 84030, 34030]);
    assert.strictEqual(fineWeight(12, "18K"), 9);

    delete process.env.EDITION;
    const editions = require("./editions");
    assert.strictEqual(editions.current().name, "isp", "ISP is the default");

    const mongo = await MongoMemoryServer.create();
    await mongoose.connect(mongo.getUri("jewellery_test"));
    const { seedDemo } = require("./editions/jewellery/seed-demo.js");
    const service = require("./editions/jewellery/service.js");
    const { Item, Bill, Customer } = require("./editions/jewellery/models.js");
    const User = require("./model/user.model.js");
    const { modulesFor } = require("./utils/scope.js");

    try {
        await assert.rejects(seedDemo(), /EDITION=jewellery/, "never outside a jewellery installation");
        assert.deepStrictEqual(await modulesFor({ role: "admin" }), ["sales", "leads", "projects", "createTask"]);
        process.env.EDITION = "jewellery";
        assert.deepStrictEqual(await modulesFor({ role: "admin" }), ["jewellery", "projects", "createTask"]);
        assert.ok((await modulesFor({ role: "member", memberships: [] })).includes("jewellery"), "counter staff get the screens");

        await mongoose.connection.collection("users").insertOne({ name: "System", email: "boss@x.test", superadmin: true, role: "admin" });
        await Promise.all([Item.init(), Bill.init(), Customer.init()]);
        const made = await seedDemo();
        assert.ok(made.bills > 10, `only ${made.bills} bills`);
        await assert.rejects(seedDemo(), /already has data/, "never on top of data");

        const board = await service.dashboard();
        assert.ok(board.rate && board.sales.today.bills === 3 && board.sales.month.total > 0);
        assert.ok(board.jobs.due.length && board.occasions.length && board.karigars.balance > 0);
        assert.strictEqual(await Item.countDocuments({ status: "Sold" }), made.bills);

        const jw = require("./editions/jewellery/models.js");
        for (const name of ["Scheme", "OldGold", "Supplier", "Purchase", "Lot", "Count", "Checklist", "Batch", "Enquiry", "Estimate"]) {
            assert.ok(await jw[name].countDocuments(), `demo data has no ${name}`);
        }

        // Two counters selling the same piece at once: one bill, and the piece is sold once.
        const piece = await Item.findOne({ status: "In stock" }).lean();
        const customer = await Customer.findOne().lean();
        const sale = { customer: String(customer._id), items: [String(piece._id)] };
        const results = await Promise.allSettled([service.createBill(sale), service.createBill(sale)]);
        assert.deepStrictEqual(results.map((r) => r.status).sort(), ["fulfilled", "rejected"]);
        const sold = results.find((r) => r.status === "fulfilled").value;
        await service.cancelBill(String(sold._id));
        assert.strictEqual((await Item.findById(piece._id).lean()).status, "In stock", "a cancelled bill returns the piece");
        await assert.rejects(service.cancelBill(String(sold._id)), /already cancelled/);

        await assert.rejects(service.quoteBill({ ...sale, discount: 1e9 }), /discount/);
        await assert.rejects(service.quoteBill({ ...sale, payments: [{ mode: "Cash", amount: 1e9 }] }), /more than the amount due/);
        await assert.rejects(service.quoteBill({ ...sale, discount: "abc" }), /number/);
        await assert.rejects(service.quoteBill({ items: [{ $ne: null }] }), /not found/);
        assert.strictEqual(await User.countDocuments(), 5);

        // A balance is collected later, never more than is due, even from two counters at once.
        const owner = await User.findOne({ email: "owner@demo.example" });
        const clerk = await User.findOne({ email: "sales1@demo.example" });
        const credit = await service.createBill({ ...sale, payments: [{ mode: "Cash", amount: 100 }] }, owner);
        const takes = await Promise.allSettled([1, 2].map(() => service.addPayment(String(credit._id), { mode: "UPI", amount: credit.balance })));
        assert.deepStrictEqual(takes.map((r) => r.status).sort(), ["fulfilled", "rejected"]);
        const settled = await Bill.findById(credit._id).lean();
        assert.deepStrictEqual([settled.balance, settled.paid, settled.payments.length], [0, settled.total, 2]);
        await assert.rejects(service.addPayment(String(credit._id), { mode: "UPI", amount: 0 }), /at least/);

        // Counter staff see their own bills; another bill only by its exact number. Managers see them all.
        const own = await service.listBills(clerk);
        assert.ok(own.length && own.every((b) => String(b.createdBy) === String(clerk._id)));
        assert.ok((await service.listBills(owner)).length > own.length);
        assert.deepStrictEqual((await service.listBills(clerk, credit.number)).map((b) => b.number), [credit.number]);
        assert.ok((await service.listBills(clerk, "INV/")).every((b) => String(b.createdBy) === String(clerk._id)));

        // Only an admin prices a bill at an earlier day's rate.
        const other = { items: [String((await Item.findOne({ status: "In stock" }).lean())._id)], date: service.today(-10) };
        await assert.rejects(service.quoteBill(other, clerk), /Only an admin/);
        assert.strictEqual((await service.quoteBill(other, owner)).date, other.date);

        process.env.GST_RATE = "";
        assert.strictEqual(totals([line]).gstRate, 3, "a blank GST_RATE is not zero tax");
        process.env.GST_RATE = "three";
        assert.throws(() => totals([line]), /GST_RATE/);
        delete process.env.GST_RATE;

        // A rate set before seeding counts as data: nothing is written.
        await mongoose.connection.dropDatabase();
        await require("./editions/jewellery/models.js").Rate.collection.insertOne({ date: "2000-01-01" });
        await assert.rejects(seedDemo(), /already has data/);
        assert.strictEqual(await User.countDocuments(), 0);

        console.log("jewellery edition: all checks passed");
    } finally {
        await mongoose.disconnect();
        await mongo.stop();
    }
})().catch((error) => { console.error(error); process.exit(1); });

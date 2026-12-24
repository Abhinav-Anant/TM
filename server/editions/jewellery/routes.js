/**
 * /api/jewellery - mounted only when EDITION=jewellery. Everyone signed in serves customers, bills and takes job cards;
 * rates and cancelling a bill are the admin's; stock and the karigar gold ledger are for admins and heads.
 */
const rules = require("./invoicing.js");
const router = require("express").Router();
const { protect, adminOnly, allowRoles } = require("../../middleware/authMiddleware.js");
const { normalizePhone } = require("../../utils/phone.js");
const crm = require("./crm.js");
const reports = require("./reports.js");
const { sendReport } = require("../../utils/reportFormats.js");
const stock = require("./stock.js");
const buying = require("./buying.js");
const schemes = require("./schemes.js");
const { Lot, Count, Batch, OldGold, Supplier, Purchase, Scheme, PAY_MODES, Customer, Rate, Item, Bill, Karigar, Job, GoldEntry, Estimate, Return, nextNumber, ITEM_STATUSES, JOB_STATUSES, JOB_TYPES } = require("./models.js");
const { PURITIES, MAKING_TYPES, grams } = require("./calc.js");
const { upload } = require("../../middleware/uploadMiddleware.js");
const { saveFiles, fileUrl } = require("../../controller/file.controller.js");
const workshop = require("./workshop.js");
const { Invalid, text, number, oneOf, date, id, found, escapeRegex, today, photos, handle } = require("./input.js");
const service = require("./service.js");
const shopAi = require("./ai.js");

const managers = allowRoles("admin", "head");
router.use(protect);

router.get("/dashboard", handle(async (req, res) => {
    const data = await service.dashboard();
    // Money across the shop is for management; counter staff see the rate, stock, jobs and occasions.
    if (req.user.role === "member") { delete data.sales; delete data.dues; delete data.karigars; }
    res.json(data);
}));

// ---- rates -------------------------------------------------------------------
router.get("/rates", handle(async (req, res) => res.json({ rates: await Rate.find().sort({ date: -1 }).limit(60).lean() })));
router.put("/rates", adminOnly, handle(async (req, res) => {
    const day = date(req.body.date, "Date") || today();
    const card = Object.fromEntries(["gold24", "gold22", "gold18", "silver"].map((k) => [k, number(req.body[k], `The ${k} rate`, { min: 1 })]));
    res.json({ rate: await Rate.findOneAndUpdate({ date: day }, { ...card, setBy: req.user._id }, { upsert: true, new: true }) });
}));

// ---- customers ---------------------------------------------------------------
const customerFields = (body) => {
    const phone = normalizePhone(body.phone);
    if (!phone) throw new Invalid("Enter a valid mobile number");
    // A GSTIN decides CGST/SGST or IGST, so a made-up one is not accepted.
    const gstin = text(body.gstin, "GSTIN", { max: 15 }).toUpperCase();
    if (gstin && !rules.GSTIN_PATTERN.test(gstin)) throw new Invalid("That GSTIN is not valid");
    return {
        name: text(body.name, "Name", { required: true, max: 80 }), phone,
        address: text(body.address, "Address", { max: 300 }), birthday: date(body.birthday, "Birthday"), anniversary: date(body.anniversary, "Anniversary"),
        ringSize: text(body.ringSize, "Ring size", { max: 10 }), bangleSize: text(body.bangleSize, "Bangle size", { max: 10 }),
        gstin, notes: text(body.notes, "Notes"),
    };
};
router.get("/customers", handle(async (req, res) => {
    const q = text(req.query.q, "Search", { max: 60 });
    const rx = new RegExp(escapeRegex(q), "i");
    const digits = q.replace(/\D/g, "");
    const filter = q ? { $or: [{ name: rx }, ...(digits ? [{ phone: new RegExp(digits) }] : [])] } : {};
    res.json({ customers: await Customer.find(filter).sort({ name: 1 }).limit(5000).lean() });
}));
router.post("/customers", handle(async (req, res) => res.status(201).json({ customer: await Customer.create(customerFields(req.body)) })));
router.put("/customers/:id", handle(async (req, res) => {
    const customer = found(await Customer.findByIdAndUpdate(id(req.params.id, "Customer"), customerFields(req.body), { new: true }), "Customer");
    res.json({ customer });
}));

// ---- stock -------------------------------------------------------------------
const itemFields = (body) => {
    const metal = oneOf(body.metal, Object.keys(PURITIES), "Metal");
    const grossWt = grams(number(body.grossWt, "Gross weight", { min: 0.001 }));
    const stoneWt = grams(number(body.stoneWt, "Stone weight", { fallback: 0 }));
    if (stoneWt >= grossWt) throw new Invalid("Stone weight must be less than the gross weight");
    return {
        metal, purity: oneOf(body.purity, PURITIES[metal], "Purity"), grossWt, stoneWt, netWt: grams(grossWt - stoneWt),
        name: text(body.name, "Name", { required: true, max: 100 }), category: text(body.category, "Category", { required: true, max: 40 }),
        stoneCharge: number(body.stoneCharge, "Stone charge", { fallback: 0 }), ...(body.photos !== undefined && { photos: photos(body.photos) }),
        makingType: oneOf(body.makingType || "perGram", MAKING_TYPES, "Making type"), making: number(body.making, "Making charge", { fallback: 0 }),
        huid: text(body.huid, "HUID", { max: 20 }).toUpperCase(), tray: text(body.tray, "Tray", { max: 30 }),
    };
};
router.get("/items", handle(async (req, res) => {
    const filter = {};
    if (ITEM_STATUSES.includes(req.query.status)) filter.status = req.query.status;
    const q = text(req.query.q, "Search", { max: 60 });
    if (q) filter.$or = ["tag", "name", "category", "huid"].map((key) => ({ [key]: new RegExp(escapeRegex(q), "i") }));
    const [items, count] = await Promise.all([Item.find(filter).sort({ createdAt: -1 }).limit(300).lean(), Item.countDocuments(filter)]);
    res.json({ items, count });
}));
router.post("/items", managers, handle(async (req, res) => {
    const fields = itemFields(req.body);
    res.status(201).json({ item: await Item.create({ ...fields, tag: await nextNumber("tag", "J") }) });
}));
router.put("/items/:id", managers, handle(async (req, res) => {
    const item = found(await Item.findById(id(req.params.id, "Item")), "Item");
    if (item.status === "Sold" || item.status === "At hallmarking") throw new Invalid(`A piece that is ${item.status.toLowerCase()} cannot be changed`, 409);
    item.set(itemFields(req.body));
    // "Sold" is only ever set by a bill.
    if (req.body.status) item.status = oneOf(req.body.status, ITEM_STATUSES.filter((s) => !["Sold", "At hallmarking"].includes(s)), "Status");
    await item.save();
    res.json({ item });
}));

// ---- billing -----------------------------------------------------------------
router.get("/bills", handle(async (req, res) => {
    res.json({ bills: await service.listBills(req.user, text(req.query.q, "Search", { max: 20 })) });
}));
router.post("/bills/quote", handle(async (req, res) => res.json({ quote: await service.quoteBill(req.body, req.user) })));
router.post("/bills", handle(async (req, res) => res.status(201).json({ bill: await service.createBill(req.body, req.user) })));
router.get("/bills/:id", handle(async (req, res) => {
    const bill = found(await Bill.findById(id(req.params.id, "Bill")).populate("customer", "name phone address gstin").lean(), "Bill");
    res.json({ bill });
}));
router.post("/bills/:id/payments", handle(async (req, res) => res.json({ bill: await service.addPayment(req.params.id, req.body) })));
router.post("/bills/:id/cancel", adminOnly, handle(async (req, res) => res.json({ bill: await service.cancelBill(req.params.id) })));

// ---- job cards ---------------------------------------------------------------
router.get("/jobs", handle(async (req, res) => res.json({ jobs: await Job.find().sort({ dueDate: 1 }).limit(300).populate("customer", "name phone").populate("karigar", "name").lean() })));
router.post("/jobs", handle(async (req, res) => res.status(201).json({ job: await workshop.saveJob(null, req.body, req.user) })));
router.put("/jobs/:id", handle(async (req, res) => {
    // A status change sends just the status; an edit sends the whole card.
    let job = req.body.customer !== undefined ? await workshop.saveJob(req.params.id, req.body, req.user) : null;
    if (req.body.status !== undefined && req.body.status !== job?.status) job = await workshop.setStatus(req.params.id, req.body.status, req.user, req.body.refundMode);
    res.json({ job: found(job, "Job card") });
}));
router.post("/jobs/:id/bill", handle(async (req, res) => res.status(201).json({ bill: await workshop.billJob(req.params.id, req.body, req.user) })));

// ---- the shop, photos, estimates and returns ----------------------------------
router.get("/shop", handle(async (req, res) => res.json({ shop: await service.getShop() })));
router.put("/shop", adminOnly, handle(async (req, res) => res.json({ shop: await service.saveShop(req.body) })));
router.post("/photos", upload.single("image"), handle(async (req, res) => {
    if (!req.file) throw new Invalid("No picture uploaded");
    const [file] = await saveFiles([req.file], req.user, "jewellery");
    res.status(201).json({ url: fileUrl(file) });
}));
router.get("/estimates", handle(async (req, res) => {
    const filter = req.user.role === "member" ? { createdBy: req.user._id } : {};
    res.json({ estimates: await Estimate.find(filter).sort({ createdAt: -1 }).limit(100).populate("customer", "name phone").lean() });
}));
router.post("/estimates", handle(async (req, res) => res.status(201).json({ estimate: await service.createEstimate(req.body, req.user) })));
router.get("/returns", managers, handle(async (req, res) => res.json({ returns: await Return.find().sort({ createdAt: -1 }).limit(100).populate("customer", "name phone").lean() })));
router.post("/bills/:id/return", adminOnly, handle(async (req, res) => res.status(201).json({ note: await service.returnItems(req.params.id, req.body, req.user) })));

// ---- karigars and their gold -------------------------------------------------
router.get("/karigars", handle(async (req, res) => {
    // The job card form needs names; balances are for management.
    const karigars = req.user.role === "member" ? await Karigar.find({ active: true }).select("name").sort({ name: 1 }).lean() : await service.karigarBalances();
    res.json({ karigars });
}));
router.post("/karigars", managers, handle(async (req, res) => {
    const karigar = await Karigar.create({ name: text(req.body.name, "Name", { required: true, max: 80 }), phone: normalizePhone(req.body.phone) || undefined });
    res.status(201).json({ karigar });
}));
router.get("/karigars/:id/entries", managers, handle(async (req, res) => {
    const entries = await GoldEntry.find({ karigar: id(req.params.id, "Karigar") }).sort({ date: -1, createdAt: -1 }).limit(200).populate("job", "number").lean();
    res.json({ entries });
}));
router.post("/gold-entries", managers, handle(async (req, res) => res.status(201).json({ entry: await service.createGoldEntry(req.body, req.user) })));

// ---- loose lots, counts, checklists, hallmarking -------------------------------
router.get("/lots", handle(async (req, res) => res.json({ lots: await stock.lots() })));
router.post("/lots", managers, handle(async (req, res) => res.status(201).json({ lot: await stock.saveLot(null, req.body) })));
router.post("/lots/:id/moves", managers, handle(async (req, res) => res.json({ lot: await stock.moveLot(req.params.id, req.body, req.user) })));
router.get("/counts", handle(async (req, res) => {
    const counts = await Count.find().sort({ createdAt: -1 }).limit(30).populate("startedBy verifiedBy", "name").lean();
    // While a count is open the counter is not shown what to expect.
    res.json({ counts: counts.map((c) => (c.finishedAt ? c : { ...c, expected: c.expected.length })) });
}));
router.post("/counts", handle(async (req, res) => res.status(201).json({ count: await stock.startCount(req.body, req.user) })));
router.post("/counts/:id/scan", handle(async (req, res) => { const count = await stock.scan(req.params.id, req.body.tag, req.user); res.json({ scanned: count.scanned }); }));
router.post("/counts/:id/finish", handle(async (req, res) => res.json({ count: await stock.finishCount(req.params.id) })));
router.post("/counts/:id/verify", handle(async (req, res) => res.json({ count: await stock.verifyCount(req.params.id, req.user) })));
router.get("/checklists/:type", handle(async (req, res) => res.json({ checklist: await stock.checklist(req.params.type) })));
router.post("/checklists/:id/tick", handle(async (req, res) => res.json({ checklist: await stock.tick(req.params.id, req.body, req.user) })));
router.post("/checklists/:id/sign", handle(async (req, res) => res.json({ checklist: await stock.signChecklist(req.params.id, req.user) })));
router.get("/hallmarking", managers, handle(async (req, res) => res.json({ batches: await Batch.find().sort({ createdAt: -1 }).limit(100).populate("items", "tag name huid").lean() })));
router.post("/hallmarking", managers, handle(async (req, res) => res.status(201).json({ batch: await stock.sendForHallmarking(req.body, req.user) })));
router.post("/hallmarking/:id/receive", managers, handle(async (req, res) => res.json({ batch: await stock.receiveHallmarking(req.params.id, req.body) })));

// ---- buying ------------------------------------------------------------------
router.get("/old-gold", managers, handle(async (req, res) => res.json({ purchases: await buying.oldGoldList() })));
router.get("/old-gold/open/:customer", handle(async (req, res) => res.json({
    purchases: await OldGold.find({ customer: id(req.params.customer, "Customer"), settlement: "Exchange", bill: null }).select("number value netWt").lean(),
})));
router.post("/old-gold", handle(async (req, res) => res.status(201).json({ purchase: await buying.buyOldGold(req.body, req.user) })));
router.get("/suppliers", managers, handle(async (req, res) => res.json({ suppliers: await Supplier.find().sort({ name: 1 }).lean() })));
router.post("/suppliers", managers, handle(async (req, res) => res.status(201).json({ supplier: await buying.saveSupplier(null, req.body) })));
router.put("/suppliers/:id", managers, handle(async (req, res) => res.json({ supplier: await buying.saveSupplier(req.params.id, req.body) })));
router.get("/purchases", adminOnly, handle(async (req, res) => res.json({ purchases: await Purchase.find().sort({ date: -1, createdAt: -1 }).limit(200).populate("supplier", "name").lean() })));
router.post("/purchases", adminOnly, handle(async (req, res) => res.status(201).json({ purchase: await buying.purchase(req.body, req.user) })));
router.post("/purchases/:id/pay", adminOnly, handle(async (req, res) => res.json({ purchase: await buying.payPurchase(req.params.id, req.body) })));

// ---- savings schemes ---------------------------------------------------------
router.get("/schemes", handle(async (req, res) => {
    const filter = req.query.customer ? { customer: id(req.query.customer, "Customer") } : {};
    const list = await Scheme.find(filter).sort({ createdAt: -1 }).limit(300).populate("customer", "name phone").lean();
    res.json({ schemes: list.map((s) => ({ ...s, paid: schemes.paidIn(s), value: schemes.value(s) })) });
}));
router.post("/schemes", handle(async (req, res) => res.status(201).json({ scheme: await schemes.join(req.body, req.user) })));
router.post("/schemes/:id/pay", handle(async (req, res) => res.json({ scheme: await schemes.pay(req.params.id, req.body) })));
router.post("/schemes/:id/close", adminOnly, handle(async (req, res) => res.json({ scheme: await schemes.close(req.params.id, req.body) })));

// ---- customers' past, enquiries, messages ---------------------------------------
router.get("/customers/:id/history", handle(async (req, res) => res.json(await crm.history(req.params.id, req.user))));
router.get("/enquiries", handle(async (req, res) => res.json({ enquiries: await crm.enquiries(), due: await crm.dueFollowUps(req.user) })));
router.post("/enquiries", handle(async (req, res) => res.status(201).json({ enquiry: await crm.saveEnquiry(null, req.body, req.user) })));
router.put("/enquiries/:id", handle(async (req, res) => res.json({ enquiry: await crm.saveEnquiry(req.params.id, req.body, req.user) })));
router.get("/messages/season", managers, handle(async (req, res) => res.json({ customers: await crm.seasonList() })));
router.post("/messages", managers, handle(async (req, res) => res.json(await crm.message(req.body, req.user))));

// ---- reports -----------------------------------------------------------------
const COLUMNS = [["date", "Date"], ["type", "Type"], ["number", "Number"], ["customer", "Customer"], ["gstin", "GSTIN"], ["taxable", "Taxable"],
    ["cgst", "CGST"], ["sgst", "SGST"], ["igst", "IGST"], ["oldGold", "Old gold"], ["total", "Total"]].map(([key, header]) => ({ key, header }));
router.get("/reports/sales", managers, handle(async (req, res) => {
    const rows = await reports.salesRegister(req.query);
    if (["csv", "xlsx"].includes(req.query.format)) return sendReport(res, { title: "Sales register", columns: COLUMNS, rows }, req.query.format);
    res.json({ ...reports.range(req.query), rows });
}));
router.get("/reports/gst", managers, handle(async (req, res) => res.json(await reports.gstSummary(req.query))));
router.get("/reports/stock", managers, handle(async (req, res) => res.json(await reports.stockValue())));
router.get("/reports/tally", managers, handle(async (req, res) => {
    const { from, to } = reports.range(req.query);
    res.set({ "Content-Type": "application/xml; charset=utf-8", "Content-Disposition": `attachment; filename="tally-${from}-to-${to}.xml"` });
    res.send(await reports.tallyXml(req.query));
}));

router.get("/options", (req, res) => res.json({ stages: crm.STAGES, occasions: crm.OCCASIONS, idTypes: buying.ID_TYPES, settlements: buying.SETTLEMENTS, payModes: PAY_MODES, purities: PURITIES, makingTypes: MAKING_TYPES, itemStatuses: ITEM_STATUSES, jobStatuses: JOB_STATUSES, jobTypes: JOB_TYPES }));

// ---- AI: management only. Drafts and answers; nothing is saved or sent from here. ---------------
router.get("/ai/briefing", managers, handle(async (req, res) => res.json(await shopAi.briefing(req.user, req.query.refresh === "1"))));
router.post("/ai/ask", managers, handle(async (req, res) => res.json(await shopAi.ask(req.body.question, req.user))));
router.post("/ai/message", managers, handle(async (req, res) => res.json(await shopAi.draftMessage(req.body, req.user))));
router.post("/ai/read-bill", managers, upload.single("image"), handle(async (req, res) => res.json({ draft: await shopAi.readSupplierBill(req.file, req.user) })));
router.post("/ai/job-draft", managers, handle(async (req, res) => res.json({ draft: await shopAi.draftJob(req.body.text, req.user) })));

module.exports = router;

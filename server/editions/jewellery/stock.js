/** Loose metal and stones, stock counts, the opening and closing checklists, and hallmarking batches. */
const { Lot, Count, Checklist, Batch, Item, nextNumber } = require("./models.js");
const { PURITIES, grams, money } = require("./calc.js");
const { Invalid, text, number, oneOf, id, found, today, escapeRegex } = require("./input.js");

// ---- loose lots ------------------------------------------------------------
const saveLot = async (lotId, body = {}) => {
    const fields = {
        name: text(body.name, "Name", { required: true, max: 80 }), kind: oneOf(body.kind, ["Metal", "Stone"], "Kind"),
        unit: oneOf(body.unit, ["g", "ct", "pc"], "Unit"), purity: body.purity ? oneOf(body.purity, [...PURITIES.gold, ...PURITIES.silver], "Purity") : "",
    };
    if (!lotId) return Lot.create(fields);
    return found(await Lot.findByIdAndUpdate(id(lotId, "Lot"), fields, { new: true }), "Lot");
};
const lots = () => Lot.find().sort({ name: 1 }).select("-moves").lean();
const moveLot = async (lotId, body = {}, user) => {
    const type = oneOf(body.type, ["In", "Out"], "Entry");
    const qty = grams(number(body.qty, "Quantity", { min: 0.001 }));
    const change = type === "In" ? qty : -qty;
    const lot = await Lot.findOneAndUpdate(
        { _id: id(lotId, "Lot"), ...(change < 0 && { qty: { $gte: qty } }) },
        [{ $set: {
            qty: { $round: [{ $add: ["$qty", change] }, 3] },
            moves: { $slice: [{ $concatArrays: ["$moves", [{ $literal: { type, qty, note: text(body.note, "Note", { max: 200 }), date: today(), by: user?._id } }]] }, -200] },
        } }],
        { new: true },
    );
    if (lot) return lot;
    const current = found(await Lot.findById(lotId).lean(), "Lot");
    throw new Invalid(`Only ${current.qty} ${current.unit} is in this lot`, 409);
};

// ---- stock count -----------------------------------------------------------
/** Snapshots the tags that should be on the shelf (one tray, or everything). */
const startCount = async (body = {}, user) => {
    const tray = text(body.tray, "Tray", { max: 30 });
    if (await Count.exists({ tray, finishedAt: null })) throw new Invalid("A count of this tray is already open", 409);
    const expected = (await Item.find({ status: "In stock", ...(tray && { tray }) }).select("tag").lean()).map((i) => i.tag);
    return Count.create({ tray, date: today(), expected, scanned: [], startedBy: user?._id });
};
const scan = async (countId, raw, user) => {
    const tag = text(raw, "Tag", { required: true, max: 30 }).toUpperCase();
    const item = await Item.findOne({ tag: new RegExp(`^${escapeRegex(tag)}$`, "i") }).select("tag").lean();
    if (!item) throw new Invalid(`No piece has the tag ${tag}`, 404);
    return found(await Count.findOneAndUpdate({ _id: id(countId, "Count"), finishedAt: null }, { $addToSet: { scanned: item.tag, ...(user && { scanners: user._id }) } }, { new: true }), "Open count");
};
const finishCount = async (countId) => {
    const count = found(await Count.findOne({ _id: id(countId, "Count"), finishedAt: null }), "Open count");
    const seen = new Set(count.scanned);
    const expected = new Set(count.expected);
    // A piece sold while the count was running is not missing.
    const gone = new Set((await Item.find({ tag: { $in: count.expected }, status: { $ne: "In stock" } }).select("tag").lean()).map((i) => i.tag));
    count.missing = count.expected.filter((t) => !seen.has(t) && !gone.has(t));
    count.unexpected = count.scanned.filter((t) => !expected.has(t));
    count.finishedAt = new Date();
    return count.save();
};
const verifyCount = async (countId, user) => {
    const count = found(await Count.findById(id(countId, "Count")), "Count");
    if (!count.finishedAt) throw new Invalid("Finish the count first", 409);
    if ([count.startedBy, ...count.scanners].some((who) => String(who) === String(user._id))) throw new Invalid("A count is checked by someone else than the person who counted", 403);
    count.set({ verifiedBy: user._id, verifiedAt: new Date() });
    return count.save();
};

// ---- opening and closing checklists ------------------------------------------
const LISTS = {
    Opening: ["Shutter and locks as left", "Alarm off and cameras recording", "Safe opened by two people", "Trays counted and weighed", "Today's gold rate set", "Weighing scale set to zero"],
    Closing: ["Trays counted and weighed", "Cash counted against the day's bills", "Karigar gold entered", "Trays locked in the safe", "Cameras recording and alarm on", "Shutter locked by two people"],
};
/** Today's list, made the first time it is asked for. */
const checklist = async (type) => {
    const kind = oneOf(type, Object.keys(LISTS), "Checklist");
    const key = { date: today(), type: kind };
    return Checklist.findOneAndUpdate(key, { $setOnInsert: { lines: LISTS[kind].map((label) => ({ label, done: false })) } }, { upsert: true, new: true }).lean();
};
const tick = async (listId, body = {}, user) => {
    const list = found(await Checklist.findById(id(listId, "Checklist")), "Checklist");
    const line = list.lines[number(body.line, "Line")];
    if (!line) throw new Invalid("Line not found", 404);
    if (list.checkedAt) throw new Invalid("This list is already signed off", 409);
    const done = body.done !== false;
    line.done = done;
    line.by = done ? user?._id : undefined;
    return list.save();
};
const signChecklist = async (listId, user) => {
    const list = found(await Checklist.findById(id(listId, "Checklist")), "Checklist");
    if (list.lines.some((l) => !l.done)) throw new Invalid("Every line must be ticked first", 409);
    if (list.lines.some((l) => String(l.by) === String(user._id))) throw new Invalid("The check is by someone else than those who ticked", 403);
    list.set({ checkedBy: user._id, checkedAt: new Date() });
    return list.save();
};

// ---- hallmarking -------------------------------------------------------------
const sendForHallmarking = async (body = {}, user) => {
    const ids = [...new Set((Array.isArray(body.items) ? body.items : []).map((v) => id(v, "Item")))];
    if (!ids.length) throw new Invalid("Choose the pieces to send");
    const centre = text(body.centre, "Hallmarking centre", { required: true, max: 80 });
    const taken = [];
    for (const itemId of ids) {
        const item = await Item.findOneAndUpdate({ _id: itemId, status: "In stock" }, { status: "At hallmarking" }, { new: true });
        if (!item) {
            await Item.updateMany({ _id: { $in: taken } }, { status: "In stock" });
            throw new Invalid("One of the pieces is not in stock", 409);
        }
        taken.push(item._id);
    }
    return Batch.create({ number: await nextNumber("hallmark", "HM-"), centre, items: taken, sentOn: today(), createdBy: user?._id });
};
const receiveHallmarking = async (batchId, body = {}) => {
    const batch = found(await Batch.findOneAndUpdate({ _id: id(batchId, "Batch"), receivedOn: null },
        { receivedOn: today(), charges: money(number(body.charges, "Charges", { fallback: 0 })) }, { new: true }), "Open batch");
    const huids = new Map((Array.isArray(body.results) ? body.results : []).map((r) => [String(r?.item), text(r?.huid, "HUID", { max: 20 }).toUpperCase()]));
    for (const itemId of batch.items) {
        const huid = huids.get(String(itemId));
        await Item.updateOne({ _id: itemId, status: "At hallmarking" }, { status: "In stock", ...(huid && { huid }) });
    }
    return batch;
};

module.exports = { saveLot, lots, moveLot, startCount, scan, finishCount, verifyCount, checklist, tick, signChecklist, sendForHallmarking, receiveHallmarking };

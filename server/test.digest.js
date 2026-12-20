/**
 * The daily digest, against a real (in-memory) MongoDB: what goes into each person's morning message,
 * how it reads, and that the scan sends it once a day, Monday to Saturday, from DIGEST_TIME (IST).
 * Run with: node server/test.digest.js   (also part of `npm test`)
 */
const assert = require("assert");
const mongoose = require("mongoose");
const { MongoMemoryServer } = require("mongodb-memory-server");

// IST is UTC+5:30. 2026-12-21 is a Monday.
const ist = (day, time = "10:00") => new Date(`${day}T${time}:00+05:30`);
const MONDAY = "2026-12-21";

(async () => {
    const mongo = await MongoMemoryServer.create();
    process.env.DIGEST_TIME = "08:00";
    delete process.env.DIGEST_ENABLED;
    await mongoose.connect(mongo.getUri("digest_test"));

    const User = require("./model/user.model.js");
    const Department = require("./model/department.model.js");
    const Task = require("./model/task.model.js");
    const Resource = require("./model/resource.model.js");
    const Booking = require("./model/booking.model.js");
    const Message = require("./model/message.model.js");
    const Notification = require("./model/notification.model.js");
    const Job = require("./model/job.model.js");
    const { tick } = require("./utils/jobs.js");
    const { digestFor, digestText, scanDigests } = require("./utils/digest.js");

    try {
        const sales = await Department.create({ name: "Sales" });
        let n = 0;
        const person = (name, extra = {}) => User.create({ name, email: `${name.toLowerCase()}${n++}@x.test`, password: "x", ...extra });
        const admin = await person("Admin", { role: "admin" });
        const head = await person("Hema", { role: "head", memberships: [{ department: sales._id, head: true }] });
        const ravi = await person("Ravi", { memberships: [{ department: sales._id }] });
        const quiet = await person("Quiet", { memberships: [{ department: sales._id }] });
        const gone = await person("Gone", { active: false, memberships: [{ department: sales._id }] });

        const now = ist(MONDAY, "08:05");
        const task = (title, fields) => Task.create({ title, createdBy: [admin._id], ...fields });

        // --- what Ravi has on his plate ---------------------------------------------------
        await task("Call vendor", { assignedTo: [ravi._id], dueDate: ist(MONDAY, "18:00") });
        await task("Send quote", { assignedTo: [ravi._id], dueDate: ist("2026-12-18") });
        await task("Old done thing", { assignedTo: [ravi._id], dueDate: ist("2026-12-15"), status: "Completed" });
        await task("Dropped thing", { assignedTo: [ravi._id], dueDate: ist("2026-12-15"), status: "Cancelled" });
        await task("Tomorrow's thing", { assignedTo: [ravi._id], dueDate: ist("2026-12-22") });
        await task("Submitted work", { assignedTo: [ravi._id], dueDate: ist("2026-12-19"), status: "In Review", requiresReview: true });
        await task("Someone else's", { assignedTo: [quiet._id], dueDate: ist("2026-12-19"), status: "Completed" });

        const r = await digestFor(ravi, now);
        assert.deepStrictEqual(r.dueToday.map((t) => t.title), ["Call vendor"], "due today: open, assigned to him, today in IST");
        assert.deepStrictEqual(r.overdue.map((t) => t.title), ["Send quote"], "overdue: open, before today; finished and submitted work left out");
        assert.deepStrictEqual([r.reviews.length, r.bookings.length, r.acks.length], [0, 0, 0], "a member has nothing to sign off");

        // --- what is waiting on the head --------------------------------------------------
        await task("Own submission", { assignedTo: [head._id], createdBy: [admin._id], status: "In Review", requiresReview: true });
        const h = await digestFor(head, now);
        assert.deepStrictEqual(h.reviews.map((t) => t.title), ["Submitted work"], "head signs off her member's work, never work only she was assigned");
        const a = await digestFor(admin, now);
        assert.deepStrictEqual(a.reviews.map((t) => t.title).sort(), ["Own submission", "Submitted work"], "an admin can sign off anything");

        const room = await Resource.create({ name: "Board room", requiresApproval: true, approver: head._id });
        await Booking.create({ resource: room._id, bookedBy: ravi._id, start: ist("2026-12-22", "10:00"), end: ist("2026-12-22", "11:00"), purpose: "Client demo" });
        await Booking.create({ resource: room._id, bookedBy: ravi._id, start: ist(MONDAY, "07:00"), end: ist(MONDAY, "07:30"), purpose: "Already started" });
        await Booking.create({ resource: room._id, bookedBy: ravi._id, start: ist("2026-12-23"), end: ist("2026-12-23", "11:00"), purpose: "Decided", status: "approved" });
        assert.deepStrictEqual((await digestFor(head, now)).bookings.map((b) => b.purpose), ["Client demo"], "approver: pending requests still ahead");
        assert.deepStrictEqual((await digestFor(admin, now)).bookings.map((b) => b.purpose), ["Client demo"], "admins decide any request");
        assert.strictEqual((await digestFor(quiet, now)).bookings.length, 0, "nobody else");

        await Message.create({ from: head._id, to: ravi._id, text: "Read the new pricing sheet" });
        await Message.create({ from: head._id, to: ravi._id, text: "Already seen", ackAt: now });
        await Message.create({ from: head._id, to: ravi._id, text: "FYI only", requireAck: false });
        assert.deepStrictEqual((await digestFor(ravi, now)).acks.map((m) => m.text), ["Read the new pricing sheet"], "only messages still waiting for his acknowledgement");

        // --- how it reads -----------------------------------------------------------------
        const text = digestText(ravi, await digestFor(ravi, now));
        assert.strictEqual(text.title, "Your day: 1 due today, 1 overdue, 1 waiting for you");
        assert.ok(text.message.includes("Due today (1):\n- Call vendor"), text.message);
        assert.ok(text.message.includes("Overdue (1):\n- Send quote (due 18/12/2026)"), text.message);
        assert.ok(text.message.includes("Waiting for you (1):\n- Acknowledge Hema's message: \"Read the new pricing sheet\""), text.message);
        const headText = digestText(head, await digestFor(head, now)).message;
        assert.ok(headText.includes("- Review: Submitted work"), headText);
        assert.ok(headText.includes("- Booking request: Board room, 22/12/2026, 10:00 am, from Ravi"), headText);
        assert.strictEqual(digestText(head, await digestFor(head, now)).title, "Your day: 2 waiting for you", "empty parts left out of the title");

        const many = { dueToday: Array.from({ length: 7 }, (_, i) => ({ title: `T${i}` })), overdue: [], reviews: [], bookings: [], acks: [] };
        const long = digestText(ravi, many).message;
        assert.ok(long.includes("- T4\n+2 more"), "five items, then a count");
        assert.ok(!long.includes("T5"), long);
        assert.strictEqual(digestText(quiet, await digestFor(quiet, now)), null, "nothing to say: no digest");

        // --- when it goes out -------------------------------------------------------------
        await Job.deleteMany({});
        assert.strictEqual(await scanDigests(ist("2026-12-20", "09:00")), 0, "never on Sunday");
        assert.strictEqual(await scanDigests(ist(MONDAY, "07:59")), 0, "not before DIGEST_TIME");
        assert.strictEqual(await Job.countDocuments(), 0);
        const queued = await scanDigests(now);
        assert.strictEqual(queued, 4, "every active person is queued (admin, head, Ravi, Quiet), not the deactivated one");
        assert.ok(!(await Job.find({ type: "digest" })).some((j) => j.payload.userId === String(gone._id)));
        assert.strictEqual(await scanDigests(ist(MONDAY, "12:00")), 0, "and only once that day");

        await tick();
        const got = await Notification.find({ type: "digest" }).lean();
        assert.deepStrictEqual(got.map((x) => String(x.user)).sort(), [admin, head, ravi].map((u) => String(u._id)).sort(), "people with something to report hear about it; Quiet does not");
        const ravis = got.find((x) => String(x.user) === String(ravi._id));
        assert.strictEqual(ravis.title, "Your day: 1 due today, 1 overdue, 1 waiting for you");
        assert.strictEqual(ravis.event, "digest");

        process.env.DIGEST_ENABLED = "false";
        assert.strictEqual(await scanDigests(ist("2026-12-22", "09:00")), 0, "DIGEST_ENABLED=false turns it off");
        delete process.env.DIGEST_ENABLED;
        assert.strictEqual(await scanDigests(ist("2026-12-22", "09:00")), 4, "a new day, a new digest");

        console.log("daily digest: all checks passed");
    } finally {
        await mongoose.disconnect();
        await mongo.stop();
    }
})().catch((error) => {
    console.error(error);
    process.exit(1);
});

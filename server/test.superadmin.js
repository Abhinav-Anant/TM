/**
 * The hidden superadmin, against a real (in-memory) MongoDB.
 * Run with: node server/test.superadmin.js   (also part of `npm test`)
 */
const assert = require("assert");
const mongoose = require("mongoose");
const { MongoMemoryServer } = require("mongodb-memory-server");

(async () => {
    const mongo = await MongoMemoryServer.create();
    await mongoose.connect(mongo.getUri("superadmin_test"));

    const User = require("./model/user.model.js");
    const { ensureSuperadmin } = require("./utils/superadmin.js");
    const Note = mongoose.model("Note", new mongoose.Schema({
        one: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
        many: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
    }));

    try {
        await User.init();
        const email = "boss@x.test";
        // An installation that already has the account as an ordinary admin, with its own password.
        await User.create({ name: "Admin", email, password: "changed-in-app", role: "admin" });
        await ensureSuperadmin(User, { email, hash: "boot-hash" });
        await ensureSuperadmin(User, { email, hash: "boot-hash" });
        const raw = await mongoose.connection.collection("users").find().toArray();
        assert.strictEqual(raw.length, 1, "no second account");
        assert.strictEqual(raw[0].superadmin, true);
        assert.strictEqual(raw[0].name, "System");
        assert.strictEqual(raw[0].password, "changed-in-app", "a password changed in the app is kept");

        const boss = raw[0]._id;
        const ada = await User.create({ name: "Ada", email: "ada@x.test", password: "x", role: "admin" });

        // Listings, counts and single lookups leave the account out.
        assert.deepStrictEqual((await User.find({ role: "admin" })).map((u) => u.name), ["Ada"]);
        assert.deepStrictEqual((await User.find({ _id: { $ne: ada._id } })).length, 0, "an exclusion is still a listing");
        assert.strictEqual(await User.countDocuments({}), 1);
        assert.strictEqual(await User.findById(boss), null);
        assert.strictEqual(await User.findOne({ email }), null);
        assert.strictEqual(await User.exists({ _id: boss }), null);
        assert.strictEqual(await User.findByIdAndUpdate(boss, { active: false }), null);
        assert.deepStrictEqual(await User.find().distinct("email"), ["ada@x.test"]);

        // Opting in finds it: this is how it signs in.
        assert.strictEqual((await User.findOne({ email }).setOptions({ withSuperadmin: true })).name, "System");
        assert.strictEqual((await User.findById(boss).setOptions({ withSuperadmin: true })).superadmin, true);

        // Records that already point at it still show a name, never a hole.
        await Note.create({ one: boss, many: [boss, ada._id] });
        const note = await Note.findOne().populate("one", "name").populate("many", "name").lean();
        assert.strictEqual(note.one?.name, "System");
        assert.deepStrictEqual(note.many.map((u) => u.name).sort(), ["Ada", "System"]);

        const shown = await Note.findOne().populate("one", "name email").lean();
        assert.deepStrictEqual(Object.keys(shown.one).sort(), ["_id", "name"], "a reference gives the name and nothing else");
        const whole = (await Note.findOne().populate("one")).toJSON();
        assert.strictEqual(whole.one.email, undefined);
        assert.strictEqual(whole.one.superadmin, undefined);
        assert.strictEqual((await mongoose.connection.collection("users").findOne({ _id: boss })).email, email, "masking never writes");

        // A fresh installation gets the account with the password it was given.
        await mongoose.connection.collection("users").deleteMany({});
        await ensureSuperadmin(User, { email, hash: "boot-hash" });
        assert.strictEqual((await mongoose.connection.collection("users").findOne({ email })).password, "boot-hash");

        console.log("hidden superadmin: all checks passed");
    } finally {
        await mongoose.disconnect();
        await mongo.stop();
    }
})().catch((error) => { console.error(error); process.exit(1); });

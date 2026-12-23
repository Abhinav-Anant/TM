/**
 * Fills a NEW jewellery installation with invented data for showing to a potential customer.
 *
 *   EDITION=jewellery node server/editions/jewellery/seed-demo.js
 *
 * It refuses unless EDITION=jewellery and the database is empty (no staff apart from the superadmin, no customers,
 * stock or tasks), so it can never write into a real shop or the ISP installation. To start over, drop the demo
 * database. Writes go straight to the database: nothing is sent to anyone. Bills and gold entries are made by the
 * same code the app uses, so every total on screen adds up.
 */
const bcrypt = require("bcryptjs");
const User = require("../../model/user.model.js");
const Department = require("../../model/department.model.js");
const Task = require("../../model/task.model.js");
const AppSetting = require("../../model/appSetting.model.js");
const { Customer, Rate, Item, Bill, Karigar, Job, GoldEntry, nextNumber } = require("./models.js");
const { saveShop, createBill, createGoldEntry, quoteBill } = require("./service.js");
const { today } = require("./input.js");

const PASSWORD = "demo1234";
const STAFF = [
    ["Meera Soni", "owner@demo.example", "admin", null],
    ["Rahul Verma", "manager@demo.example", "head", "Showroom"],
    ["Pooja Nair", "sales1@demo.example", "member", "Showroom"],
    ["Imran Sheikh", "sales2@demo.example", "member", "Showroom"],
    ["Deepak Jain", "workshop@demo.example", "head", "Workshop"],
];
const PEOPLE = ["Anita Sharma", "Rajesh Agarwal", "Sunita Gupta", "Vikram Singh", "Neha Kapoor", "Sanjay Mehta", "Kavita Joshi",
    "Arun Pillai", "Farah Khan", "Manoj Tiwari", "Priya Iyer", "Harish Bansal", "Ritu Malhotra", "Gaurav Saxena", "Lakshmi Rao",
    "Nitin Chopra", "Swati Deshmukh", "Amit Trivedi", "Rekha Menon", "Karan Bhatia", "Shalini Das", "Mohit Arora", "Geeta Yadav", "Suresh Patel"];
// category, purity, metal, typical net grams, stone grams, stone charge, making type, making
const PIECES = [
    ["Ring", "22K", "gold", 4.2, 0, 0, "perGram", 650], ["Ring", "18K", "gold", 3.1, 0.2, 18500, "percent", 14],
    ["Bangle", "22K", "gold", 12.5, 0, 0, "percent", 11], ["Chain", "22K", "gold", 10.4, 0, 0, "perGram", 550],
    ["Earrings", "22K", "gold", 5.8, 0.3, 2400, "perGram", 700], ["Necklace", "22K", "gold", 28.6, 1.1, 9800, "percent", 13],
    ["Mangalsutra", "22K", "gold", 14.2, 0.4, 1800, "perGram", 600], ["Pendant", "18K", "gold", 2.6, 0.15, 12000, "flat", 1800],
    ["Coin", "24K", "gold", 5, 0, 0, "flat", 450], ["Payal", "925", "silver", 62, 0, 0, "perGram", 18],
    ["Silver pooja set", "999", "silver", 240, 0, 0, "percent", 8], ["Toe ring", "925", "silver", 6, 0, 0, "flat", 150],
];
// Repeatable "random": the same demo every time.
let state = 7;
const random = () => (state = (state * 48271) % 2147483647) / 2147483647;
const between = (lo, hi) => lo + random() * (hi - lo);
const pick = (list) => list[Math.floor(random() * list.length)];

const assertEmpty = async () => {
    if (String(process.env.EDITION).toLowerCase() !== "jewellery") throw new Error("Demo data is for a jewellery installation: set EDITION=jewellery");
    const counts = await Promise.all([User, Task, Department, Customer, Rate, Item, Bill, Karigar, Job, GoldEntry].map((m) => m.countDocuments()));
    if (counts.some(Boolean)) throw new Error("This database already has data. Demo data goes only into an empty installation.");
};

const seedDemo = async () => {
    await assertEmpty();

    const departments = {};
    for (const name of ["Showroom", "Workshop"]) departments[name] = await Department.create({ name });
    // A made-up shop name for the header and the invoice; a name already saved on the Settings page stays.
    await AppSetting.updateOne({ _id: "app" }, { $setOnInsert: { companyName: "Soni Jewellers (demo)" } }, { upsert: true });
    const password = await bcrypt.hash(PASSWORD, 10);
    const staff = await User.insertMany(STAFF.map(([name, email, role, dept]) => ({
        name, email, role, password, memberships: dept ? [{ department: departments[dept]._id, head: role === "head" }] : [],
    })));
    const [owner, manager, sales1, sales2, workshop] = staff;

    // A month of rates drifting gently upwards.
    let gold24 = 9650;
    for (let back = 29; back >= 0; back -= 1) {
        gold24 = Math.round(gold24 + between(-35, 55));
        await Rate.create({ date: today(-back), gold24, gold22: Math.round(gold24 * 0.916), gold18: Math.round(gold24 * 0.75), silver: Math.round(between(112, 121)), setBy: owner._id });
    }

    // A few birthdays and anniversaries land this week.
    await saveShop({ name: "Soni Jewellers (demo)", address: "14, Johari Bazar, Jaipur", phone: "0141 000 0000", gstin: "08ABCDE1234F1Z5" });
    const customers = await Customer.insertMany(PEOPLE.map((name, i) => ({
        name, phone: `9190000000${String(i + 1).padStart(2, "0")}`,
        birthday: i % 6 === 0 ? `1988-${today(i % 5).slice(5)}` : `19${70 + (i % 30)}-0${1 + (i % 9)}-1${i % 9}`,
        anniversary: i % 7 === 3 ? `2012-${today(1 + (i % 4)).slice(5)}` : undefined,
        address: `${12 + i}, ${pick(["Johari Bazar", "MI Road", "Vaishali Nagar", "Malviya Nagar"])}, Jaipur`,
        ringSize: String(10 + (i % 8)), bangleSize: pick(["2.4", "2.6", "2.8"]),
    })));

    const items = [];
    for (let i = 0; i < 140; i += 1) {
        const [category, purity, metal, net, stoneWt, stoneCharge, makingType, making] = PIECES[i % PIECES.length];
        const netWt = Math.round(net * between(0.8, 1.25) * 1000) / 1000;
        items.push(await Item.create({
            tag: await nextNumber("tag", "J"), name: `${purity} ${category}`, category, metal, purity, netWt, stoneWt,
            grossWt: Math.round((netWt + stoneWt) * 1000) / 1000, stoneCharge, makingType, making,
            huid: metal === "gold" ? `HU${String(100000 + i * 37).slice(-6)}` : "", tray: `${category.split(" ")[0]} ${1 + (i % 3)}`,
        }));
    }

    // Bills over the month, oldest first so the numbers run with the dates; a few today.
    const counters = [sales1, sales2, manager];
    let next = 0;
    for (let back = 27; back >= 0; back -= 1) {
        const howMany = back === 0 ? 3 : random() < 0.6 ? 1 : random() < 0.5 ? 2 : 0;
        for (let n = 0; n < howMany && next < items.length; n += 1) {
            const sale = { customer: String(pick(customers)._id), items: [String(items[next++]._id)], date: today(-back) };
            const { total } = await quoteBill(sale);
            const paid = random() < 0.12 ? Math.round(total * 0.7) : total;
            const mode = pick(["Cash", "UPI", "Card", "Bank transfer"]);
            await createBill({ ...sale, pan: total > 200000 ? "ABCDE1234F" : "", payments: [{ mode: mode === "Cash" && paid > 50000 ? "UPI" : mode, amount: paid }] }, { _id: pick(counters)._id, role: "admin" }); // back-dated as an admin would, credited to that counter
        }
    }

    const karigars = await Karigar.insertMany(["Babulal", "Shyam Sunder", "Rafiq", "Gopal"].map((name) => ({ name })));
    const work = [
        ["Custom order", "Bridal necklace set, temple design", "22K", 62, -1, "With karigar"],
        ["Custom order", "Pair of kada bangles, matte finish", "22K", 34, 2, "With karigar"],
        ["Repair", "Chain clasp broken, solder and polish", "22K", 11, 0, "Quality check"],
        ["Custom order", "Solitaire ring mount, size 14", "18K", 4, 3, "With karigar"],
        ["Repair", "Resize two rings from 16 to 14", "22K", 8, 1, "Ready"],
        ["Custom order", "Mangalsutra with black beads", "22K", 18, 6, "Received"],
        ["Repair", "Replace missing stone in earring", "18K", 5, -2, "Ready"],
        ["Custom order", "Silver pooja thali with name engraving", "999", 310, 9, "Received"],
    ];
    for (const [i, [type, description, purity, estWeight, due, status]] of work.entries()) {
        const estimate = Math.round(estWeight * (purity === "999" ? 130 : gold24 * Number.parseInt(purity, 10) / 24) * 1.14);
        await Job.create({
            number: await nextNumber("job", "JOB-"), type, description, purity, estWeight, status,
            customer: customers[(i * 3) % customers.length]._id, estimate: type === "Repair" ? 800 + i * 150 : estimate,
            advance: type === "Repair" ? 0 : Math.round(estimate * 0.3), dueDate: today(due),
            karigar: status === "Received" ? null : karigars[i % karigars.length]._id, createdBy: sales1._id,
        });
    }
    const gold = [[0, "Issue", 120, -20], [0, "Receive", 52.4, -9], [0, "Wastage", 1.3, -9], [1, "Issue", 80, -14], [1, "Receive", 41.2, -4],
        [1, "Wastage", 0.9, -4], [2, "Issue", 45, -8], [2, "Receive", 44.1, -1], [2, "Wastage", 0.9, -1], [3, "Issue", 30, -3]];
    for (const [who, type, weight, when] of gold) {
        await createGoldEntry({ karigar: String(karigars[who]._id), type, weight, purity: "22K", date: today(when) }, workshop);
    }

    const chores = [
        ["Count the ring trays before opening", sales1, "High", 0, "To Do"], ["Call customers with anniversaries this week", sales2, "Medium", 0, "In Progress"],
        ["Send 12 pieces for hallmarking", manager, "High", 1, "To Do"], ["Collect the bridal set from Babulal", workshop, "Urgent", 0, "To Do"],
        ["Change the window display for wedding season", sales1, "Medium", 3, "To Do"], ["Deposit yesterday's cash at the bank", sales2, "High", -1, "To Do"],
        ["Check the silver stock against the register", workshop, "Medium", -2, "Completed"], ["Order new ring boxes and pouches", manager, "Low", 6, "To Do"],
    ];
    await Task.insertMany(chores.map(([title, who, priority, due, status]) => ({
        title, description: title, priority, status, assignedTo: [who._id], createdBy: [owner._id],
        dueDate: new Date(`${today(due)}T18:00:00+05:30`), completedAt: status === "Completed" ? new Date() : null, progress: status === "Completed" ? 100 : 0,
    })));

    return { password: PASSWORD, logins: STAFF.map(([, email, role]) => `${email} (${role})`), bills: await Bill.countDocuments(), items: items.length };
};

module.exports = { seedDemo };

if (require.main === module) {
    require("dotenv").config();
    const mongoose = require("mongoose");
    (async () => {
        await mongoose.connect(process.env.MONGO_URI);
        const result = await seedDemo();
        console.log(`Demo data ready: ${result.items} pieces, ${result.bills} bills.\nSign in with password ${result.password}:\n  ${result.logins.join("\n  ")}`);
        await mongoose.disconnect();
    })().catch(async (error) => {
        console.error(error.message);
        await mongoose.disconnect();
        process.exit(1);
    });
}

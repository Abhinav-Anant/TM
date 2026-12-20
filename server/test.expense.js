/**
 * Expense claim rules: what a valid claim is, and who approves it.
 * Run with: npm test   (no DB, no network, no framework)
 */
const assert = require("assert");
const { parseClaim, approvalRoute, CATEGORIES, PAY_METHODS } = require("./utils/expense.js");

const opts = { today: "2026-12-20", receiptAbove: 500 };
const base = { spentOn: "2026-12-19", amount: 250, category: "Fuel", description: "Petrol for site visit", department: "d1" };
const err = (body) => parseClaim({ ...base, ...body }, opts).error;

// --- parseClaim ------------------------------------------------------------
{
    assert.ok(CATEGORIES.includes("Client entertainment") && CATEGORIES.length === 6);
    assert.deepStrictEqual(PAY_METHODS, ["Cash", "UPI", "Bank transfer", "Other"]);

    for (const amount of [0, -1, 1000001, "abc", "", null]) assert.ok(err({ amount }), `amount ${amount} refused`);
    assert.strictEqual(parseClaim({ ...base, amount: 123.456 }, opts).amount, 123.46, "rounded to paise");
    assert.strictEqual(parseClaim({ ...base, amount: "99.5" }, opts).amount, 99.5, "numeric strings accepted");

    assert.ok(err({ category: "Holiday" }), "unknown category refused");
    assert.ok(err({ spentOn: "2026-12-21" }), "future day refused");
    assert.ok(err({ spentOn: "2025-12-01" }), "more than a year back refused");
    assert.ok(err({ spentOn: "19/12/2026" }), "only YYYY-MM-DD");
    assert.ok(!err({ spentOn: "2026-12-20" }), "today is fine");
    assert.ok(err({ description: "   " }), "blank description refused");
    assert.ok(err({ description: "x".repeat(301) }), "long description refused");

    assert.match(err({ amount: 501 }), /receipt/i, "receipt needed above the threshold");
    assert.ok(!err({ amount: 500 }), "not at the threshold");
    const ok = parseClaim({ ...base, amount: 501, receipts: ["/api/files/aaaaaaaaaaaaaaaaaaaaaaaa/bill.png"] }, opts);
    assert.ok(!ok.error);
    assert.deepStrictEqual(ok.receipts, ["/api/files/aaaaaaaaaaaaaaaaaaaaaaaa/bill.png"]);
    assert.ok(err({ receipts: ["https://evil.example/x.png"] }), "only uploaded files");
    assert.ok(err({ receipts: [1, 2, 3, 4, 5, 6].map((i) => `/api/files/${String(i).repeat(24)}/a.png`) }), "at most 5 receipts");
    assert.strictEqual(parseClaim({ ...base, receipts: ["/api/files/aaaaaaaaaaaaaaaaaaaaaaaa/a.png", "/api/files/aaaaaaaaaaaaaaaaaaaaaaaa/a.png"] }, opts).receipts.length, 1, "de-duplicated");
    assert.strictEqual(parseClaim({ ...base, description: "  Lunch  " }, opts).description, "Lunch");
    assert.strictEqual(parseClaim({ ...base, project: "" }, opts).project, null, "project is optional");
}

// --- approvalRoute ---------------------------------------------------------
{
    const member = { _id: "u1", role: "member", memberships: [{ department: "d1", head: false }] };
    const route = (claimant, extra = {}) => approvalRoute({ claimant, departmentId: "d1", headIds: ["h1", "h2"], otherAdminIds: ["a1"], ...extra });

    assert.deepStrictEqual(route(member), { route: "head", approverIds: ["h1", "h2"] }, "member -> their department's heads");
    assert.deepStrictEqual(route(member, { headIds: [] }), { route: "admin", approverIds: ["a1"] }, "no head -> admins");
    assert.deepStrictEqual(route({ ...member, memberships: [] }, { departmentId: null, headIds: [] }), { route: "admin", approverIds: ["a1"] }, "no department -> admins");

    const head = { _id: "h1", role: "head", memberships: [{ department: "d1", head: true }] };
    assert.deepStrictEqual(route(head), { route: "admin", approverIds: ["a1"] }, "a head's claim -> admins, never a co-head");
    const headRoleOnly = { _id: "h9", role: "head", memberships: [{ department: "d1", head: false }] };
    assert.strictEqual(route(headRoleOnly).route, "admin", "head role -> admins");

    const admin = { _id: "a0", role: "admin", memberships: [] };
    assert.deepStrictEqual(route(admin), { route: "admin", approverIds: ["a1"] }, "admin -> other admins");
    assert.deepStrictEqual(route(admin, { otherAdminIds: [] }), { route: "self", approverIds: [] }, "sole admin -> approved at once");
    assert.deepStrictEqual(route(member, { headIds: ["u1"] }), { route: "admin", approverIds: ["a1"] }, "never routed to the claimant");
}

console.log("expense rules: ok");

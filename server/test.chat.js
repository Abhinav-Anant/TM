/** The manager chat engine: grounding checks, privacy and the tool loop. No database, no network. */
const assert = require("assert");
const { ungrounded, redact, createChat } = require("./utils/chat.js");

const corpus = 'Who is late? {"total":3,"rows":[{"task":"Monthly AMC visit for the UPS","who":"Farah Qureshi","due":"19 Dec 2026","value":"₹1,50,000"}]}';
assert.deepStrictEqual(ungrounded('3 tasks. "Monthly AMC visit for the UPS" is with Farah Qureshi, due 19 Dec, worth ₹1,50,000.', corpus), []);
assert.ok(ungrounded("There are 7 late tasks.", corpus).includes("7"), "invented number");
assert.ok(ungrounded("There are seven late tasks.", corpus).includes("seven"), "invented number word");
assert.ok(ungrounded("The oldest is with Ravi Kumar.", corpus).includes("Ravi"), "invented name");
assert.ok(ungrounded('The task "Replace router" is late.', corpus).includes("Replace router"), "invented title");
assert.deepStrictEqual(ungrounded("I found no diesel records. Would you like expense claims instead?", "diesel"), []);

assert.strictEqual(redact("call +91 98765 43210 or a.b@x.in, PAN ABCDE1234F, Aadhaar 1234 5678 9012"),
    "call [phone] or [email], PAN [id], Aadhaar [id]");
assert.strictEqual(redact("₹1,50,000 on 19 Dec 2026"), "₹1,50,000 on 19 Dec 2026");

// --- the loop, with a scripted model ---------------------------------------------------------------
const lookup = {
    name: "tasks", title: "Tasks", description: "tasks", input_schema: { type: "object", properties: {} },
    run: async () => ({
        columns: [{ key: "task", label: "Task" }, { key: "phone", label: "Phone", private: true }],
        rows: [{ task: "Site survey", phone: "9876543210" }], total: 1, searched: ["open tasks"], link: "/admin/tasks",
        summary: ["1 task is open."],
    }),
};
const use = (name, input, id) => ({ content: [{ type: "tool_use", id, name, input }] });
const scripted = (replies) => {
    const sent = [];
    const run = async ({ messages, onTool }) => {
        for (const reply of replies.splice(0)) {
            sent.push(JSON.stringify(messages));
            for (const block of reply.content) {
                const out = await onTool(block.name, block.input);
                if (out.done) return out.value;
                sent.push(out.content);
            }
        }
        return null;
    };
    return { run, sent };
};
const user = { _id: "u1", role: "admin" };
const ask = (replies) => {
    const ai = scripted(replies);
    return createChat({ ai, lookups: [lookup] }).ask({ user, question: "What is open?" }).then((r) => ({ ...r, sent: ai.sent }));
};

(async () => {
    const good = await ask([use("tasks", {}, "a"), use("give_answer", { status: "answered", answer: '1 task is open: "Site survey".' }, "b")]);
    assert.strictEqual(good.grounded, true);
    assert.strictEqual(good.results[0].rows[0].phone, "9876543210", "the screen gets the private column");
    assert.ok(!good.sent.join("").includes("9876543210"), "the AI never does");

    const invented = await ask([
        use("tasks", {}, "a"),
        use("give_answer", { status: "answered", answer: "9 tasks are open." }, "b"),
        use("give_answer", { status: "answered", answer: "8 tasks are open." }, "c"),
    ]);
    assert.strictEqual(invented.grounded, false);
    assert.ok(!/[89] tasks/.test(invented.answer), "the invented figure is never shown");
    assert.strictEqual(invented.results.length, 1, "the records still are");

    const noLookup = await ask([use("give_answer", { status: "answered", answer: "All is well." }, "a")]);
    assert.strictEqual(noLookup.status, "no_data");
    assert.ok(noLookup.answer.startsWith("I don't have that data"));

    const none = await ask([use("give_answer", { status: "no_data", answer: "I don't have that data. I can list open tasks.", suggestions: ["Which tasks are open?"] }, "a")]);
    assert.strictEqual(none.status, "no_data");
    assert.deepStrictEqual(none.suggestions, ["Which tasks are open?"]);

    // The page brief: facts counted by the app; the AI's wording is used only if it stays inside them.
    const pages = [{ match: /^\/admin\/tasks$/, title: "Tasks", lookups: () => [["tasks", {}]] }];
    const briefWith = (text) => createChat({ ai: { tryWrite: async () => (text ? { summary: { text } } : { summary: null }) }, lookups: [lookup], pages }).brief({ user, path: "/admin/tasks" });
    assert.strictEqual((await briefWith("- 1 task is open.")).text, "- 1 task is open.");
    assert.strictEqual((await briefWith("- 40 tasks are open.")).text, "- 1 task is open.", "invented brief replaced by the app's lines");
    assert.strictEqual((await briefWith(null)).text, "- 1 task is open.", "AI off: still useful");
    const elsewhere = await createChat({ ai: {}, lookups: [lookup], pages }).brief({ user, path: "/profile" });
    assert.ok(elsewhere.text.length > 0);

    console.log("  [PASS] chat engine: grounding, privacy, tool loop");
})().catch((e) => { console.error(e); process.exit(1); });

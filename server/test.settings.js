/**
 * The admin Settings area: how saved values, the .env and built-in defaults combine, what an admin may
 * save, and that company-wide alert defaults reach everyone who has not chosen for themselves.
 * Run with: npm test   (no DB, no network)
 */
const assert = require("assert");
const { resolve, validate, apply, current, view } = require("./utils/appSettings.js");
const { wants, describe } = require("./utils/notificationPrefs.js");

// --- resolve: saved > env > default -------------------------------------------------
{
    const none = resolve(null, {});
    assert.strictEqual(none.companyName, "Task Manager", "default company name");
    assert.strictEqual(none.smtp.host, "", "no SMTP host by default");
    assert.strictEqual(none.smtp.port, 587, "SMTP port defaults to 587");
    assert.strictEqual(none.smtp.secure, false);
    assert.strictEqual(none.reminders.windowHours, 24);
    assert.strictEqual(none.reminders.escalateAfterDays, 2);
    assert.strictEqual(none.reminders.ackRemindHours, 24);
    assert.strictEqual(none.whatsapp.companyUser, null);
    assert.deepStrictEqual(none.notificationDefaults, {});

    const env = {
        SMTP_HOST: "smtp.env.test", SMTP_PORT: "465", SMTP_SECURE: "true", SMTP_USER: "envuser", SMTP_PASS: "envpass",
        SMTP_FROM: "Env <env@test>", REMINDER_WINDOW_HOURS: "12", ESCALATE_AFTER_DAYS: "0", ACK_REMIND_HOURS: "0.002",
        WHATSAPP_COMPANY_EMAIL: " Company@Example.test ",
    };
    const fromEnv = resolve(null, env);
    assert.deepStrictEqual(fromEnv.smtp, { host: "smtp.env.test", port: 465, secure: true, user: "envuser", pass: "envpass", from: "Env <env@test>" });
    assert.strictEqual(fromEnv.reminders.windowHours, 12);
    assert.strictEqual(fromEnv.reminders.escalateAfterDays, 0, "0 days in the .env is kept, not replaced by the default");
    assert.strictEqual(fromEnv.reminders.ackRemindHours, 0.002);
    assert.strictEqual(fromEnv.whatsapp.companyEmail, "company@example.test");
    assert.strictEqual(fromEnv.sources.smtp, "env");

    const saved = {
        companyName: "Leo Prime",
        smtp: { host: "smtp.app.test", port: 2525, secure: false, user: "appuser", from: "App <app@test>", passSealed: null },
        reminders: { windowHours: 6 },
        whatsapp: { companyUser: "64b000000000000000000001" },
        notificationDefaults: { comment: { whatsapp: false } },
    };
    const both = resolve(saved, env, (sealed) => sealed);
    assert.strictEqual(both.companyName, "Leo Prime");
    assert.strictEqual(both.smtp.host, "smtp.app.test", "a saved host wins over the .env");
    assert.strictEqual(both.smtp.pass, "envpass", "no saved password: the .env one is still used");
    assert.strictEqual(both.reminders.windowHours, 6);
    assert.strictEqual(both.reminders.escalateAfterDays, 0, "unsaved reminder fields still come from the .env");
    assert.strictEqual(both.whatsapp.companyUser, "64b000000000000000000001");
    assert.strictEqual(both.sources.smtp, "app");

    const sealedPass = resolve({ smtp: { host: "h", from: "f@x", passSealed: "SEALED" } }, env, (s) => (s === "SEALED" ? "secret" : null));
    assert.strictEqual(sealedPass.smtp.pass, "secret", "a saved password is opened and used");
}

// --- validate: what an admin may save ---------------------------------------------------
{
    assert.deepStrictEqual(validate({ companyName: "  Leo Prime  " }).set, { companyName: "Leo Prime" });
    assert.deepStrictEqual(validate({ companyName: "" }).unset, ["companyName"], "empty name goes back to the default");
    assert.ok(validate({ companyName: "x".repeat(61) }).error, "name too long");
    assert.ok(validate({ companyName: 5 }).error, "name must be text");

    const smtp = validate({ smtp: { host: "smtp.x.test", port: 465, secure: true, user: "u", from: "Co <co@x.test>", pass: "pw" } });
    assert.strictEqual(smtp.error, undefined);
    assert.strictEqual(smtp.set["smtp.host"], "smtp.x.test");
    assert.strictEqual(smtp.set["smtp.port"], 465);
    assert.strictEqual(smtp.set["smtp.secure"], true);
    assert.strictEqual(smtp.password, "pw", "the password is handed back for sealing, never put in `set` as text");
    assert.ok(!Object.values(smtp.set).includes("pw"));
    assert.ok(validate({ smtp: { port: 0 } }).error, "port out of range");
    assert.ok(validate({ smtp: { port: 70000 } }).error, "port out of range");
    assert.ok(validate({ smtp: { from: "not an address" } }).error, "from must hold an address");
    assert.ok(validate({ smtp: { host: "bad host!" } }).error, "host must look like a host name");
    assert.deepStrictEqual(validate({ smtp: { clearPassword: true } }).unset, ["smtp.passSealed"]);
    assert.ok(validate({ smtp: { reset: true } }).unset.includes("smtp"), "reset goes back to the .env");

    assert.strictEqual(validate({ reminders: { windowHours: 48, escalateAfterDays: 3, ackRemindHours: 12 } }).set["reminders.windowHours"], 48);
    assert.ok(validate({ reminders: { windowHours: 0 } }).error);
    assert.ok(validate({ reminders: { windowHours: 200 } }).error);
    assert.ok(validate({ reminders: { escalateAfterDays: 31 } }).error);
    assert.ok(validate({ reminders: { ackRemindHours: "soon" } }).error);

    assert.strictEqual(validate({ whatsapp: { companyUser: "64b000000000000000000001" } }).set["whatsapp.companyUser"], "64b000000000000000000001");
    assert.deepStrictEqual(validate({ whatsapp: { companyUser: null } }).unset, ["whatsapp.companyUser"]);
    assert.ok(validate({ whatsapp: { companyUser: "nope" } }).error);

    const defaults = validate({ notificationDefaults: { comment: { whatsapp: false, email: true } } });
    assert.deepStrictEqual(defaults.set.notificationDefaults, { comment: { whatsapp: false, email: true } });
    assert.ok(validate({ notificationDefaults: { nosuchevent: { email: true } } }).error, "unknown event");
    assert.ok(validate({ notificationDefaults: { comment: { fax: true } } }).error, "unknown channel");
    assert.ok(validate({ notificationDefaults: { comment: { email: "yes" } } }).error, "must be true/false");

    assert.ok(validate({ somethingElse: 1 }).error, "unknown section");
    assert.ok(validate({ ai: { key: "sk-ant" } }).error, "the AI key can never be saved here");
}

// --- view: what the browser sees -------------------------------------------------------
{
    apply({ smtp: { host: "smtp.app.test", from: "a@b.test", passSealed: "SEALED" } }, { SMTP_PASS: "envpass" }, () => "secret");
    const shown = view();
    const text = JSON.stringify(shown);
    assert.ok(!text.includes("secret") && !text.includes("envpass") && !text.includes("SEALED"), "no password ever goes to the browser");
    assert.strictEqual(shown.smtp.passwordSet, true);
    assert.strictEqual(shown.smtp.passwordSource, "app");
    assert.strictEqual(current().smtp.pass, "secret", "the server itself can use it");
}

// --- company-wide alert defaults ----------------------------------------------------------
{
    apply({ notificationDefaults: { comment: { whatsapp: false, email: true } } }, {});
    const nobody = { notificationPrefs: {} };
    assert.strictEqual(wants(nobody, "comment", "whatsapp"), false, "the company default turns WhatsApp off for comments");
    assert.strictEqual(wants(nobody, "comment", "email"), true, "...and email on");
    assert.strictEqual(wants(nobody, "assigned", "whatsapp"), true, "other events keep the built-in default");
    const chose = { notificationPrefs: { events: { comment: { whatsapp: true } } } };
    assert.strictEqual(wants(chose, "comment", "whatsapp"), true, "a person's own choice still wins");
    const off = { notificationPrefs: { channels: { email: false } } };
    assert.strictEqual(wants(off, "comment", "email"), false, "a person's master switch still wins");
    const row = describe({ role: "member", notificationPrefs: {} }).events.find((e) => e.key === "comment");
    assert.strictEqual(row.whatsapp, false, "My Profile shows the company default");
    apply(null, {});
    assert.strictEqual(wants(nobody, "comment", "whatsapp"), true, "back to the built-in default");
}

console.log("settings tests passed");

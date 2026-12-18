// Pure contract tests for GET /v1/activity. No host, no network.
"use strict";
const test = require("node:test");
const a = require("node:assert/strict");
const model = require("../plugin/activity-model");

test("parses the contract, drops extra content fields and aggregates totals", () => {
    const payload = {
        sessions: [
            { id: "ses-old", messages: 2, tools: 1, errors: 0, updatedAt: 1000, title: "private title", content: "private content" },
            { id: "ses-new", messages: 10, tools: 3, errors: 2, updatedAt: 3000, messagesList: ["private"] },
            { id: "ses-mid", messages: 5, tools: 0, errors: 0, updatedAt: 2000 },
        ],
        pending: 1,
    };
    const result = model.parseActivity(payload);
    a.equal(result.ok, true);
    a.deepEqual(result.value.sessions.map((s) => s.id), ["ses-new", "ses-mid", "ses-old"]);
    a.deepEqual(result.value.totals, { sessions: 3, messages: 17, tools: 4, errors: 2 });
    a.equal(result.value.pending, 1);
    a.equal(result.value.lastUpdatedAt, 3000);
    for (const session of result.value.sessions) {
        a.deepEqual(Object.keys(session).sort(), ["errors", "id", "messages", "tools", "updatedAt"]);
    }
    a.equal(JSON.stringify(result.value).includes("private"), false);
});

test("accepts an empty backend answer", () => {
    const result = model.parseActivity({ sessions: [], pending: 0 });
    a.equal(result.ok, true);
    a.deepEqual(result.value.sessions, []);
    a.deepEqual(result.value.totals, { sessions: 0, messages: 0, tools: 0, errors: 0 });
    a.equal(result.value.pending, 0);
    a.equal(result.value.lastUpdatedAt, 0);
});

test("reads at most the first 100 entries and sorts them newest first", () => {
    const sessions = Array.from({ length: 105 }, (_, i) => ({
        id: "s" + String(i).padStart(3, "0"), messages: 1, tools: 1, errors: 0, updatedAt: 1000 + i,
    }));
    const result = model.parseActivity({ sessions, pending: 0 });
    a.equal(result.ok, true);
    a.equal(result.value.sessions.length, model.MAX_SESSIONS);
    a.equal(result.value.sessions[0].id, "s099");
    a.equal(result.value.sessions.at(-1).id, "s000");
    a.equal(result.value.totals.sessions, 100);
});

test("rejects a payload that is not the documented object", () => {
    for (const payload of [null, [], "x", 4, {}, { sessions: {} }, { sessions: [], pending: -1 },
        { sessions: [], pending: 1.5 }, { sessions: [], pending: "1" }, { sessions: [], pending: undefined }]) {
        const result = model.parseActivity(payload);
        a.equal(result.ok, false, JSON.stringify(payload));
        a.equal(result.error.code, "format");
    }
});

test("rejects malformed session entries with a path, never a value", () => {
    const base = { id: "s1", messages: 1, tools: 0, errors: 0, updatedAt: 1 };
    const cases = [
        [{ ...base, id: "" }, "sessions[0].id"],
        [{ ...base, id: "x".repeat(201) }, "sessions[0].id"],
        [{ ...base, id: "x\ny" }, "sessions[0].id"],
        [{ ...base, id: 7 }, "sessions[0].id"],
        [{ ...base, messages: -1 }, "sessions[0].messages"],
        [{ ...base, messages: 1.5 }, "sessions[0].messages"],
        [{ ...base, messages: "1" }, "sessions[0].messages"],
        [{ ...base, tools: -2 }, "sessions[0].tools"],
        [{ ...base, errors: 0.5 }, "sessions[0].errors"],
        [{ ...base, updatedAt: -1 }, "sessions[0].updatedAt"],
        [{ ...base, updatedAt: "1" }, "sessions[0].updatedAt"],
        [{ ...base, updatedAt: Infinity }, "sessions[0].updatedAt"],
        [null, "sessions[0]"],
    ];
    for (const [entry, path] of cases) {
        const result = model.parseActivity({ sessions: [entry], pending: 0 });
        a.equal(result.ok, false, path);
        a.equal(result.error.code, "format");
        a.ok(result.error.message.startsWith(path), result.error.message);
    }
});

test("relative time is human and deterministic", () => {
    const now = Date.UTC(2026, 0, 31, 12, 0, 0);
    a.equal(model.relativeTime(0, now), "sin fecha");
    a.equal(model.relativeTime(now - 30 * 1000, now), "ahora");
    a.equal(model.relativeTime(now - 5 * 60 * 1000, now), "hace 5 min");
    a.equal(model.relativeTime(now - 3 * 60 * 60 * 1000, now), "hace 3 h");
    a.equal(model.relativeTime(now - 2 * 24 * 60 * 60 * 1000, now), "hace 2 d");
    a.equal(model.relativeTime(Date.UTC(2026, 0, 1), now), "2026-01-01");
    a.equal(model.relativeTime(now + 60 * 1000, now), "ahora");
});

test("exact time is compact UTC or a clear placeholder", () => {
    a.equal(model.exactTime(0), "sin fecha");
    a.equal(model.exactTime(Date.UTC(2026, 0, 2, 3, 4, 5)), "2026-01-02 03:04:05 UTC");
});

test("accepts only bounded display labels", () => {
    const row = {id:"ses-x", messages:1, tools:0, errors:0, updatedAt:1};
    const labels = {agent:"bot-pedro", conversation:"Resumen", project:"Ventas"};
    const parse = fields => model.parseActivity({pending:0, sessions:[{...row,...fields}]}).value.sessions[0];
    a.deepEqual(parse(labels), {...row,...labels});
    a.deepEqual(parse({agent:"fake\nagent", conversation:"Bearer private", project:"a".repeat(101)}), row);
});

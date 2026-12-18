// Pure contract tests for GET /v1/overview and the review actions. No host, no network.
"use strict";
const test = require("node:test");
const a = require("node:assert/strict");
const model = require("../plugin/overview-model");

const NOW = Date.UTC(2026, 0, 31, 12, 0, 0);
const MULTILINE = "line one\nline two\tend";
const raw = () => ({
    agents: [
        {
            id: "agent-b", name: "Lucía", lastReviewAt: NOW - 2000, lastChangeAt: NOW - 3000,
            files: [
                { path: "topics/ventas.md", updatedAt: NOW - 4000, versions: 1, hash: "abc", editable: true, extra: "private" },
                { path: "MEMORY.md", updatedAt: NOW - 1000, versions: 4, hash: "0123456789abcdef", editable: true },
            ],
            secret: "private agent",
        },
        {
            id: "agent-a", name: "Andrés", lastReviewAt: 0, lastChangeAt: 0,
            files: [],
        },
    ],
    reviews: [
        {
            id: "rev-old", agentId: "agent-a", sessionId: "ses-old", trigger: "auto", status: "applied",
            summary: "Aplicada", path: "archive.md", before: "a", after: "b", createdAt: NOW - 5000,
            content: "private review",
        },
        {
            id: "rev-new", agentId: "agent-b", sessionId: "ses-new", trigger: "manual", status: "proposed",
            summary: "Actualizar memoria", path: "MEMORY.md", before: MULTILINE, after: MULTILINE + "\nfin",
            createdAt: NOW - 1000,
        },
    ],
    groups: [
        {
            agentId: "agent-b", key: "entrega-enlace", category: "conducta", summary: "Faltan enlaces en las respuestas",
            count: 3, rootCause: "La regla no está en las instrucciones", confidence: 0.8, component: "AGENTS.md",
            recommendation: "Agregar una regla que exija el enlace de la PR.", secret: "private group",
        },
    ],
    history: [
        {
            id: "hist-old", agentId: "agent-a", path: "topics/ventas.md", author: "Andrés",
            before: MULTILINE, after: "after", createdAt: NOW - 6000,
        },
        {
            id: "hist-new", agentId: "agent-b", path: "MEMORY.md", author: "Lucía",
            before: "before", after: "after", createdAt: NOW - 2000,
        },
    ],
    automation: { enabled: true, lastRunAt: NOW - 10000, error: "", mode: "local", canManage: true, autoMemory: true, extra: "private" },
});

test("parses the overview, sorts it and aggregates counts", () => {
    const result = model.parseOverview(raw());
    a.equal(result.ok, true);
    const value = result.value;
    a.deepEqual(value.agents.map((agent) => agent.id), ["agent-a", "agent-b"]);
    a.deepEqual(value.agents[1].files.map((file) => file.path), ["MEMORY.md", "topics/ventas.md"]);
    a.deepEqual(value.reviews.map((review) => review.id), ["rev-new", "rev-old"]);
    a.deepEqual(value.history.map((entry) => entry.id), ["hist-new", "hist-old"]);
    a.deepEqual(value.counts, { agents: 2, files: 2, reviews: 2, proposed: 1, history: 2 });
    a.equal(value.automation.mode, "local");
    a.equal(value.automation.canManage, true);
    a.equal(value.reviews[0].editable, true);
    a.equal(value.reviews[1].editable, false);
    a.equal(value.agents[1].files[0].hash, "0123456789abcdef");
    a.equal(value.agents[1].files[0].editable, true);
    a.equal(value.agents[1].files[1].editable, true);
    a.equal(value.reviews[0].before, MULTILINE);
    a.equal(value.automation.autoMemory, true);
    a.deepEqual(value.groups, [{
        agentId: "agent-b", key: "entrega-enlace", category: "conducta", summary: "Faltan enlaces en las respuestas",
        count: 3, rootCause: "La regla no está en las instrucciones", confidence: 0.8, component: "AGENTS.md",
        recommendation: "Agregar una regla que exija el enlace de la PR.",
    }]);
    a.equal(JSON.stringify(value).includes("private"), false);
});

test("missing lists and automation do not block the overview", () => {
    for (const payload of [{}, { agents: undefined, reviews: undefined, history: undefined, automation: undefined },
        { agents: [], reviews: [], history: [] }]) {
        const result = model.parseOverview(payload);
        a.equal(result.ok, true, JSON.stringify(payload));
        a.deepEqual(result.value.counts, { agents: 0, files: 0, reviews: 0, proposed: 0, history: 0 });
        a.equal(result.value.automation.mode, "");
        a.equal(result.value.automation.canManage, false);
        a.equal(result.value.automation.autoMemory, false);
        a.deepEqual(result.value.groups, []);
    }
});

test("automation.mode is optional and never implies AI when missing or unknown", () => {
    const base = { agents: [], reviews: [], history: [] };
    a.equal(model.parseOverview({ ...base, automation: { enabled: true, lastRunAt: 1, error: "", mode: "local" } }).value.automation.mode, "local");
    a.equal(model.parseOverview({ ...base, automation: { enabled: true, lastRunAt: 1, error: "", mode: "model" } }).value.automation.mode, "model");
    a.equal(model.parseOverview({ ...base, automation: { enabled: true, lastRunAt: 1, error: "" } }).value.automation.mode, "");
    a.equal(model.parseOverview({ ...base, automation: { enabled: true, lastRunAt: 1, error: "", mode: "magic" } }).value.automation.mode, "");
});

test("automation.autoMemory is a read-only boolean opt-in; missing means false", () => {
    const base = { agents: [], reviews: [], history: [] };
    const withAuto = (autoMemory) => model.parseOverview({ ...base, automation: { enabled: true, lastRunAt: 1, error: "", autoMemory } });
    a.equal(withAuto(true).ok, true);
    a.equal(withAuto(true).value.automation.autoMemory, true);
    a.equal(withAuto(false).value.automation.autoMemory, false);
    a.equal(model.parseOverview({ ...base, automation: { enabled: true, lastRunAt: 1, error: "" } }).value.automation.autoMemory, false);
    for (const bad of ["true", 1, null, {}, []]) {
        const result = withAuto(bad);
        a.equal(result.ok, false, JSON.stringify(bad));
        a.equal(result.error.code, "format");
        a.ok(result.error.message.startsWith("automation.autoMemory"), result.error.message);
    }
});

test("automation.canManage===false marks the token as read-only; missing or malformed stays read-only", () => {
    const base = { agents: [], reviews: [], history: [] };
    const read = model.parseOverview({ ...base, automation: { enabled: true, lastRunAt: 1, error: "", canManage: false } });
    a.equal(read.value.automation.canManage, false);
    const manage = model.parseOverview({ ...base, automation: { enabled: true, lastRunAt: 1, error: "", canManage: true } });
    a.equal(manage.value.automation.canManage, true);
    const missing = model.parseOverview({ ...base, automation: { enabled: true, lastRunAt: 1, error: "" } });
    a.equal(missing.value.automation.canManage, false);
    const unknown = model.parseOverview({ ...base, automation: { enabled: true, lastRunAt: 1, error: "", canManage: "yes" } });
    a.equal(unknown.value.automation.canManage, false);
});

test("reads at most 100 agents, 500 files, 100 reviews and 100 history entries", () => {
    const agents = Array.from({ length: 105 }, (_, i) => ({
        id: "a" + i, name: "A" + i, lastReviewAt: 0, lastChangeAt: 0,
        files: Array.from({ length: 505 }, (_, j) => ({
            path: "f" + String(j).padStart(3, "0"), updatedAt: 0, versions: 0, hash: "",
        })),
    }));
    const reviews = Array.from({ length: 105 }, (_, i) => ({
        id: "r" + i, agentId: "a0", sessionId: "s" + i, trigger: "", status: "proposed",
        summary: "", path: "MEMORY.md", before: "", after: "", createdAt: i,
    }));
    const history = Array.from({ length: 105 }, (_, i) => ({
        id: "h" + i, agentId: "a0", path: "MEMORY.md", author: "", before: "", after: "", createdAt: i,
    }));
    const groups = Array.from({ length: 105 }, (_, i) => ({ agentId: "a0", key: "g" + i }));
    const result = model.parseOverview({ agents, reviews, history, groups });
    a.equal(result.ok, true);
    a.equal(result.value.agents.length, model.MAX_AGENTS);
    a.equal(result.value.agents[0].files.length, model.MAX_FILES);
    a.equal(result.value.reviews.length, model.MAX_REVIEWS);
    a.equal(result.value.history.length, model.MAX_HISTORY);
    a.equal(result.value.groups.length, model.MAX_GROUPS);
    a.equal(result.value.groups[0].key, "g0");
});

test("rejects malformed payloads and fields with a safe path", () => {
    const cases = [
        [null, "payload"],
        [[], "payload"],
        ["x", "payload"],
        [{ agents: {} }, "agents"],
        [{ reviews: {} }, "reviews"],
        [{ history: {} }, "history"],
        [{ automation: [] }, "automation"],
        [{ agents: [null] }, "agents[0]"],
        [{ agents: [{ id: "", name: "x", lastReviewAt: 0, lastChangeAt: 0, files: [] }] }, "agents[0].id"],
        [{ agents: [{ id: "a", lastReviewAt: "0", lastChangeAt: 0, files: [] }] }, "agents[0].lastReviewAt"],
        [{ agents: [{ id: "a", name: "x", lastReviewAt: 0, lastChangeAt: 0, files: {} }] }, "agents[0].files"],
        [{ agents: [{ id: "a", name: "x", lastReviewAt: 0, lastChangeAt: 0, files: [{ path: "", updatedAt: 0, versions: 0, hash: "" }] }] }, "files[0].path"],
        [{ agents: [{ id: "a", name: "x", lastReviewAt: 0, lastChangeAt: 0, files: [{ path: "p", updatedAt: 0, versions: -1, hash: "" }] }] }, "files[0].versions"],
        [{ reviews: [{ id: "r", agentId: "a", sessionId: "s", trigger: "", status: "unknown", summary: "", path: "MEMORY.md", before: "", after: "", createdAt: 0 }] }, "reviews[0].status"],
        [{ reviews: [{ id: "r", agentId: "a", sessionId: "s", trigger: "", status: "proposed", summary: "", path: "", before: "", after: "", createdAt: 0 }] }, "reviews[0].path"],
        [{ reviews: [{ id: "r", agentId: "a", sessionId: "s", trigger: "", status: "proposed", summary: "", path: "MEMORY.md", before: "\u0000", after: "", createdAt: 0 }] }, "reviews[0].before"],
        [{ history: [{ id: "h", agentId: "a", path: "", author: "", before: "", after: "", createdAt: 0 }] }, "history[0].path"],
        [{ history: [{ id: "h", agentId: "a", path: "p", author: 7, before: "", after: "", createdAt: 0 }] }, "history[0].author"],
        [{ automation: { enabled: "yes", lastRunAt: 0, error: "" } }, "automation.enabled"],
        [{ automation: { enabled: true, lastRunAt: -1, error: "" } }, "automation.lastRunAt"],
        [{ automation: { enabled: true, lastRunAt: 0, error: "", autoMemory: "yes" } }, "automation.autoMemory"],
        [{ groups: {} }, "groups"],
        [{ groups: [null] }, "groups[0]"],
        [{ groups: [{ key: "k" }] }, "groups[0].agentId"],
        [{ groups: [{ agentId: "a", key: "" }] }, "groups[0].key"],
        [{ groups: [{ agentId: "a", key: "k", summary: 7 }] }, "groups[0].summary"],
        [{ groups: [{ agentId: "a", key: "k", count: -1 }] }, "groups[0].count"],
        [{ groups: [{ agentId: "a", key: "k", confidence: {} }] }, "groups[0].confidence"],
        [{ groups: [{ agentId: "a", key: "k", confidence: 200 }] }, "groups[0].confidence"],
        [{ groups: [{ agentId: "a", key: "k", confidence: null }] }, "groups[0].confidence"],
        [{ groups: [{ agentId: "a", key: "k", rootCause: "\u0000" }] }, "groups[0].rootCause"],
        [{ groups: [{ agentId: "a", key: "k", recommendation: "x".repeat(4001) }] }, "groups[0].recommendation"],
        [{ agents: [{ id: "a", name: "x", lastReviewAt: 0, lastChangeAt: 0, files: [{ path: "archive.md", updatedAt: 0, versions: 0, hash: "", editable: "yes" }] }] }, "files[0].editable"],
        [{ reviews: [{ id: "r", agentId: "a", sessionId: "s", trigger: "", status: "proposed", summary: "", path: "MEMORY.md", before: "", after: "", createdAt: 0, editable: "yes" }] }, "reviews[0].editable"],
    ];
    for (const [payload, path] of cases) {
        const result = model.parseOverview(payload);
        a.equal(result.ok, false, JSON.stringify(payload));
        a.equal(result.error.code, "format");
        a.ok(result.error.message.startsWith(path), result.error.message);
    }
});

test("rejects oversized text but allows the documented bound", () => {
    const review = {
        id: "r", agentId: "a", sessionId: "s", trigger: "", status: "proposed",
        summary: "", path: "MEMORY.md", before: "", after: "", createdAt: 0,
    };
    a.equal(model.parseOverview({ reviews: [{ ...review, after: "x".repeat(model.MAX_TEXT) }] }).ok, true);
    const tooLong = model.parseOverview({ reviews: [{ ...review, after: "x".repeat(model.MAX_TEXT + 1) }] });
    a.equal(tooLong.ok, false);
    a.equal(tooLong.error.code, "format");
    a.match(tooLong.error.message, /reviews\[0\]\.after/);
});

test("only the bounded editable allowlist is accepted", () => {
    for (const path of ["MEMORY.md", "AGENTS.md", "topics/ventas.md", "topics/a-b_c.1.md", ".agents/skills/revision/SKILL.md"]) {
        a.equal(model.isEditablePath(path), true, path);
    }
    for (const path of ["", "memory.md", "archive.md", "bot/MEMORY.md", "bot/AGENTS.md", "x/topics/ventas.md",
        "topics/ventas.txt", "topics/a/b.md", "topics/../MEMORY.md", "topics/.hidden.md", "topics/ventas.md/",
        ".agents/skills/x/other.md", ".agents/skills/x/y/SKILL.md", ".agents/skills/.hidden/SKILL.md",
        "AGENTS.md.bak", "topics\\ventas.md", "MEMORY.md\u0000", null, 7]) {
        a.equal(model.isEditablePath(path), false, String(path));
    }
});

test("inventory and review editable flags never widen the allowlist", () => {
    const file = (path, extra) => ({ path, updatedAt: 0, versions: 0, hash: "", ...(extra || {}) });
    const result = model.parseOverview({
        agents: [{
            id: "a", name: "A", lastReviewAt: 0, lastChangeAt: 0,
            files: [
                file("MEMORY.md", { editable: true }),
                file("AGENTS.md", { editable: true }),
                file("topics/ventas.md", { editable: false }),
                file("topics/ventas.md", { editable: true }),
                file(".agents/skills/revision/SKILL.md"),
                file("MEMORY.md"),
                file("archive.md", { editable: true }),
                file("secret.txt", { editable: true }),
            ],
        }],
        reviews: [
            { id: "r1", agentId: "a", sessionId: "s", trigger: "", status: "proposed", summary: "", path: "AGENTS.md", before: "", after: "", createdAt: 0, editable: false },
            { id: "r2", agentId: "a", sessionId: "s", trigger: "", status: "proposed", summary: "", path: "topics/ventas.md", before: "", after: "", createdAt: 0 },
            { id: "r3", agentId: "a", sessionId: "s", trigger: "", status: "proposed", summary: "", path: "archive.md", before: "", after: "", createdAt: 0 },
        ],
    });
    a.equal(result.ok, true, JSON.stringify(result.error));
    a.deepEqual(result.value.agents[0].files.map((entry) => entry.editable), [false, true, true, false, false, false, false, true]);
    a.deepEqual(model.editableFilesFor(result.value.agents, "a").map((entry) => entry.path),
        ["AGENTS.md", "MEMORY.md", "topics/ventas.md"]);
    a.deepEqual(model.editableFilesFor(result.value.agents, "missing"), []);
    a.deepEqual(result.value.reviews.map((review) => review.editable), [false, true, false]);
});

test("reversion eligibility respects the allowlist, content and external non-memory edits", () => {
    const entry = (overrides) => ({ id: "h", agentId: "a", path: "MEMORY.md", author: "approval", before: "a", after: "b", createdAt: 1, ...overrides });
    for (const path of ["MEMORY.md", "AGENTS.md", "topics/ventas.md", ".agents/skills/revision/SKILL.md"]) {
        a.equal(model.isRevertibleEntry(entry({ path })), true, path);
    }
    a.equal(model.isRevertibleEntry(entry({ path: "MEMORY.md", author: "unknown" })), true);
    a.equal(model.isRevertibleEntry(entry({ path: "MEMORY.md", author: "automatic" })), true);
    a.equal(model.isRevertibleEntry(entry({ path: "AGENTS.md", author: "revert" })), true);
    a.equal(model.isRevertibleEntry(entry({ path: "AGENTS.md", author: "unknown" })), false);
    a.equal(model.isRevertibleEntry(entry({ path: "AGENTS.md", author: "automatic" })), false);
    a.equal(model.isRevertibleEntry(entry({ path: "topics/ventas.md", author: "unknown" })), false);
    a.equal(model.isRevertibleEntry(entry({ path: "archive.md", author: "approval" })), false);
    a.equal(model.isRevertibleEntry(entry({ before: "" })), false);
    a.equal(model.isRevertibleEntry(entry({ before: "   " })), false);
    a.equal(model.isRevertibleEntry(entry({ after: "" })), false);
    a.equal(model.isRevertibleEntry(null), false);
});

test("group fields accept numeric or string confidence and bounded defaults", () => {
    const result = model.parseOverview({
        groups: [
            { agentId: "a", key: "g1", confidence: "alta" },
            { agentId: "a", key: "g2", category: "calidad", summary: "Resumen\nlínea 2", count: 5, rootCause: "Causa",
                confidence: 85, component: "MEMORY.md", recommendation: "Añadir\nregla", extra: "ignored" },
            { agentId: "a", key: "g3" },
        ],
    });
    a.equal(result.ok, true, JSON.stringify(result.error));
    a.deepEqual(result.value.groups[0], {
        agentId: "a", key: "g1", category: "", summary: "", count: 0, rootCause: "", confidence: "alta", component: "", recommendation: "",
    });
    a.equal(result.value.groups[1].summary, "Resumen\nlínea 2");
    a.equal(result.value.groups[1].recommendation, "Añadir\nregla");
    a.equal(result.value.groups[1].confidence, 85);
    a.equal(result.value.groups[1].extra, undefined);
    a.equal(result.value.groups[2].confidence, "");
    a.equal(model.confidenceText(0.8), "0.8");
    a.equal(model.confidenceText("alta"), "alta");
    a.equal(model.confidenceText(""), "Sin informar");
});

test("short helpers never invent content", () => {
    a.equal(model.hashShort(""), "sin hash");
    a.equal(model.hashShort("abc"), "abc");
    a.equal(model.hashShort("0123456789abcdef"), "0123456789ab…");
    a.equal(model.shortId("short"), "short");
    a.equal(model.shortId("0123456789abcdefghijklmnop"), "0123456789ab…klmnop");
});

test("status labels, tones and action eligibility are explicit", () => {
    a.equal(model.statusLabel("proposed"), "Propuesta");
    a.equal(model.statusLabel("clear"), "Sin cambios");
    a.equal(model.statusTone("applied"), "success");
    a.equal(model.statusTone("conflict"), "warning");
    a.equal(model.statusTone("nope"), "muted");
    a.equal(model.canAct("proposed"), true);
    for (const status of ["queued", "running", "rejected", "applied", "failed", "clear", "conflict"]) {
        a.equal(model.canAct(status), false, status);
    }
});

test("previewText keeps short text and cuts long text without a broken surrogate", () => {
    a.deepEqual(model.previewText("abc", 10), { text: "abc", truncated: false });
    const cut = model.previewText("0123456789", 5);
    a.deepEqual(cut, { text: "01234", truncated: true });
    const pair = model.previewText("ab\uD83D\uDE00", 3);
    a.equal(pair.truncated, true);
    a.equal(pair.text, "ab");
});

test("parses weekly audits and weekly automation schedule", () => {
    const payload = {
        agents: [], reviews: [], history: [],
        automation: { enabled: true, lastRunAt: 1000, error: "", mode: "model", weekly: { day: 0, hour: 4, lastAt: 2000, nextAt: 3000, error: "" } },
        audits: [
            { id: "aud-1", agentId: "bot-carlos", periodStart: 1000, periodEnd: 2000, status: "flagged", summary: "Revisión semanal", conversations: 3, turns: 9, error: "", createdAt: 2000, updatedAt: 2100, findings: [{ id: "f-1", agentId: "bot-carlos", sessionId: "ses-1", seq: 7, severity: "high", rule: "Regla PR", evidence: "Sin enlace", summary: "Faltó el enlace", createdAt: 2000 }] },
            { id: "aud-2", agentId: "bot-pedro", periodStart: 0, periodEnd: 1000, status: "clear", summary: "", conversations: 0, turns: 0, error: "", createdAt: 500, updatedAt: 600, findings: [] },
        ],
    };
    const result = model.parseOverview(payload);
    a.equal(result.ok, true, JSON.stringify(result.error));
    a.deepEqual(result.value.audits.map((x) => x.id), ["aud-1", "aud-2"]);
    a.equal(result.value.audits[0].findings[0].sessionId, "ses-1");
    a.equal(result.value.audits[0].findings[0].severity, "high");
    a.equal(result.value.automation.weekly.nextAt, 3000);
    a.equal(model.auditStatusLabel("flagged"), "Con incumplimientos");
    a.equal(model.parseOverview({ ...payload, audits: [{ ...payload.audits[0], status: "weird" }] }).ok, false);
    a.equal(model.parseOverview({ ...payload, automation: { ...payload.automation, weekly: { day: 9, hour: 4, lastAt: 0, nextAt: 0, error: "" } } }).ok, false);
});

test("parses an optional weekly report and rejects malformed ones", () => {
    const base = { agents: [], reviews: [], history: [] };
    const report = { periodStart: 1000, periodEnd: 2000, generatedAt: 2000, markdown: "# Informe semanal\n## Qué analicé\n- Carlos" };
    const parsed = model.parseOverview({ ...base, report });
    a.equal(parsed.ok, true);
    a.equal(parsed.value.report.markdown, report.markdown);
    a.equal(model.parseOverview({ ...base, report: null }).value.report, null);
    a.equal(model.parseOverview({ ...base, report: { ...report, markdown: 42 } }).ok, false);
});

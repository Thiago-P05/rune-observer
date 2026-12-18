// Transport tests for GET /v1/overview and the review actions. The real fixture is loopback;
// the plugin itself uses the host's Http.FetchAsync.
"use strict";
const test = require("node:test");
const a = require("node:assert/strict");
const http = require("node:http");
const client = require("../plugin/overview-client");
const activity = require("../plugin/activity-client");
const overviewModel = require("../plugin/overview-model");

const TOKEN = "fixture-secret-token-value";
const OVERVIEW = {
    agents: [{ id: "agent-a", name: "Pedro", files: [{ path: "MEMORY.md", updatedAt: 1, versions: 2, hash: "abcd", editable: true }], lastReviewAt: 1, lastChangeAt: 1 }],
    reviews: [{ id: "rev-1", agentId: "agent-a", sessionId: "ses-1", trigger: "manual", status: "proposed", summary: "s", path: "MEMORY.md", before: "a", after: "b", createdAt: 1 }],
    history: [{ id: "hist-1", agentId: "agent-a", path: "MEMORY.md", author: "Pedro", before: "a", after: "b", createdAt: 1 }],
    groups: [{ agentId: "agent-a", key: "g-1", category: "conducta", summary: "Resumen", count: 2, rootCause: "Causa", confidence: 0.9, component: "AGENTS.md", recommendation: "Regla" }],
    automation: { enabled: true, lastRunAt: 1, error: "", mode: "local", autoMemory: true },
};

function service(answer) {
    const calls = [];
    return {
        calls,
        FetchAsync: async (spec) => {
            calls.push(spec);
            return answer(spec);
        },
    };
}

test("GET /v1/overview uses the same Bearer token and validates the body", async () => {
    const httpService = service(() => ({ ok: true, status: 200, json: OVERVIEW }));
    const result = await client.fetchOverview(httpService, { token: TOKEN });
    a.equal(result.ok, true);
    a.equal(httpService.calls.length, 1);
    const spec = httpService.calls[0];
    a.equal(spec.url, activity.DEFAULT_BASE_URL + "/v1/overview");
    a.equal(spec.method, "GET");
    a.equal(spec.headers.Authorization, "Bearer " + TOKEN);
    a.equal(spec.url.includes(TOKEN), false);
    a.equal(Object.prototype.hasOwnProperty.call(spec, "json"), false);
    a.equal(spec.timeout, activity.TIMEOUT_SECONDS);
    a.equal(result.value.counts.agents, 1);
    a.equal(result.value.reviews[0].editable, true);
    a.equal(result.value.automation.mode, "local");
    a.equal(result.value.automation.autoMemory, true);
    a.equal(result.value.groups[0].key, "g-1");
});

test("the review actions POST JSON to the documented paths with the id or sessionId", async () => {
    const httpService = service(() => ({ ok: true, status: 200, json: { ok: true } }));
    a.equal((await client.triggerReview(httpService, { token: TOKEN, sessionId: "ses-1" })).ok, true);
    a.equal((await client.approveReview(httpService, { token: TOKEN, id: "rev-1" })).ok, true);
    a.equal((await client.approveReview(httpService, { token: TOKEN, id: "rev-1", after: "" })).ok, true);
    a.equal((await client.rejectReview(httpService, { token: TOKEN, id: "rev-1" })).ok, true);
    a.equal((await client.revertHistory(httpService, { token: TOKEN, id: "hist-1" })).ok, true);
    const specs = httpService.calls;
    a.equal(specs.length, 5);
    a.equal(specs[0].url, activity.DEFAULT_BASE_URL + "/v1/review");
    a.deepEqual(specs[0].json, { sessionId: "ses-1" });
    a.equal(specs[1].url, activity.DEFAULT_BASE_URL + "/v1/approve");
    a.deepEqual(specs[1].json, { id: "rev-1" });
    a.deepEqual(specs[2].json, { id: "rev-1", after: "" });
    a.equal(specs[3].url, activity.DEFAULT_BASE_URL + "/v1/reject");
    a.deepEqual(specs[3].json, { id: "rev-1" });
    a.equal(specs[4].url, activity.DEFAULT_BASE_URL + "/v1/revert");
    a.deepEqual(specs[4].json, { id: "hist-1" });
    for (const spec of specs) {
        a.equal(spec.method, "POST");
        a.equal(spec.headers.Authorization, "Bearer " + TOKEN);
        a.equal(spec.headers["Content-Type"], "application/json");
        a.equal(spec.timeout, client.ACTION_TIMEOUT);
        a.equal(spec.url.includes(TOKEN), false);
    }
});

test("missing token and invalid identifiers are rejected before transport", async () => {
    const httpService = service(() => ({ ok: true, status: 200, json: { ok: true } }));
    for (const token of [undefined, null, "", "   ", "a b"]) {
        const result = await client.fetchOverview(httpService, { token });
        a.equal(result.ok, false);
        a.equal(result.error.code, token === "a b" ? "config" : "missing_token");
    }
    for (const sessionId of [undefined, "", 7, "x".repeat(201), "a\nb"]) {
        const result = await client.triggerReview(httpService, { token: TOKEN, sessionId });
        a.equal(result.ok, false);
        a.equal(result.error.code, "config");
    }
    for (const id of [undefined, "", 7, "x".repeat(201)]) {
        a.equal((await client.approveReview(httpService, { token: TOKEN, id })).ok, false);
        a.equal((await client.rejectReview(httpService, { token: TOKEN, id })).ok, false);
        a.equal((await client.revertHistory(httpService, { token: TOKEN, id })).ok, false);
    }
    a.equal(httpService.calls.length, 0);
});

test("proposeGroup POSTs {agentId,key,path,addition} to /v1/propose with the same Bearer token", async () => {
    const httpService = service(() => ({ ok: true, status: 200, json: { ok: true, id: "rev-2" } }));
    for (const path of ["MEMORY.md", "AGENTS.md", "topics/ventas.md", ".agents/skills/revision/SKILL.md"]) {
        const addition = "  Regla nueva\ncon sangría y fin  ";
        const result = await client.proposeGroup(httpService, { token: TOKEN, agentId: "agent-a", key: "g-1", path, addition });
        a.equal(result.ok, true);
        const spec = httpService.calls.at(-1);
        a.equal(spec.url, activity.DEFAULT_BASE_URL + "/v1/propose");
        a.equal(spec.method, "POST");
        a.deepEqual(spec.json, { agentId: "agent-a", key: "g-1", path, addition });
        a.equal(spec.headers.Authorization, "Bearer " + TOKEN);
        a.equal(spec.headers["Content-Type"], "application/json");
        a.equal(spec.timeout, client.ACTION_TIMEOUT);
        a.equal(spec.url.includes(TOKEN), false);
    }
    const longest = "x".repeat(overviewModel.MAX_ADDITION);
    a.equal((await client.proposeGroup(httpService, { token: TOKEN, agentId: "agent-a", key: "g-1", path: "MEMORY.md", addition: longest })).ok, true);
    a.equal(httpService.calls.at(-1).json.addition.length, 1500);
    a.equal(httpService.calls.length, 5);
});

test("proposeGroup rejects invalid ids, non-allowlisted paths and empty or oversized additions before transport", async () => {
    const httpService = service(() => ({ ok: true, status: 200, json: { ok: true } }));
    const base = { token: TOKEN, agentId: "agent-a", key: "g-1", path: "MEMORY.md", addition: "regla" };
    const bad = [
        { agentId: "" }, { agentId: 7 }, { agentId: "x".repeat(201) }, { agentId: "a\nb" },
        { key: "" }, { key: undefined }, { key: "k".repeat(257) }, { key: "k\u0000" },
        { path: "" }, { path: undefined }, { path: 7 }, { path: "archive.md" }, { path: "bot/MEMORY.md" },
        { path: "bot/AGENTS.md" }, { path: "../AGENTS.md" }, { path: "topics/a/b.md" }, { path: "topics/../MEMORY.md" },
        { path: ".agents/skills/x/other.md" }, { path: "secret.txt" },
        { addition: undefined }, { addition: 7 }, { addition: "" }, { addition: "   \n\t " },
        { addition: "regla\u0000oculta" }, { addition: "x".repeat(overviewModel.MAX_ADDITION + 1) },
        { addition: "x".repeat(overviewModel.MAX_TEXT + 1) },
    ];
    for (const patch of bad) {
        const result = await client.proposeGroup(httpService, { ...base, ...patch });
        a.equal(result.ok, false, JSON.stringify(patch));
        a.equal(result.error.code, "config", JSON.stringify(patch));
    }
    const missingToken = await client.proposeGroup(httpService, { ...base, token: "" });
    a.equal(missingToken.ok, false);
    a.equal(missingToken.error.code, "missing_token");
    a.equal(httpService.calls.length, 0);
});

test("approve accepts only bounded string content and rejects larger edits", async () => {
    const httpService = service(() => ({ ok: true, status: 200, json: { ok: true } }));
    a.equal((await client.approveReview(httpService, { token: TOKEN, id: "rev-1", after: 7 })).error.code, "config");
    const tooLong = await client.approveReview(httpService, { token: TOKEN, id: "rev-1", after: "x".repeat(overviewModel.MAX_TEXT + 1) });
    a.equal(tooLong.ok, false);
    a.equal(tooLong.error.code, "config");
    a.equal(httpService.calls.length, 0);
});

test("old VPS 404/405/501 become unsupported for overview and actions", async () => {
    for (const status of [404, 405, 501]) {
        const httpService = service(() => ({ ok: false, status, json: { error: "not_found" } }));
        const overview = await client.fetchOverview(httpService, { token: TOKEN });
        a.equal(overview.ok, false);
        a.equal(overview.error.code, "unsupported");
        const review = await client.triggerReview(httpService, { token: TOKEN, sessionId: "ses-1" });
        a.equal(review.ok, false);
        a.equal(review.error.code, "unsupported");
        a.equal(review.error.message.includes(TOKEN), false);
    }
});

test("401/403, backend error codes and 5xx are safe", async () => {
    let httpService = service(() => ({ ok: false, status: 401, json: { error: "private " + TOKEN } }));
    let result = await client.fetchOverview(httpService, { token: TOKEN });
    a.equal(result.error.code, "unauthorized");
    a.equal(result.error.message.includes(TOKEN), false);
    a.equal(result.error.message.includes("private"), false);

    httpService = service(() => ({ ok: false, status: 403, json: { error: "private " + TOKEN } }));
    result = await client.fetchOverview(httpService, { token: TOKEN });
    a.equal(result.error.code, "unauthorized");
    a.equal(result.error.message.includes(TOKEN), false);
    a.equal(result.error.message.includes("private"), false);

    for (const code of ["management_required", "read_only_path", "cross_site", "not_allowed"]) {
        httpService = service(() => ({ ok: false, status: 403, json: { error: code } }));
        result = await client.proposeGroup(httpService, { token: TOKEN, agentId: "agent-a", key: "g-1", path: "AGENTS.md", addition: "regla" });
        a.equal(result.ok, false, code);
        a.equal(result.error.code, "action", code);
        a.match(result.error.message, new RegExp(code));
        a.equal(result.error.message.includes(TOKEN), false);
    }

    httpService = service(() => ({ ok: false, status: 409, json: { error: "hash_mismatch" } }));
    result = await client.revertHistory(httpService, { token: TOKEN, id: "hist-1" });
    a.equal(result.ok, false);
    a.equal(result.error.code, "action");
    a.match(result.error.message, /hash_mismatch/);
    a.equal(result.error.message.includes(TOKEN), false);

    httpService = service(() => ({ ok: false, status: 500, json: { error: "<bad>" } }));
    result = await client.fetchOverview(httpService, { token: TOKEN });
    a.equal(result.error.code, "action");
    a.match(result.error.message, /bad/);
});

test("successful POST requires {ok:true}; malformed overview is a format error", async () => {
    let httpService = service(() => ({ ok: true, status: 200, json: { ok: false } }));
    let result = await client.approveReview(httpService, { token: TOKEN, id: "rev-1" });
    a.equal(result.ok, false);
    a.equal(result.error.code, "format");

    httpService = service(() => ({ ok: true, status: 200, json: { agents: {} } }));
    result = await client.fetchOverview(httpService, { token: TOKEN });
    a.equal(result.ok, false);
    a.equal(result.error.code, "format");
});

test("thrown transport errors and missing answers never leak the token", async () => {
    let httpService = service(() => { throw new Error("boom " + TOKEN); });
    let result = await client.fetchOverview(httpService, { token: TOKEN });
    a.equal(result.ok, false);
    a.equal(result.error.code, "network");
    a.equal(result.error.message.includes(TOKEN), false);
    a.equal(result.error.message.includes("boom"), false);

    httpService = service(() => null);
    result = await client.triggerReview(httpService, { token: TOKEN, sessionId: "ses-1" });
    a.equal(result.ok, false);
    a.equal(result.error.code, "network");
});

test("a host without Http.FetchAsync reports transport, not a crash", async () => {
    for (const httpService of [undefined, null, {}, { FetchAsync: 1 }]) {
        const result = await client.fetchOverview(httpService, { token: TOKEN });
        a.equal(result.ok, false);
        a.equal(result.error.code, "transport");
        a.equal(result.error.message.includes(TOKEN), false);
    }
});

test("all endpoints work against a real loopback fixture with the documented JSON", async () => {
    const seen = [];
    const server = http.createServer((request, response) => {
        let body = "";
        request.on("data", (chunk) => { body += chunk; });
        request.on("end", () => {
            seen.push({
                method: request.method,
                url: request.url,
                authorization: request.headers.authorization,
                contentType: request.headers["content-type"],
                body,
            });
            response.writeHead(200, { "content-type": "application/json" });
            if (request.url === "/v1/overview") response.end(JSON.stringify(OVERVIEW));
            else response.end(JSON.stringify({ ok: true }));
        });
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = server.address().port;
    try {
        const httpService = {
            FetchAsync: async (spec) => {
                const body = spec.json === undefined ? undefined : JSON.stringify(spec.json);
                const response = await fetch(spec.url, { method: spec.method, headers: spec.headers, body });
                return { ok: response.ok, status: response.status, json: await response.json() };
            },
        };
        const baseUrl = "http://127.0.0.1:" + port;
        a.equal((await client.fetchOverview(httpService, { token: TOKEN, baseUrl })).ok, true);
        a.equal((await client.triggerReview(httpService, { token: TOKEN, sessionId: "ses-1", baseUrl })).ok, true);
        a.equal((await client.proposeGroup(httpService, { token: TOKEN, agentId: "agent-a", key: "g-1", path: "AGENTS.md", addition: "regla", baseUrl })).ok, true);
        a.equal((await client.approveReview(httpService, { token: TOKEN, id: "rev-1", after: "new", baseUrl })).ok, true);
        a.equal((await client.rejectReview(httpService, { token: TOKEN, id: "rev-1", baseUrl })).ok, true);
        a.equal((await client.revertHistory(httpService, { token: TOKEN, id: "hist-1", baseUrl })).ok, true);
        a.equal(seen.length, 6);
        a.deepEqual(seen.map((entry) => [entry.method, entry.url]), [
            ["GET", "/v1/overview"],
            ["POST", "/v1/review"],
            ["POST", "/v1/propose"],
            ["POST", "/v1/approve"],
            ["POST", "/v1/reject"],
            ["POST", "/v1/revert"],
        ]);
        a.deepEqual(seen.map((entry) => entry.body), [
            "",
            JSON.stringify({ sessionId: "ses-1" }),
            JSON.stringify({ agentId: "agent-a", key: "g-1", path: "AGENTS.md", addition: "regla" }),
            JSON.stringify({ id: "rev-1", after: "new" }),
            JSON.stringify({ id: "rev-1" }),
            JSON.stringify({ id: "hist-1" }),
        ]);
        for (const entry of seen) {
            a.equal(entry.authorization, "Bearer " + TOKEN);
            if (entry.method === "POST") a.match(entry.contentType, /^application\/json/);
        }
    } finally {
        await new Promise((resolve) => server.close(resolve));
    }
});

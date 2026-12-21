// Transport-adapter tests: URL policy, Bearer header, safe errors and one real loopback
// fixture. The fixture uses Node's http server and fetch only inside the test; the plugin
// itself uses the host's Http.FetchAsync.
"use strict";
const test = require("node:test");
const a = require("node:assert/strict");
const http = require("node:http");
const client = require("../plugin/activity-client");

const TOKEN = "fixture-secret-token-value";
const VALID = {
    sessions: [{ id: "ses-1", messages: 10, tools: 2, errors: 1, updatedAt: 1000 }],
    pending: 1,
};

test("the default endpoint is loopback; DEFAULT_BASE_URL can be configured for a private backend", () => {
    const result = client.normalizeBaseUrl(undefined);
    a.equal(result.ok, true);
    a.equal(result.value.url, "http://127.0.0.1:8790/v1/activity");
    a.equal(client.DEFAULT_BASE_URL, "http://127.0.0.1:8790");
    a.equal(client.ACTIVITY_PATH, "/v1/activity");
});

test("loopback origins on another port are accepted; remote, https and pathful URLs are not", () => {
    for (const value of ["http://127.0.0.1:9000", "http://localhost:8790/", "http://[::1]:8790"]) {
        a.equal(client.normalizeBaseUrl(value).ok, true, value);
    }
    for (const value of ["http://203.0.113.5:8790", "http://198.51.100.7:8789", "https://127.0.0.1:8790", "http://192.168.0.2:8790", "http://127.0.0.1.evil.example:8790",
        "ftp://127.0.0.1:8790", "not a url", "http://user:pass@127.0.0.1:8790",
        "http://127.0.0.1:8790/v1/activity", "http://127.0.0.1:8790?x=1", "http://127.0.0.1:8790#x"]) {
        const result = client.normalizeBaseUrl(value);
        a.equal(result.ok, false, value);
        a.equal(result.error.code, "config");
    }
});

test("parsing does not depend on the web URL global", () => {
    const saved = globalThis.URL;
    try {
        globalThis.URL = undefined;
        const result = client.normalizeBaseUrl("http://127.0.0.1:8790");
        a.equal(result.ok, true);
        a.equal(result.value.url, "http://127.0.0.1:8790/v1/activity");
    } finally {
        globalThis.URL = saved;
    }
});

test("the request is a GET whose token travels only in the Authorization header", () => {
    const result = client.requestSpec("  " + TOKEN + "  ", undefined);
    a.equal(result.ok, true);
    a.equal(result.value.method, "GET");
    a.equal(result.value.url, "http://127.0.0.1:8790/v1/activity");
    a.equal(result.value.headers.Authorization, "Bearer " + TOKEN);
    a.equal(result.value.headers.Accept, "application/json");
    a.equal(result.value.url.includes(TOKEN), false);
    a.equal(Object.prototype.hasOwnProperty.call(result.value, "json"), false);
    a.equal(result.value.timeout, client.TIMEOUT_SECONDS);
});

test("a token with whitespace or control characters is rejected before transport", async () => {
    for (const token of ["a b", "a\nb", "a\r\nX: y", "a\tb", "\u0000"]) {
        const spec = client.requestSpec(token);
        a.equal(spec.ok, false, JSON.stringify(token));
        a.equal(spec.error.code, "config");
        a.equal(spec.error.message.includes(token), false);
    }
    const calls = [];
    const service = { FetchAsync: async (spec) => { calls.push(spec); return { ok: true, status: 200, json: VALID }; } };
    const result = await client.fetchActivity(service, { token: "a\nb" });
    a.equal(result.ok, false);
    a.equal(result.error.code, "config");
    a.equal(calls.length, 0);
});

test("a missing token is rejected before any transport work", async () => {
    const calls = [];
    const service = { FetchAsync: async (spec) => { calls.push(spec); return { ok: true, status: 200, json: VALID }; } };
    for (const token of [undefined, null, "", "   "]) {
        const result = await client.fetchActivity(service, { token });
        a.equal(result.ok, false);
        a.equal(result.error.code, "missing_token");
        a.equal(result.error.message.includes(TOKEN), false);
    }
    a.equal(calls.length, 0);
});

test("a host without Http.FetchAsync reports transport, not a crash", async () => {
    for (const service of [undefined, null, {}, { FetchAsync: 1 }]) {
        const result = await client.fetchActivity(service, { token: TOKEN });
        a.equal(result.ok, false);
        a.equal(result.error.code, "transport");
        a.equal(result.error.message.includes(TOKEN), false);
    }
});

test("a successful answer is validated and returned as aggregate data", async () => {
    const calls = [];
    const service = {
        FetchAsync: async (spec) => {
            calls.push(spec);
            return { ok: true, status: 200, json: VALID };
        },
    };
    const result = await client.fetchActivity(service, { token: TOKEN });
    a.equal(result.ok, true);
    a.equal(calls.length, 1);
    a.equal(calls[0].headers.Authorization, "Bearer " + TOKEN);
    a.equal(result.value.totals.sessions, 1);
    a.equal(result.value.totals.messages, 10);
    a.equal(result.value.totals.tools, 2);
    a.equal(result.value.totals.errors, 1);
    a.equal(result.value.pending, 1);
    a.equal(result.value.sessions[0].id, "ses-1");
});

test("a JSON string in json or text is accepted; malformed JSON is a safe format error", async () => {
    let payload = JSON.stringify(VALID);
    let service = { FetchAsync: async () => ({ ok: true, status: 200, json: payload }) };
    a.equal((await client.fetchActivity(service, { token: TOKEN })).ok, true);

    service = { FetchAsync: async () => ({ ok: true, status: 200, text: payload }) };
    a.equal((await client.fetchActivity(service, { token: TOKEN })).ok, true);

    service = { FetchAsync: async () => ({ ok: true, status: 200, json: "{broken", text: "not json" }) };
    const result = await client.fetchActivity(service, { token: TOKEN });
    a.equal(result.ok, false);
    a.equal(result.error.code, "format");
    a.equal(result.error.message.includes(TOKEN), false);
});

test("401/403 are authorization errors and other statuses are HTTP errors; bodies never leak", async () => {
    const service = (status) => ({
        FetchAsync: async () => ({ ok: false, status, json: { error: "secret body " + TOKEN, content: "private" } }),
    });
    for (const status of [401, 403]) {
        const result = await client.fetchActivity(service(status), { token: TOKEN });
        a.equal(result.ok, false);
        a.equal(result.error.code, "unauthorized");
        a.match(result.error.message, new RegExp("HTTP " + status));
        a.equal(result.error.message.includes(TOKEN), false);
        a.equal(result.error.message.includes("secret body"), false);
    }
    const result = await client.fetchActivity(service(500), { token: TOKEN });
    a.equal(result.ok, false);
    a.equal(result.error.code, "http");
    a.match(result.error.message, /HTTP 500/);
    a.equal(result.error.message.includes(TOKEN), false);
});

test("a thrown transport error and a missing answer become safe network errors", async () => {
    let service = { FetchAsync: async () => { throw new Error("boom " + TOKEN); } };
    let result = await client.fetchActivity(service, { token: TOKEN });
    a.equal(result.ok, false);
    a.equal(result.error.code, "network");
    a.equal(result.error.message.includes(TOKEN), false);
    a.equal(result.error.message.includes("boom"), false);

    service = { FetchAsync: async () => null };
    result = await client.fetchActivity(service, { token: TOKEN });
    a.equal(result.ok, false);
    a.equal(result.error.code, "network");
    a.equal(result.error.message.includes(TOKEN), false);
});

test("the adapter makes the documented request against a real loopback server", async () => {
    const seen = [];
    const server = http.createServer((request, response) => {
        seen.push({ method: request.method, url: request.url, authorization: request.headers.authorization });
        response.writeHead(200, { "content-type": "application/json" });
        response.end(JSON.stringify(VALID));
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = server.address().port;
    try {
        const service = {
            FetchAsync: async (spec) => {
                const response = await fetch(spec.url, { method: spec.method, headers: spec.headers });
                return { ok: response.ok, status: response.status, json: await response.json() };
            },
        };
        const result = await client.fetchActivity(service, {
            token: TOKEN,
            baseUrl: "http://127.0.0.1:" + port,
        });
        a.equal(result.ok, true);
        a.deepEqual(seen, [{ method: "GET", url: "/v1/activity", authorization: "Bearer " + TOKEN }]);
        a.equal(result.value.totals.sessions, 1);
        a.equal(result.value.pending, 1);
    } finally {
        await new Promise((resolve) => server.close(resolve));
    }
});

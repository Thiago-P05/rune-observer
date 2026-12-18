// Panel wrapper tests: native settings pages, Store token, manual refresh of activity +
// overview, review actions, old-VPS compatibility and safe errors. The view is stubbed on
// purpose; rendering is covered by observer-view.test.js.
"use strict";
const test = require("node:test");
const a = require("node:assert/strict");
const Module = require("node:module");

const viewState = { view: null, actions: null };
const uiStub = {
    hex: (value) => value,
    row: (props, children) => ({ ...props, children }),
    col: (props, children) => ({ ...props, children }),
    icon: (name) => ({ name }),
    text: (text, props) => ({ text, ...props }),
};
const load = Module._load;
Module._load = function (request) {
    if (request === "@opencode/ui") return uiStub;
    if (request === "./observer-view") {
        return {
            createObserverView: (ctx, actions) => {
                viewState.actions = actions;
                return viewState.view;
            },
        };
    }
    return load.apply(this, arguments);
};
const create = require("../plugin/observer-panel");
const overviewModel = require("../plugin/overview-model");
Module._load = load;

const SESSION = { id: "ses-1", messages: 10, tools: 2, errors: 1, updatedAt: 1000 };
const VALID_ACTIVITY = { sessions: [SESSION], pending: 1 };
const VALID_OVERVIEW = {
    agents: [{
        id: "agent-a", name: "Pedro", lastReviewAt: 1000, lastChangeAt: 1000,
        files: [
            { path: "MEMORY.md", updatedAt: 1000, versions: 2, hash: "abcd", editable: true },
            { path: "AGENTS.md", updatedAt: 1000, versions: 1, hash: "efgh", editable: true },
            { path: "topics/ventas.md", updatedAt: 1000, versions: 1, hash: "ijkl", editable: true },
            { path: ".agents/skills/revision/SKILL.md", updatedAt: 1000, versions: 1, hash: "mnop", editable: true },
            { path: "archive.md", updatedAt: 1000, versions: 1, hash: "qrst", editable: true },
        ],
    }],
    reviews: [
        {
            id: "rev-edit", agentId: "agent-a", sessionId: "ses-1", trigger: "manual", status: "proposed",
            summary: "Editar", path: "MEMORY.md", before: "a", after: "b", createdAt: 1000,
        },
        {
            id: "rev-read", agentId: "agent-a", sessionId: "ses-1", trigger: "manual", status: "proposed",
            summary: "Leer", path: "archive.md", before: "c", after: "d", createdAt: 900,
        },
        {
            id: "rev-agents", agentId: "agent-a", sessionId: "ses-1", trigger: "manual", status: "proposed",
            summary: "Instrucciones", path: "AGENTS.md", before: "a", after: "b", createdAt: 850,
        },
        {
            id: "rev-topic", agentId: "agent-a", sessionId: "ses-1", trigger: "manual", status: "proposed",
            summary: "Tema", path: "topics/ventas.md", before: "c", after: "d", createdAt: 840,
        },
        {
            id: "rev-skill", agentId: "agent-a", sessionId: "ses-1", trigger: "manual", status: "proposed",
            summary: "Skill", path: ".agents/skills/revision/SKILL.md", before: "e", after: "f", createdAt: 830,
        },
    ],
    history: [
        { id: "hist-1", agentId: "agent-a", path: "MEMORY.md", author: "Pedro", before: "a", after: "b", createdAt: 800 },
        { id: "hist-agents", agentId: "agent-a", path: "AGENTS.md", author: "Pedro", before: "a", after: "b", createdAt: 790 },
        { id: "hist-topic", agentId: "agent-a", path: "topics/ventas.md", author: "Pedro", before: "a", after: "b", createdAt: 780 },
        { id: "hist-skill", agentId: "agent-a", path: ".agents/skills/revision/SKILL.md", author: "Pedro", before: "a", after: "b", createdAt: 770 },
        { id: "hist-archive", agentId: "agent-a", path: "archive.md", author: "Pedro", before: "a", after: "b", createdAt: 760 },
        { id: "hist-empty", agentId: "agent-a", path: "MEMORY.md", author: "Pedro", before: "", after: "b", createdAt: 750 },
        { id: "hist-unknown", agentId: "agent-a", path: "AGENTS.md", author: "unknown", before: "a", after: "b", createdAt: 740 },
    ],
    groups: [{
        agentId: "agent-a", key: "g-1", category: "conducta", summary: "Resumen del grupo", count: 3,
        rootCause: "Causa raíz", confidence: 0.8, component: "AGENTS.md", recommendation: "Agregar una regla.",
    }],
    automation: { enabled: true, lastRunAt: 500, error: "", mode: "local", canManage: true, autoMemory: true },
};
const COMBINED = {
    ...VALID_ACTIVITY,
    agents: [], reviews: [], history: [], automation: { enabled: false, lastRunAt: 0, error: "", mode: "" },
};

function makeHost(options) {
    const config = {
        token: options && typeof options.token === "string" ? options.token : "",
        httpHandler: options && typeof options.httpHandler === "function" ? options.httpHandler : null,
        noHttp: !!(options && options.noHttp),
        noStore: !!(options && options.noStore),
        storeSetThrows: !!(options && options.storeSetThrows),
        storeNoWrite: !!(options && options.storeNoWrite),
        activityPayload: options && options.activityPayload ? options.activityPayload : VALID_ACTIVITY,
        overviewPayload: options && options.overviewPayload ? options.overviewPayload : VALID_OVERVIEW,
        activityStatus: options && options.activityStatus ? options.activityStatus : 0,
        overviewStatus: options && options.overviewStatus ? options.overviewStatus : 0,
        actionStatus: options && options.actionStatus ? options.actionStatus : 0,
        actionPayload: options && options.actionPayload ? options.actionPayload : { ok: true },
    };
    let storeValue = options?.saved || { token: config.token };
    const calls = {
        http: [], opened: [], models: [], fires: 0, resets: 0, slot: null, settingsPage: null,
        panel: null, command: null, storeName: null, disposers: [],
    };
    const store = {
        Get: () => storeValue,
        Set: (value) => {
            if (config.storeSetThrows) throw new Error("store write failed");
            if (config.storeNoWrite) return;
            storeValue = value && typeof value === "object" ? { ...value } : { token: "" };
        },
    };
    const services = {
        Layout: { OpenPanel(id) { calls.opened.push(id); } },
        Store: config.noStore ? undefined : {
            Value(name, fallback) {
                calls.storeName = name;
                return store;
            },
        },
        Http: config.noHttp ? undefined : {
            FetchAsync: async (spec) => {
                calls.http.push(spec);
                if (config.httpHandler) return config.httpHandler(spec);
                if (spec.url.endsWith("/v1/activity")) {
                    if (config.activityStatus) return { ok: false, status: config.activityStatus, json: { error: "activity" } };
                    return { ok: true, status: 200, json: config.activityPayload };
                }
                if (spec.url.endsWith("/v1/overview")) {
                    if (config.overviewStatus) return { ok: false, status: config.overviewStatus, json: { error: "overview" } };
                    return { ok: true, status: 200, json: config.overviewPayload };
                }
                if (config.actionStatus) return { ok: false, status: config.actionStatus, json: config.actionPayload };
                return { ok: true, status: 200, json: config.actionPayload };
            },
        },
    };
    const ctx = {
        GetService(name) { return services[name] || null; },
        CreateSignal() { return { Fire() { calls.fires += 1; } }; },
        Disposing: { Connect(fn) { calls.disposers.push(fn); return {}; } },
        AddCommand(spec) { calls.command = spec; },
        AddPanel(spec) { calls.panel = spec; },
        AddSettingsPage(spec) { a.equal(spec.id,"observer"); calls.settingsPage = spec; },
    };
    const view = {
        reset() { calls.resets += 1; },
        render(target, props, model) {
            calls.models.push(model);
            return { p: { key: "obs-root" }, children: [] };
        },
        settings(target, model) {
            calls.models.push(model);
            return { p: { key: "obs-settings" }, children: [] };
        },
    };
    viewState.view = view;
    viewState.actions = null;
    return {
        ctx, calls, config, view,
        getStoreValue: () => storeValue,
        setHttpHandler: (fn) => { config.httpHandler = fn; },
        dispose: () => { for (const fn of calls.disposers) fn(); },
    };
}

function mount(options) {
    const host = makeHost(options);
    const api = create(host.ctx);
    return { ...host, api, actions: viewState.actions };
}

function render(host) {
    host.calls.command.run();
    return host.calls.panel.render({}, { width: 720, height: 600, sessionId: "ses_1", directory: "/a" });
}

function specFor(host, path) {
    return host.calls.http.find((spec) => spec.url.endsWith(path)) || null;
}
function specsFor(host, path) {
    return host.calls.http.filter((spec) => spec.url.endsWith(path));
}

test("launcher y comando abren el panel derecho; solo el token usa Ajustes", () => {
    const h = mount();
    a.equal(h.calls.panel.id, "observer");
    a.equal(h.calls.panel.launcher, true);
    a.equal(h.calls.panel.title, "Observador");
    a.equal(h.calls.settingsPage.id, "observer");
    a.equal(h.calls.command.slash.name, "observador");
    render(h);
    a.deepEqual(h.calls.opened, ["observer"]);
    const model = h.calls.models.at(-1);
    a.equal(model.tokenConfigured, false);
    a.equal(model.transportAvailable, true);
    a.equal(model.storeDurable, true);
    a.equal(model.overview, null);
    a.equal(model.overviewUnsupported, false);
    a.equal(model.busy, null);
    a.equal(Object.prototype.hasOwnProperty.call(model, "token"), false);
    for (const name of ["onRefresh", "onSaveToken", "onClearToken", "onTriggerReview", "onProposeGroup", "onApproveReview", "onRejectReview", "onRevertHistory"]) {
        a.equal(typeof h.actions[name], "function", name);
    }
});

test("rendering never starts a request: refresh is manual", () => {
    const h = mount({ token: "secret-token" });
    render(h);
    render(h);
    a.equal(h.calls.http.length, 0);
});

test("refresh without a token reports the missing token and does not call the transport", async () => {
    const h = mount();
    render(h);
    const ok = await h.api.refresh();
    a.equal(ok, false);
    a.equal(h.api.state().error.code, "missing_token");
    a.equal(h.api.state().loading, false);
    a.equal(h.calls.http.length, 0);
    a.ok(h.calls.fires > 0);
});

test("saving a token trims it, stores it and keeps it out of the view state", () => {
    const h = mount();
    render(h);
    a.equal(h.api.saveToken("  secret-token  "), true);
    a.equal(h.api.tokenConfigured(), true);
    a.equal(h.getStoreValue().token, "secret-token");
    a.equal(h.api.state().error, null);
    a.equal(JSON.stringify(h.api.state()).includes("secret-token"), false);
    render(h);
    a.equal(JSON.stringify(h.calls.models.at(-1)).includes("secret-token"), false);
    a.equal(h.api.saveToken("   "), false);
    a.equal(h.api.state().error.code, "missing_token");
});

test("a successful refresh loads activity and overview with the same Bearer token", async () => {
    const h = mount({ token: "secret-token" });
    render(h);
    a.equal(await h.api.refresh(), true);
    a.equal(h.calls.http.length, 2);
    const activity = specFor(h, "/v1/activity");
    const overview = specFor(h, "/v1/overview");
    a.ok(activity);
    a.ok(overview);
    for (const spec of [activity, overview]) {
        a.equal(spec.method, "GET");
        a.equal(spec.headers.Authorization, "Bearer secret-token");
        a.equal(spec.url.includes("secret-token"), false);
        a.equal(Object.prototype.hasOwnProperty.call(spec, "json"), false);
    }
    const state = h.api.state();
    a.equal(state.loading, false);
    a.equal(state.error, null);
    a.equal(state.overviewError, null);
    a.equal(state.overviewUnsupported, false);
    a.equal(state.data.totals.sessions, 1);
    a.equal(state.data.totals.messages, 10);
    a.equal(state.overview.counts.agents, 1);
    a.equal(state.overview.counts.reviews, 5);
    a.equal(state.overview.counts.proposed, 5);
    a.equal(state.overview.groups.length, 1);
    a.equal(state.overview.automation.autoMemory, true);
    a.equal(state.overview.automation.mode, "local");
    a.equal(state.readOnly, false);
    a.ok(state.lastRefreshAt > 0);
    render(h);
    a.equal(h.calls.models.at(-1).data.totals.messages, 10);
    a.equal(h.calls.models.at(-1).overview.counts.history, 7);
    a.equal(JSON.stringify(h.calls.models.at(-1)).includes("secret-token"), false);
});

test("changing or clearing the token drops both activity and overview data", async () => {
    const h = mount({ token: "first-token" });
    render(h);
    a.equal(await h.api.refresh(), true);
    a.ok(h.api.state().data);
    a.ok(h.api.state().overview);
    a.equal(h.api.saveToken("first-token"), true);
    a.ok(h.api.state().data);
    a.ok(h.api.state().overview);
    a.equal(h.api.saveToken("second-token"), true);
    a.equal(h.api.state().data, null);
    a.equal(h.api.state().overview, null);
    a.equal(h.api.state().lastRefreshAt, 0);
    a.equal(await h.api.refresh(), true);
    a.ok(h.api.state().data);
    a.ok(h.api.state().overview);
    a.equal(h.api.clearToken(), true);
    a.equal(h.api.state().data, null);
    a.equal(h.api.state().overview, null);
    a.equal(h.api.state().lastRefreshAt, 0);
});

test("changing the token while a refresh is in flight discards both answers", async () => {
    let resolveHttp;
    const deferred = new Promise((resolve) => { resolveHttp = resolve; });
    const h = mount({
        token: "first-token",
        httpHandler: () => deferred,
    });
    render(h);
    const pending = h.api.refresh();
    a.equal(h.api.state().loading, true);
    a.equal(h.calls.http.length, 2);
    a.equal(h.api.saveToken("second-token"), true);
    a.equal(h.api.state().loading, false);
    resolveHttp({ ok: true, status: 200, json: COMBINED });
    a.equal(await pending, false);
    a.equal(h.api.state().data, null);
    a.equal(h.api.state().overview, null);
    a.equal(h.api.state().loading, false);
});

test("a second refresh while one is in flight is ignored", async () => {
    let resolveHttp;
    const deferred = new Promise((resolve) => { resolveHttp = resolve; });
    const h = mount({
        token: "secret-token",
        httpHandler: () => deferred,
    });
    render(h);
    const first = h.api.refresh();
    a.equal(h.api.state().loading, true);
    a.equal(await h.api.refresh(), false);
    a.equal(h.calls.http.length, 2);
    resolveHttp({ ok: true, status: 200, json: COMBINED });
    a.equal(await first, true);
    a.equal(h.api.state().loading, false);
});

test("an unauthorized refresh invalidates privileged cached data", async () => {
    let handler = (spec) => {
        if (spec.url.endsWith("/v1/activity")) return { ok: true, status: 200, json: VALID_ACTIVITY };
        return { ok: true, status: 200, json: VALID_OVERVIEW };
    };
    const h = mount({ token: "secret-token", httpHandler: (spec) => handler(spec) });
    render(h);
    a.equal(await h.api.refresh(), true);
    const previousData = h.api.state().data;
    const previousOverview = h.api.state().overview;
    handler = () => ({ ok: false, status: 401, json: { error: "private body secret-token" } });
    a.equal(await h.api.refresh(), false);
    const state = h.api.state();
    a.equal(state.error.code, "unauthorized");
    a.equal(state.overviewError.code, "unauthorized");
    a.equal(state.error.message.includes("secret-token"), false);
    a.equal(state.error.message.includes("private body"), false);
    a.equal(state.data, null);
    a.equal(state.overview, null);
    a.equal(h.getStoreValue().dashboard, undefined);
});

test("an invalid activity payload is an activity format error and still updates the overview", async () => {
    const h = mount({
        token: "secret-token",
        activityPayload: { sessions: [{ id: "bad", messages: -1, tools: 0, errors: 0, updatedAt: 1 }], pending: 0 },
    });
    render(h);
    a.equal(await h.api.refresh(), false);
    const state = h.api.state();
    a.equal(state.error.code, "format");
    a.equal(state.data, null);
    a.equal(state.loading, false);
    a.equal(state.overviewError, null);
    a.equal(state.overview.counts.agents, 1);
});

test("an invalid stored token opens no request", async () => {
    const h = mount({ token: "bad token" });
    render(h);
    a.equal(await h.api.refresh(), false);
    a.equal(h.api.state().error.code, "config");
    a.equal(h.calls.http.length, 0);
});

test("a host without Http exposes transport unavailable without a request", async () => {
    const h = mount({ token: "secret-token", noHttp: true });
    render(h);
    a.equal(h.api.transportAvailable(), false);
    a.equal(h.api.state().transportAvailable, false);
    a.equal(await h.api.refresh(), false);
    a.equal(h.api.state().error.code, "transport");
    a.equal(h.calls.http.length, 0);
});

test("disposing the window discards in-flight activity and overview answers", async () => {
    let resolveHttp;
    const deferred = new Promise((resolve) => { resolveHttp = resolve; });
    const h = mount({
        token: "secret-token",
        httpHandler: () => deferred,
    });
    render(h);
    const pending = h.api.refresh();
    h.dispose();
    resolveHttp({ ok: true, status: 200, json: COMBINED });
    a.equal(await pending, false);
    a.equal(h.api.state().data, null);
    a.equal(h.api.state().overview, null);
    a.equal(h.api.state().loading, false);
    a.equal(await h.api.refresh(), false);
});

test("Store write failures are reported without the token and without claiming success", () => {
    let h = mount({ storeSetThrows: true });
    render(h);
    a.equal(h.api.saveToken("a\nb"), false);
    a.equal(h.api.state().error.code, "config");
    a.equal(JSON.stringify(h.api.state()).includes("a\nb"), false);

    h = mount({ storeSetThrows: true });
    render(h);
    a.equal(h.api.saveToken("secret-token"), false);
    a.equal(h.api.state().error.code, "store");
    a.equal(JSON.stringify(h.api.state()).includes("secret-token"), false);

    h = mount({ storeNoWrite: true });
    render(h);
    a.equal(h.api.saveToken("secret-token"), false);
    a.equal(h.api.state().error.code, "store");
    a.equal(h.api.tokenConfigured(), false);
});

test("without a Store the token still works in memory and the model says it is not durable", () => {
    const h = mount({ noStore: true });
    render(h);
    a.equal(h.api.storeDurable(), false);
    a.equal(h.api.saveToken("secret-token"), true);
    a.equal(h.api.tokenConfigured(), true);
    render(h);
    const model = h.calls.models.at(-1);
    a.equal(model.storeDurable, false);
    a.equal(model.tokenConfigured, true);
    a.equal(JSON.stringify(model).includes("secret-token"), false);
});

test("a thrown transport error is converted to safe activity and overview errors", async () => {
    const h = mount({
        token: "secret-token",
        httpHandler: () => { throw new Error("boom secret-token"); },
    });
    render(h);
    a.equal(await h.api.refresh(), false);
    const state = h.api.state();
    a.equal(state.error.code, "network");
    a.equal(state.overviewError.code, "network");
    a.equal(state.error.message.includes("secret-token"), false);
    a.equal(state.error.message.includes("boom"), false);
});

test("clearing the token removes it from the Store and opens the configuration again", () => {
    const h = mount({ token: "secret-token" });
    render(h);
    a.equal(h.api.clearToken(), true);
    a.equal(h.api.tokenConfigured(), false);
    a.equal(h.getStoreValue().token, "");
    a.equal(JSON.stringify(h.api.state()).includes("secret-token"), false);
});

test("registers Observador in Settings independently of page lifecycle", () => {
    const h = mount();
    h.view.settings = (_, state) => state.tokenConfigured;
    const page = h.calls.settingsPage;
    a.equal(page.title, "Observador");
    a.equal(page.render({}), false);
    a.equal(h.api.saveToken("secret-token"), true);
    a.equal(page.render({}), true);
    a.equal(h.api.clearToken(), true);
    a.equal(page.render({}), false);
});

test("the public state never carries the token", () => {
    const h = mount({ token: "secret-token" });
    render(h);
    const snapshot = h.api.state();
    a.equal(Object.prototype.hasOwnProperty.call(snapshot, "token"), false);
    a.equal(JSON.stringify(snapshot).includes("secret-token"), false);
    a.equal(snapshot.tokenConfigured, true);
});

test("an old VPS 404 on /v1/overview keeps activity and marks the compatibility notice", async () => {
    const h = mount({ token: "secret-token", overviewStatus: 404 });
    render(h);
    a.equal(await h.api.refresh(), true);
    const state = h.api.state();
    a.equal(state.error, null);
    a.equal(state.data.totals.sessions, 1);
    a.equal(state.overview, null);
    a.equal(state.overviewError, null);
    a.equal(state.overviewUnsupported, true);
    a.equal(h.calls.http.length, 2);
});

test("a malformed overview is an overview error, not an activity failure", async () => {
    for (const overviewPayload of [{ agents: {} }, { automation: { enabled: "yes", lastRunAt: 0, error: "" } }]) {
        const h = mount({ token: "secret-token", overviewPayload });
        render(h);
        a.equal(await h.api.refresh(), true);
        const state = h.api.state();
        a.equal(state.data.totals.sessions, 1);
        a.equal(state.overview, null);
        a.equal(state.overviewError.code, "format");
        a.equal(state.overviewUnsupported, false);
    }
});

test("a 5xx overview keeps activity and reports the overview error", async () => {
    const h = mount({ token: "secret-token", overviewStatus: 500 });
    render(h);
    a.equal(await h.api.refresh(), true);
    const state = h.api.state();
    a.equal(state.data.totals.sessions, 1);
    a.equal(state.overviewError.code, "action");
    a.match(state.overviewError.message, /overview/);
    a.equal(state.overviewUnsupported, false);
});

test("triggerReview posts {sessionId} to /v1/review without replacing the snapshot", async () => {
    const h = mount({ token: "secret-token" });
    render(h);
    a.equal(await h.api.refresh(), true);
    a.equal(await h.api.triggerReview("ses-1"), true);
    const review = specFor(h, "/v1/review");
    a.ok(review);
    a.equal(review.method, "POST");
    a.deepEqual(review.json, { sessionId: "ses-1" });
    a.equal(review.headers.Authorization, "Bearer secret-token");
    const state = h.api.state();
    a.equal(state.busy, null);
    a.equal(state.actionError, null);
    a.equal(state.notice, "", "no global success banner for Revisar");
    a.deepEqual(state.reviewRequests, { "ses-1": { status: "sent" } });
    a.equal(specsFor(h, "/v1/activity").length, 1);
    a.equal(specsFor(h, "/v1/overview").length, 1);
});

test("Revisar en curso no bloquea Actualizar ni otras acciones y no hace polling", async () => {
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    const h = mount({ token: "secret-token" });
    render(h);
    a.equal(await h.api.refresh(), true);
    const base = h.calls.http.length;
    h.setHttpHandler((spec) => {
        if (spec.url.endsWith("/v1/review")) return gate.then(() => ({ ok: true, status: 200, json: { ok: true } }));
        if (spec.url.endsWith("/v1/activity")) return { ok: true, status: 200, json: VALID_ACTIVITY };
        if (spec.url.endsWith("/v1/overview")) return { ok: true, status: 200, json: VALID_OVERVIEW };
        return { ok: true, status: 200, json: { ok: true } };
    });
    const pending = h.api.triggerReview("ses-1");
    let state = h.api.state();
    a.deepEqual(state.reviewRequests, { "ses-1": { status: "sending" } });
    a.equal(state.busy, null);
    a.equal(state.loading, false);
    a.equal(state.notice, "");
    a.equal(await h.api.triggerReview("ses-1"), false, "same row is not sent twice");
    a.equal(specsFor(h, "/v1/review").length, 1);
    // Actualizar and other actions stay available while the review POST is in flight.
    a.equal(await h.api.refresh(), true);
    a.deepEqual(h.api.state().reviewRequests, { "ses-1": { status: "sending" } }, "refresh keeps the in-flight row");
    a.equal(await h.api.rejectReview("rev-read"), true);
    release();
    a.equal(await pending, true);
    state = h.api.state();
    a.deepEqual(state.reviewRequests, { "ses-1": { status: "sent" } });
    a.equal(state.notice, "Revisión rechazada.");
    // One manual refresh and one synchronization after rejecting, no polling.
    a.equal(h.calls.http.length - base, 6);
    a.equal(specsFor(h, "/v1/activity").length, 3);
    // The next completed Actualizar replaces the local mark with the snapshot.
    a.equal(await h.api.refresh(), true);
    a.deepEqual(h.api.state().reviewRequests, {});
});

test("cambiar el token durante Revisar descarta la respuesta tardía", async () => {
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    const h = mount({ token: "secret-token", httpHandler: (spec) => (spec.url.endsWith("/v1/review")
        ? gate.then(() => ({ ok: true, status: 200, json: { ok: true } }))
        : { ok: true, status: 200, json: spec.url.endsWith("/v1/activity") ? VALID_ACTIVITY : VALID_OVERVIEW }) });
    render(h);
    await h.api.refresh();
    const pending = h.api.triggerReview("ses-1");
    a.equal(h.api.saveToken("other-token"), true);
    release();
    a.equal(await pending, false);
    a.deepEqual(h.api.state().reviewRequests, {});
    a.equal(JSON.stringify(h.api.state()).includes("other-token"), false);
});

test("approveReview sends {id} and {id, after} only for allowlisted editable reviews", async () => {
    const h = mount({ token: "secret-token" });
    render(h);
    a.equal(await h.api.refresh(), true);
    a.equal(await h.api.approveReview("rev-edit"), true);
    a.deepEqual(specFor(h, "/v1/approve").json, { id: "rev-edit" });
    a.equal(await h.api.approveReview("rev-edit", "new content"), true);
    const approvals = specsFor(h, "/v1/approve");
    a.deepEqual(approvals.at(-1).json, { id: "rev-edit", after: "new content" });
    a.equal(await h.api.approveReview("rev-read", "not allowed"), false);
    a.equal(h.api.state().actionError.code, "config");
    a.equal(h.api.state().actionError.message, "Sólo se pueden editar MEMORY.md, AGENTS.md, topics/*.md y .agents/skills/*/SKILL.md.");
    a.equal(specsFor(h, "/v1/approve").length, 2);
    a.equal(await h.api.approveReview("rev-read"), true);
    a.deepEqual(specsFor(h, "/v1/approve").at(-1).json, { id: "rev-read" });
    for (const [id, after] of [["rev-agents", "nuevas instrucciones"], ["rev-topic", "tema editado"], ["rev-skill", "skill editada"]]) {
        a.equal(await h.api.approveReview(id, after), true, id);
        a.deepEqual(specsFor(h, "/v1/approve").at(-1).json, { id, after });
    }
    a.equal(specsFor(h, "/v1/approve").length, 6);
});

test("proposeGroup posts {agentId,key,path,addition} to /v1/propose and never auto-applies or refreshes", async () => {
    const h = mount({ token: "secret-token" });
    render(h);
    a.equal(await h.api.refresh(), true);
    const beforeHttp = h.calls.http.length;
    const beforeOverview = h.api.state().overview;
    const cases = [
        ["MEMORY.md", "Regla nueva"],
        ["AGENTS.md", "  Instrucción con espacios  "],
        ["topics/ventas.md", "Tema nuevo\nsegunda línea"],
        [".agents/skills/revision/SKILL.md", "Paso adicional"],
    ];
    for (const [path, addition] of cases) {
        a.equal(await h.api.proposeGroup("agent-a", "g-1", path, addition), true, path);
        const spec = specsFor(h, "/v1/propose").at(-1);
        a.equal(spec.url, "http://127.0.0.1:8790/v1/propose");
        a.equal(spec.method, "POST");
        a.deepEqual(spec.json, { agentId: "agent-a", key: "g-1", path, addition });
        a.equal(spec.headers.Authorization, "Bearer secret-token");
        a.equal(spec.headers["Content-Type"], "application/json");
        a.equal(spec.url.includes("secret-token"), false);
        a.equal(h.api.state().notice, "Propuesta enviada. Pulsá Actualizar para ver el resultado.");
    }
    a.equal(specsFor(h, "/v1/propose").length, 4);
    a.equal(specsFor(h, "/v1/approve").length, 0, "proposing never approves");
    a.equal(h.calls.http.length, beforeHttp + 4, "only the explicit propose POSTs");
    a.equal(h.api.state().overview, beforeOverview, "the overview is not mutated locally");
});

test("proposeGroup rejects unknown groups, non-inventoried/non-editable targets and invalid additions before transport", async () => {
    const h = mount({ token: "secret-token" });
    render(h);
    a.equal(await h.api.refresh(), true);
    const before = h.calls.http.length;
    const invalid = [
        ["missing-agent", "g-1", "MEMORY.md", "x", "not_found"],
        ["agent-a", "missing-key", "MEMORY.md", "x", "not_found"],
        [undefined, "g-1", "MEMORY.md", "x", "not_found"],
        ["agent-a", "g-1", "archive.md", "x", "config"],
        ["agent-a", "g-1", "topics/otro.md", "x", "config"],
        ["agent-a", "g-1", "../AGENTS.md", "x", "config"],
        ["agent-a", "g-1", "bot/AGENTS.md", "x", "config"],
        ["agent-a", "g-1", "AGENTS.md", "", "config"],
        ["agent-a", "g-1", "AGENTS.md", "   \n\t ", "config"],
        ["agent-a", "g-1", "AGENTS.md", "regla\u0000oculta", "config"],
        ["agent-a", "g-1", "AGENTS.md", "x".repeat(overviewModel.MAX_ADDITION + 1), "config"],
        ["agent-a", "g-1", "AGENTS.md", "x".repeat(overviewModel.MAX_TEXT + 1), "config"],
    ];
    for (const [agentId, key, path, addition, code] of invalid) {
        a.equal(await h.api.proposeGroup(agentId, key, path, addition), false, path + "/" + code);
        a.equal(h.api.state().actionError.code, code, path + "/" + code);
    }
    a.equal(h.calls.http.length, before);
    a.equal(specsFor(h, "/v1/propose").length, 0);
});

test("rejectReview and revertHistory post the documented ids for allowlisted paths", async () => {
    const h = mount({ token: "secret-token" });
    render(h);
    a.equal(await h.api.refresh(), true);
    a.equal(await h.api.rejectReview("rev-edit"), true);
    a.deepEqual(specFor(h, "/v1/reject").json, { id: "rev-edit" });
    for (const id of ["hist-1", "hist-agents", "hist-topic", "hist-skill"]) {
        a.equal(await h.api.revertHistory(id), true, id);
        a.deepEqual(specsFor(h, "/v1/revert").at(-1).json, { id });
        a.match(h.api.state().notice, /Cambio revertido/);
    }
    a.equal(specsFor(h, "/v1/revert").length, 4);
    for (const [id, pattern] of [["hist-archive", /no se puede revertir/], ["hist-empty", /contenido anterior y nuevo/], ["hist-unknown", /cambio externo no se puede revertir/]]) {
        a.equal(await h.api.revertHistory(id), false, id);
        a.equal(h.api.state().actionError.code, "config");
        a.match(h.api.state().actionError.message, pattern);
    }
    a.equal(specsFor(h, "/v1/revert").length, 4);
});

test("an unsupported action is reported without dropping activity", async () => {
    const h = mount({ token: "secret-token", actionStatus: 404 });
    render(h);
    a.equal(await h.api.refresh(), true);
    a.equal(await h.api.triggerReview("ses-1"), false);
    let state = h.api.state();
    a.equal(state.actionError, null, "a review failure stays in its row");
    a.equal(state.reviewRequests["ses-1"].status, "error");
    a.equal(state.reviewRequests["ses-1"].code, "unsupported");
    a.match(state.reviewRequests["ses-1"].message, /HTTP 404/);
    a.equal(state.data.totals.sessions, 1);
    a.equal(state.overview.counts.agents, 1);
    a.equal(await h.api.approveReview("rev-edit"), false);
    state = h.api.state();
    a.equal(state.actionError.code, "unsupported");
    a.equal(state.overview.counts.agents, 1);
});

test("missing reviews or history are rejected before any POST", async () => {
    const h = mount({ token: "secret-token" });
    render(h);
    a.equal(await h.api.refresh(), true);
    const before = h.calls.http.length;
    a.equal(await h.api.approveReview("missing"), false);
    a.equal(h.api.state().actionError.code, "not_found");
    a.equal(await h.api.rejectReview("missing"), false);
    a.equal(h.api.state().actionError.code, "not_found");
    a.equal(await h.api.revertHistory("missing"), false);
    a.equal(h.api.state().actionError.code, "not_found");
    a.equal(h.calls.http.length, before);
});

test("automation.canManage===false blocks every mutation with the exact read-only warning", async () => {
    const readOnlyOverview = {
        ...VALID_OVERVIEW,
        automation: { ...VALID_OVERVIEW.automation, canManage: false },
    };
    const h = mount({ token: "secret-token", overviewPayload: readOnlyOverview });
    render(h);
    a.equal(await h.api.refresh(), true);
    a.equal(h.api.state().readOnly, true);
    const before = h.calls.http.length;
    for (const action of [
        () => h.api.triggerReview("ses-1"),
        () => h.api.proposeGroup("agent-a", "g-1", "AGENTS.md", "texto"),
        () => h.api.approveReview("rev-edit"),
        () => h.api.approveReview("rev-edit", "new"),
        () => h.api.rejectReview("rev-edit"),
        () => h.api.revertHistory("hist-1"),
    ]) {
        a.equal(await action(), false);
        a.equal(h.api.state().actionError.code, "read_only");
        a.match(h.api.state().actionError.message, /Solo lectura\. Para gestionar propuestas usá el token de gestión en Ajustes → Observador/);
    }
    a.equal(h.calls.http.length, before);
});

test("an action without a token or without Http reports the guard and does not request", async () => {
    let h = mount();
    render(h);
    a.equal(await h.api.triggerReview("ses-1"), false);
    a.equal(h.api.state().actionError.code, "missing_token");
    a.equal(h.calls.http.length, 0);

    h = mount({ token: "secret-token", noHttp: true });
    render(h);
    a.equal(await h.api.triggerReview("ses-1"), false);
    a.equal(h.api.state().actionError.code, "transport");
    a.equal(h.calls.http.length, 0);

    h = mount();
    render(h);
    a.equal(await h.api.proposeGroup("agent-a", "g-1", "AGENTS.md", "texto"), false);
    a.equal(h.api.state().actionError.code, "missing_token");
    a.equal(h.calls.http.length, 0);
});

test("reabrir recupera el último panel completo sin tráfico ni pérdida por error", async () => {
    const h = mount({ token: "secret-token" });
    await h.api.refresh();
    const saved = h.getStoreValue();
    a.ok(saved.dashboard);
    a.ok(!saved.dashboard.includes("secret-token"));
    const reopened = mount({ saved, httpHandler: () => { throw Error("offline"); } });
    render(reopened);
    a.equal(reopened.calls.http.length,0);
    const state = reopened.api.state();
    a.deepEqual(state.overview, h.api.state().overview);
    a.deepEqual(state.data, h.api.state().data);
    a.equal(state.lastRefreshAt, h.api.state().lastRefreshAt);
    await reopened.api.refresh();
    a.equal(reopened.getStoreValue().dashboard, saved.dashboard);
    a.equal(reopened.api.state().lastRefreshAt, state.lastRefreshAt);
    for (const clear of [true,false]) {
        const next=mount({saved});
        if (clear) next.api.clearToken(); else next.api.saveToken("other-token");
        a.equal(next.getStoreValue().dashboard, undefined);
        a.equal(next.api.state().overview, null);
    }
});
test("caché corrupta no bloquea la página", () => {
    const h=mount({saved:{token:"secret-token",dashboard:"{"}});
    render(h);
    a.equal(h.api.state().data,null);
    a.equal(h.calls.http.length,0);
});

test("un POST con token revocado invalida los datos privados", async () => {
    const h=mount({token:"secret-token",actionStatus:401});
    await h.api.refresh();
    a.ok(h.getStoreValue().dashboard);
    a.equal(await h.api.triggerReview("ses-1"),false);
    a.equal(h.api.state().overview,null);
    a.equal(h.getStoreValue().dashboard,undefined);
});

test("un 403 de operación conserva los datos y muestra el código seguro", async () => {
    const h = mount({ token: "secret-token", actionPayload: { error: "read_only_path" }, actionStatus: 403 });
    render(h);
    a.equal(await h.api.refresh(), true);
    const overview = h.api.state().overview;
    a.equal(await h.api.proposeGroup("agent-a", "g-1", "AGENTS.md", "regla"), false);
    a.equal(h.api.state().actionError.code, "action");
    a.match(h.api.state().actionError.message, /read_only_path/);
    a.equal(h.api.state().overview, overview);
    a.ok(h.getStoreValue().dashboard);
    a.equal(h.api.state().notice, "");
});

test("cerrar y reabrir el panel mantiene la última consulta sin tráfico extra", async () => {
    const h=mount({token:"secret-token"});
    render(h);
    await h.api.refresh();
    const previous=h.api.state().overview;
    h.calls.panel.onClose();
    render(h);
    a.equal(h.api.state().overview,previous);
    a.equal(h.calls.http.length,2);
});

for (const code of ["not_proposed", "conflict", "success"]) {
    test("decision sync without repeating a write: " + code, async () => {
        const h = mount({ token: "test-token" });
        await h.api.refresh();
        const next = JSON.parse(JSON.stringify(VALID_OVERVIEW));
        next.reviews[0].status = code === "conflict" ? "conflict" : "rejected";
        h.config.overviewPayload = next;
        if (code !== "success") {
            h.config.actionStatus = 409;
            h.config.actionPayload = { error: code };
        }
        a.equal(await h.api.rejectReview("rev-edit"), code === "success");
        a.equal(h.api.state().overview.reviews.find(r => r.id === "rev-edit").status, next.reviews[0].status);
        if (code === "conflict") a.equal(h.api.state().actionError.code, code);
        if (code === "not_proposed") a.match(h.api.state().notice, /ya estaba resuelta/);
        a.equal(await h.api.approveReview("rev-edit"), false);
        a.equal(h.calls.http.filter(s => s.method === "POST").length, 1);
        a.equal(JSON.parse(h.getStoreValue().dashboard).overview.reviews[0].status, next.reviews[0].status);
    });
}

test("failed sync cannot resurrect a resolved proposal", async () => {
    const h = mount({ token: "test-token" });
    await h.api.refresh();
    h.config.overviewStatus = 503;
    a.equal(await h.api.approveReview("rev-edit"), true);
    a.equal(h.api.state().overview, null);
    a.equal(h.getStoreValue().dashboard, undefined);
    a.equal(await h.api.rejectReview("rev-edit"), false);
    a.equal(h.calls.http.filter(s => s.method === "POST").length, 1);
});

test("file reader requires inventory, exact version and management; content stays transient", async () => {
    const ov = JSON.parse(JSON.stringify(VALID_OVERVIEW));
    const hash = "a".repeat(64);
    ov.agents[0].id = "bot-test";
    ov.agents[0].files[0].hash = hash;
    const file = { agentId: "bot-test", path: "MEMORY.md", hash, content: "private preview" };
    const h = mount({ token: "test-token", overviewPayload: ov, actionPayload: file });
    await h.api.refresh();
    a.equal(await h.api.openFile("bot-test", "../.env", hash), false);
    a.equal(await h.api.openFile("bot-test", "MEMORY.md", "b".repeat(64)), false);
    a.equal(await h.api.openFile("bot-test", "MEMORY.md", hash), true);
    a.deepEqual(h.api.state().filePreview, file);
    a.equal(JSON.stringify(h.getStoreValue()).includes(file.content), false);
    a.equal(specsFor(h, "/v1/file").length, 1);
    await h.api.refresh();
    a.equal(h.api.state().filePreview, null);
    h.config.actionPayload = { ...file, path: "AGENTS.md" };
    a.equal(await h.api.openFile("bot-test", "MEMORY.md", hash), false);
    a.equal(h.api.state().filePreview, null);
    ov.automation.canManage = false;
    await h.api.refresh();
    a.equal(await h.api.openFile("bot-test", "MEMORY.md", hash), false);
    a.equal(specsFor(h, "/v1/file").length, 2);
});
test("file preview refuses bidi overrides, oversized text and late responses after close", async () => {
    const ov = JSON.parse(JSON.stringify(VALID_OVERVIEW));
    const hash = "f".repeat(64);
    ov.agents[0].id = "bot-test";
    ov.agents[0].files[0].hash = hash;
    const file = { agentId: "bot-test", path: "MEMORY.md", hash };
    const h = mount({ token: "test-token", overviewPayload: ov });
    await h.api.refresh();
    for (const content of ["unsafe\u202e", "a".repeat(65537)]) {
        h.config.actionPayload = { ...file, content };
        a.equal(await h.api.openFile(file.agentId, file.path, hash), false);
        a.equal(h.api.state().filePreview, null);
    }
    let release;
    h.setHttpHandler(() => new Promise(resolve => { release = resolve; }));
    const pending = h.api.openFile(file.agentId, file.path, hash);
    h.calls.panel.onClose();
    release({ ok: true, status: 200, json: { ...file, content: "old private file" } });
    a.equal(await pending, false);
    a.equal(h.api.state().filePreview, null);
});

// Panel wrapper tests: Store token, manual refresh, in-flight guard, safe errors and
// close/reopen. The view is stubbed on purpose; rendering is covered by observer-view.test.js.
"use strict";
const test = require("node:test");
const a = require("node:assert/strict");
const Module = require("node:module");

const viewState = { view: null, actions: null };
const load = Module._load;
Module._load = function (request) {
    if (request === "@opencode/ui") return {
        row: (props, children) => ({ ...props, children }),
        icon: (name, props) => ({ name, ...props }),
        text: (text, props) => ({ text, ...props }),
    };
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
Module._load = load;

const VALID = {
    sessions: [{ id: "ses-1", messages: 10, tools: 2, errors: 1, updatedAt: 1000 }],
    pending: 1,
};

function makeHost(options) {
    const config = {
        token: options && typeof options.token === "string" ? options.token : "",
        httpHandler: options && typeof options.httpHandler === "function" ? options.httpHandler : null,
        noHttp: !!(options && options.noHttp),
        noStore: !!(options && options.noStore),
        storeSetThrows: !!(options && options.storeSetThrows),
        storeNoWrite: !!(options && options.storeNoWrite),
        payload: options && options.payload ? options.payload : VALID,
        panelState: options && options.panelState ? options.panelState : "visible",
    };
    let storeValue = { token: config.token };
    const calls = {
        http: [], opened: [], models: [], fires: 0, resets: 0, panel: null, command: null, storeName: null, disposers: [],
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
        Dialog: {
            Open(id) { calls.opened.push(id); },
            IsOpen() { return false; },
            Close() { calls.closed = true; },
        },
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
                return { ok: true, status: 200, json: config.payload };
            },
        },
    };
    const ctx = {
        GetService(name) { return services[name] || null; },
        CreateSignal() { return { Fire() { calls.fires += 1; } }; },
        Disposing: { Connect(fn) { calls.disposers.push(fn); return {}; } },
        AddCommand(spec) { calls.command = spec; },
        AddSettingsPage(spec) { calls.settingsPage = spec; },
        AddSlot(spec) { calls.slot = spec; },
        AddDialog(spec) { calls.panel = spec; },
    };
    const view = {
        reset() { calls.resets += 1; },
        render(target, props, model) {
            calls.models.push(model);
            return { p: { key: "obs-root" }, children: [] };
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
    return host.calls.panel.render({}, { width: 720, height: 600, sessionId: "ses_1", directory: "/a" });
}

test("registers the panel and the /observador command, and opens on request", () => {
    const h = mount();
    a.equal(h.calls.panel.id, "observer");
    a.equal(h.calls.panel.title, "Observador");
    a.equal(h.calls.panel.size, "fullscreen");
    a.equal(h.calls.slot.at, "sidebar.section");
    a.ok(h.calls.slot.order > 10);
    const link = h.calls.slot.render();
    a.equal(link.children[1].text, "Observador");
    a.equal(link.children[0].size, 16);
    a.equal(link.h, 28);
    a.equal(link.px, 8);
    link.onPress();
    a.equal(h.calls.command.slash.name, "observador");
    h.calls.command.run();
    a.deepEqual(h.calls.opened, ["observer", "observer"]);
    render(h);
    a.equal(h.api.panel().open, true);


    a.equal(h.api.panel().state, "visible");
    const model = h.calls.models.at(-1);
    a.equal(model.tokenConfigured, false);
    a.equal(model.transportAvailable, true);
    a.equal(model.storeDurable, true);
    a.equal(Object.prototype.hasOwnProperty.call(model, "token"), false);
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

test("a successful refresh calls GET /v1/activity with the Bearer header and stores aggregates", async () => {
    const h = mount({ token: "secret-token" });
    render(h);
    a.equal(await h.api.refresh(), true);
    a.equal(h.calls.http.length, 1);
    const spec = h.calls.http[0];
    a.equal(spec.url, "http://127.0.0.1:8790/v1/activity");
    a.equal(spec.method, "GET");
    a.equal(spec.headers.Authorization, "Bearer secret-token");
    a.equal(spec.url.includes("secret-token"), false);
    a.equal(Object.prototype.hasOwnProperty.call(spec, "json"), false);
    const state = h.api.state();
    a.equal(state.loading, false);
    a.equal(state.error, null);
    a.equal(state.data.totals.sessions, 1);
    a.equal(state.data.totals.messages, 10);
    a.equal(state.data.totals.tools, 2);
    a.equal(state.data.totals.errors, 1);
    a.equal(state.data.pending, 1);
    a.ok(state.lastRefreshAt > 0);
    render(h);
    a.equal(h.calls.models.at(-1).data.totals.messages, 10);
    a.equal(JSON.stringify(h.calls.models.at(-1)).includes("secret-token"), false);
});

test("changing or clearing the token drops data fetched with the previous credential", async () => {
    const h = mount({ token: "first-token" });
    render(h);
    a.equal(await h.api.refresh(), true);
    a.ok(h.api.state().data);
    a.equal(h.api.saveToken("first-token"), true);
    a.ok(h.api.state().data);
    a.equal(h.api.saveToken("second-token"), true);
    a.equal(h.api.state().data, null);
    a.equal(h.api.state().lastRefreshAt, 0);
    a.equal(await h.api.refresh(), true);
    a.ok(h.api.state().data);
    a.equal(h.api.clearToken(), true);
    a.equal(h.api.state().data, null);
    a.equal(h.api.state().lastRefreshAt, 0);
});

test("changing the token while a refresh is in flight discards that answer", async () => {
    let resolveHttp;
    const h = mount({
        token: "first-token",
        httpHandler: () => new Promise((resolve) => { resolveHttp = resolve; }),
    });
    render(h);
    const pending = h.api.refresh();
    a.equal(h.api.state().loading, true);
    a.equal(h.api.saveToken("second-token"), true);
    a.equal(h.api.state().loading, false);
    resolveHttp({ ok: true, status: 200, json: VALID });
    a.equal(await pending, false);
    a.equal(h.api.state().data, null);
    a.equal(h.api.state().loading, false);
});

test("a second refresh while one is in flight is ignored", async () => {
    let resolveHttp;
    const h = mount({
        token: "secret-token",
        httpHandler: () => new Promise((resolve) => { resolveHttp = resolve; }),
    });
    render(h);
    const first = h.api.refresh();
    a.equal(h.api.state().loading, true);
    a.equal(await h.api.refresh(), false);
    a.equal(h.calls.http.length, 1);
    resolveHttp({ ok: true, status: 200, json: VALID });
    a.equal(await first, true);
    a.equal(h.api.state().loading, false);
});

test("an unauthorized refresh preserves the last data and opens the token configuration", async () => {
    let handler = () => ({ ok: true, status: 200, json: VALID });
    const h = mount({ token: "secret-token", httpHandler: (spec) => handler(spec) });
    render(h);
    a.equal(await h.api.refresh(), true);
    const previous = h.api.state().data;
    handler = () => ({ ok: false, status: 401, json: { error: "private body secret-token" } });
    a.equal(await h.api.refresh(), false);
    const state = h.api.state();
    a.equal(state.error.code, "unauthorized");
    a.match(state.error.message, /HTTP 401/);
    a.equal(state.error.message.includes("secret-token"), false);
    a.equal(state.error.message.includes("private body"), false);
    a.equal(state.data, previous);
});

test("an invalid payload is a format error and leaves the previous data untouched", async () => {
    const h = mount({
        token: "secret-token",
        payload: { sessions: [{ id: "bad", messages: -1, tools: 0, errors: 0, updatedAt: 1 }], pending: 0 },
    });
    render(h);
    a.equal(await h.api.refresh(), false);
    const state = h.api.state();
    a.equal(state.error.code, "format");
    a.equal(state.data, null);
    a.equal(state.loading, false);
});

test("an invalid stored token opens the configuration instead of silently failing", async () => {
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

test("closing the panel discards an in-flight answer", async () => {
    let resolveHttp;
    const h = mount({
        token: "secret-token",
        httpHandler: () => new Promise((resolve) => { resolveHttp = resolve; }),
    });
    render(h);
    const pending = h.api.refresh();
    h.calls.panel.onDismiss();
    resolveHttp({ ok: true, status: 200, json: VALID });
    a.equal(await pending, false);
    a.equal(h.api.state().data, null);
    a.equal(h.api.state().loading, false);
    a.equal(h.api.panel().open, false);
    a.equal(h.calls.resets, 1);
});

test("disposing the window discards an in-flight answer", async () => {
    let resolveHttp;
    const h = mount({
        token: "secret-token",
        httpHandler: () => new Promise((resolve) => { resolveHttp = resolve; }),
    });
    render(h);
    const pending = h.api.refresh();
    h.dispose();
    resolveHttp({ ok: true, status: 200, json: VALID });
    a.equal(await pending, false);
    a.equal(h.api.state().data, null);
    a.equal(h.api.state().loading, false);
    a.equal(h.api.panel().open, false);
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

test("a thrown transport error is converted to a network error without the token or error text", async () => {
    const h = mount({
        token: "secret-token",
        httpHandler: () => { throw new Error("boom secret-token"); },
    });
    render(h);
    a.equal(await h.api.refresh(), false);
    const state = h.api.state();
    a.equal(state.error.code, "network");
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

test("registers Observador in Settings independently of panel lifecycle", () => {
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

test("refresh before the panel renders is a no-op", async () => {
    const h = mount({ token: "secret-token" });
    a.equal(await h.api.refresh(), false);
    a.equal(h.calls.http.length, 0);
});

test("the public state never carries the token", () => {
    const h = mount({ token: "secret-token" });
    render(h);
    const snapshot = h.api.state();
    a.equal(Object.prototype.hasOwnProperty.call(snapshot, "token"), false);
    a.equal(JSON.stringify(snapshot).includes("secret-token"), false);
    a.equal(snapshot.tokenConfigured, true);
});

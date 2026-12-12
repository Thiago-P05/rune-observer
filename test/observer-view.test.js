// View tests with a fake @opencode/ui tree. No host, no panel wrapper and no network.
"use strict";
const test = require("node:test");
const a = require("node:assert/strict");
const Module = require("node:module");

// Rune claims children at construction, even when the parent is discarded.
const placed = new WeakSet();
function node(kind, props, children) {
    for (const child of children || []) {
        a.ok(!placed.has(child), "a node can only be placed once");
        placed.add(child);
    }
    return { kind, props: props || {}, children: Array.isArray(children) ? children : [] };
}
const ui = {
    hex: (color) => color,
    text: (value, props) => node("text", { text: String(value), ...(props || {}) }),
    button: (props) => node("button", props || {}),
    box: (props, children) => node("box", props || {}, children),
    col: (props, children) => node("col", props || {}, children),
    row: (props, children) => node("row", props || {}, children),
    field: (props) => node("field", props || {}),
    image: (props) => node("image", props || {}),
    spacer: (props) => node("spacer", props || {}),
};
const load = Module._load;
Module._load = function (request) {
    if (request === "@opencode/ui") return ui;
    return load.apply(this, arguments);
};
const { createObserverView } = require("../plugin/observer-view");
Module._load = load;

function walk(root, visit) {
    visit(root);
    for (const child of root.children) walk(child, visit);
}
function allText(root) {
    const out = [];
    walk(root, (item) => { if (item.kind === "text") out.push(item.props.text); });
    return out;
}
function byKey(root, key) {
    let found = null;
    walk(root, (item) => { if (!found && item.props.key === key) found = item; });
    return found;
}
function keys(root) {
    const out = [];
    walk(root, (item) => { if (item.props.key) out.push(item.props.key); });
    return out;
}

function makeCtx() {
    const editor = { value: "", Text() { return this.value; }, SetText(value) { this.value = value; } };
    const fires = { n: 0 };
    return {
        editor,
        fires,
        ctx: {
            GetService(name) {
                if (name === "Theme") return { IsDark: () => true, Changed: { Connect() { return {}; } } };
                return null;
            },
            CreateEditor: () => editor,
            CreateSignal: () => ({ Fire() { fires.n += 1; } }),
        },
    };
}
function makeActions() {
    const calls = { refresh: 0, save: [], clear: 0, toggle: 0 };
    const actions = {
        saveAnswer: true,
        clearAnswer: true,
        onRefresh() { calls.refresh += 1; return true; },
        onSaveToken(value) { calls.save.push(value); return actions.saveAnswer; },
        onClearToken() { calls.clear += 1; return actions.clearAnswer; },
        onToggleConfig() { calls.toggle += 1; return true; },
    };
    return { actions, calls };
}
const NOW = Date.UTC(2026, 0, 31, 12, 0, 0);
function model(overrides) {
    return {
        loading: false, data: null, error: null, lastRefreshAt: 0,
        tokenConfigured: false, transportAvailable: true, storeDurable: true, now: NOW,
        ...(overrides || {}),
    };
}
function loaded() {
    return {
        sessions: [
            { id: "ses-new", messages: 12, tools: 3, errors: 1, updatedAt: NOW - 60 * 1000, title: "private title", content: "private content" },
            { id: "ses-old", messages: 4, tools: 0, errors: 0, updatedAt: NOW - 60 * 60 * 1000 },
        ],
        pending: 2,
        totals: { sessions: 2, messages: 16, tools: 3, errors: 1 },
        lastUpdatedAt: NOW - 60 * 1000,
    };
}
function render(view, input, width, height) {
    return view.render({ Handler: (fn) => fn, dark: true }, { width: width || 720, height: height || 600 }, input);
}

test("idle state explains the manual refresh and keeps the secure field in Settings only", () => {
    const { ctx, editor } = makeCtx();
    const { actions, calls } = makeActions();
    const view = createObserverView(ctx, actions);
    const root = render(view, model());
    const text = allText(root).join("\n");
    a.match(text, /Sin datos cargados/);
    a.match(text, /Token sin configurar/);
    a.match(text, /Ajustes → Observador/);
    a.equal(byKey(root, "obs-token"), null);
    const settings = view.settings({}, model());
    a.equal(byKey(settings, "obs-refresh"), null);
    a.match(allText(settings).join("\n"), /Bearer a http:\/\/100\.67\.244\.85:8790\/v1\/activity/);
    a.ok(byKey(root, "obs-idle"));
    const field = byKey(settings, "obs-token");
    a.equal(field.props.secure, true);
    a.equal(field.props.editor, editor);
    a.equal(byKey(root, "obs-refresh").props.text, "Actualizar");
    a.equal(byKey(settings, "obs-clear-token").props.disabled, true);
    a.equal(byKey(root, "obs-config-toggle"), null);
    byKey(root, "obs-refresh").props.onPress();
    a.equal(calls.refresh, 1);
    editor.value = "SECRET-TOKEN";
    byKey(settings, "obs-save-token").props.onPress();
    a.deepEqual(calls.save, ["SECRET-TOKEN"]);
    a.equal(editor.value, "");
    a.equal(allText(root).join("\n").includes("SECRET-TOKEN"), false);
});

test("loaded data renders the five metrics and one row per session without extra content", () => {
    const { ctx } = makeCtx();
    const { actions } = makeActions();
    const view = createObserverView(ctx, actions);
    const root = render(view, model({ data: loaded(), tokenConfigured: true, lastRefreshAt: NOW - 30 * 1000 }));
    const text = allText(root).join("\n");
    a.match(text, /Actualizado ahora/);
    for (const [key, label, value] of [
        ["obs-metric-sessions", "SESIONES", "2"],
        ["obs-metric-messages", "MENSAJES", "16"],
        ["obs-metric-tools", "HERRAMIENTAS", "3"],
        ["obs-metric-errors", "ERRORES", "1"],
        ["obs-metric-pending", "PENDIENTES", "2"],
    ]) {
        const card = byKey(root, key);
        a.ok(card, key);
        a.ok(allText(card).includes(label), label);
        a.ok(allText(card).includes(value), key + " value");
    }
    a.equal(byKey(root, "obs-config"), null);
    a.equal(byKey(root, "obs-empty"), null);
    const sessions = byKey(root, "obs-sessions");
    a.ok(sessions);
    a.equal(sessions.children.length, 2);
    a.match(text, /ses-new/);
    a.match(text, /12 msg · 3 tools · 1 err/);
    a.match(text, /ses-old/);
    a.match(text, /4 msg · 0 tools · 0 err/);
    a.equal(text.includes("private title"), false);
    a.equal(text.includes("private content"), false);
    a.equal(keys(root).filter((key) => key === "obs-session-0").length, 1);
    a.equal(keys(root).filter((key) => key === "obs-session-1").length, 1);
});

test("loading keeps the last data and disables the refresh button", () => {
    const { ctx } = makeCtx();
    const { actions } = makeActions();
    const view = createObserverView(ctx, actions);
    const root = render(view, model({ data: loaded(), tokenConfigured: true, loading: true }));
    const refresh = byKey(root, "obs-refresh");
    a.equal(refresh.props.text, "Actualizando…");
    a.equal(refresh.props.disabled, true);
    a.equal(refresh.props.onPress, undefined);
    a.ok(byKey(root, "obs-sessions"));
    a.equal(byKey(root, "obs-loading"), null);
    a.match(allText(root).join("\n"), /Consultando el servidor de Observer/);
});

test("an error is shown safely and the previous data stays visible", () => {
    const { ctx } = makeCtx();
    const { actions, calls } = makeActions();
    const view = createObserverView(ctx, actions);
    const error = { code: "network", message: "No se pudo conectar con Bearer super-secret-token" };
    const root = render(view, model({ data: loaded(), tokenConfigured: true, error }));
    const text = allText(root).join("\n");
    a.ok(byKey(root, "obs-error"));
    a.match(text, /No se pudo actualizar/);
    a.match(text, /Bearer \[redactado\]/);
    a.equal(text.includes("super-secret-token"), false);
    a.match(text, /Se muestran los últimos datos correctos/);
    a.ok(byKey(root, "obs-sessions"));
    byKey(root, "obs-retry").props.onPress();
    a.equal(calls.refresh, 1);
});

test("an error without data replaces the idle card with the error card", () => {
    const { ctx } = makeCtx();
    const { actions } = makeActions();
    const view = createObserverView(ctx, actions);
    const root = render(view, model({ error: { code: "http", message: "El backend respondió HTTP 500." }, tokenConfigured: true }));
    a.ok(byKey(root, "obs-error"));
    a.equal(byKey(root, "obs-idle"), null);
    a.match(allText(root).join("\n"), /HTTP 500/);
});

test("a successful empty answer shows the empty state and zero metrics", () => {
    const { ctx } = makeCtx();
    const { actions } = makeActions();
    const view = createObserverView(ctx, actions);
    const empty = { sessions: [], pending: 0, totals: { sessions: 0, messages: 0, tools: 0, errors: 0 }, lastUpdatedAt: 0 };
    const root = render(view, model({ data: empty, tokenConfigured: true, lastRefreshAt: NOW }));
    a.ok(byKey(root, "obs-empty"));
    a.equal(byKey(root, "obs-sessions"), null);
    a.match(allText(root).join("\n"), /Sin actividad todavía/);
    a.ok(allText(byKey(root, "obs-metric-sessions")).includes("0"));
});

test("a host without Http.FetchAsync says so and does not offer a dead refresh", () => {
    const { ctx } = makeCtx();
    const { actions } = makeActions();
    const view = createObserverView(ctx, actions);
    const root = render(view, model({ tokenConfigured: true, transportAvailable: false }));
    const refresh = byKey(root, "obs-refresh");
    a.equal(refresh.props.disabled, true);
    a.equal(refresh.props.onPress, undefined);
    const text = allText(root).join("\n");
    a.match(text, /Transporte HTTP no disponible/);
    a.match(text, /Http\.FetchAsync/);
    const unconfigured = view.settings({}, model({ transportAvailable: false }));
    a.match(allText(unconfigured).join("\n"), /no hay transporte al backend/);
});

test("a host without Store warns that the token lasts only for this window", () => {
    const { ctx } = makeCtx();
    const { actions } = makeActions();
    const view = createObserverView(ctx, actions);
    const root = view.settings({}, model({ storeDurable: false }));
    a.match(allText(root).join("\n"), /solo esta ventana/);
});

test("compact layout still exposes refresh, metrics and sessions", () => {
    const { ctx } = makeCtx();
    const { actions } = makeActions();
    const view = createObserverView(ctx, actions);
    const root = render(view, model({ data: loaded(), tokenConfigured: true }), 350, 600);
    a.equal(root.props.w, 350);
    a.equal(root.children[0].kind, "col");
    a.ok(byKey(root, "obs-refresh"));
    a.ok(byKey(root, "obs-sessions"));
    a.equal(byKey(root, "obs-sessions").children.length, 2);
    a.ok(byKey(root, "obs-metric-pending"));
});

test("the view never renders a token even if one is placed in the model or the editor", () => {
    const { ctx, editor } = makeCtx();
    const { actions } = makeActions();
    const view = createObserverView(ctx, actions);
    editor.value = "SECRET-IN-EDITOR";
    const root = view.settings({}, model({ token: "SECRET-IN-MODEL", tokenConfigured: true }));
    const text = allText(root).join("\n");
    a.equal(text.includes("SECRET-IN-EDITOR"), false);
    a.equal(text.includes("SECRET-IN-MODEL"), false);
    a.equal(keys(root).includes("obs-token"), true);
});

test("reset clears the token editor and leaves the rest to the panel", () => {
    const { ctx, editor } = makeCtx();
    const view = createObserverView(ctx, {});
    editor.value = "pending text";
    view.reset();
    a.equal(editor.value, "");
});

test("without callbacks the buttons are present but inert, not decorative no-ops", () => {
    const { ctx } = makeCtx();
    const view = createObserverView(ctx, {});
    const root = render(view, model({ tokenConfigured: true }));
    const settings = view.settings({}, model({ tokenConfigured: true }));
    a.equal(byKey(root, "obs-refresh").props.onPress, undefined);
    a.equal(byKey(settings, "obs-save-token").props.disabled, true);
    a.equal(byKey(settings, "obs-clear-token").props.disabled, true);
});

test("fullscreen dialog fills its frame and exposes an explicit close action", () => {
    const { ctx } = makeCtx();
    let closed = false;
    const view = createObserverView(ctx, { onClose: () => { closed = true; } });
    const root = view.render({}, {}, model());
    a.equal(root.props.w, "full");
    a.equal(root.props.h, "full");
    byKey(root, "obs-close").props.onPress();
    a.equal(closed, true);
});

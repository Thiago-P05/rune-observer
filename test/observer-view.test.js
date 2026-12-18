// View tests with a fake @opencode/ui tree. No host, no panel wrapper and no network.
"use strict";
const test = require("node:test");
const a = require("node:assert/strict");
const Module = require("node:module");
const overviewModel = require("../plugin/overview-model");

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
    text: (value, props) => {
        const w = props?.weight;
        a.ok(w === undefined || ["regular","medium","semibold","bold"].includes(w) || (typeof w === "number" && w > 0), "invalid weight: " + w);
        return node("text", { text: String(value), ...(props || {}) });
    },
    button: (props) => node("button", props || {}),
    box: (props, children) => node("box", props || {}, children),
    col: (props, children) => node("col", props || {}, children),
    row: (props, children) => node("row", props || {}, children),
    field: (props) => node("field", props || {}),
    image: (props) => node("image", props || {}),
    spacer: (props) => node("spacer", props || {}),
    icon: (name, props) => node("icon", { name, ...(props || {}) }),
};
const load = Module._load;
Module._load = function (request) {
    if (request === "@opencode/ui") return ui;
    return load.apply(this, arguments);
};
const { createObserverView, triggerLabel } = require("../plugin/observer-view");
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

function makeCtx(options) {
    const editors = [];
    const fires = { n: 0 };
    const isDark = !(options && options.light);
    const ctx = {
        GetService(name) {
            if (name === "Theme") return { IsDark: () => isDark, Changed: { Connect() { return {}; } } };
            return null;
        },
        CreateEditor() {
            const editor = { value: "", Text() { return this.value; }, SetText(value) { this.value = value; } };
            editors.push(editor);
            return editor;
        },
        CreateSignal: () => ({ Fire() { fires.n += 1; } }),
    };
    return { ctx, editors, fires };
}
function makeActions() {
    const calls = { refresh: 0, save: [], clear: 0, trigger: [], propose: [], approve: [], reject: [], revert: [] };
    const actions = {
        onRefresh() { calls.refresh += 1; return true; },
        onSaveToken(value) { calls.save.push(value); return true; },
        onClearToken() { calls.clear += 1; return true; },
        onTriggerReview(id) { calls.trigger.push(id); return true; },
        onProposeGroup(agentId, key, path, addition) { calls.propose.push([agentId, key, path, addition]); return true; },
        onApproveReview(id, after) { calls.approve.push(after === undefined ? [id] : [id, after]); return true; },
        onRejectReview(id) { calls.reject.push(id); return true; },
        onRevertHistory(id) { calls.revert.push(id); return true; },
    };
    return { actions, calls };
}
const NOW = Date.UTC(2026, 0, 31, 12, 0, 0);
function model(overrides) {
    return {
        loading: false, data: null, error: null, overview: null, overviewError: null,
        overviewUnsupported: false, actionError: null, notice: "", busy: null, readOnly: false,
        lastRefreshAt: 0, tokenConfigured: false, transportAvailable: true, storeDurable: true, now: NOW,
        ...(overrides || {}),
    };
}
function loaded() {
    return {
        sessions: [
            { id: "ses-new", agent: "bot-pedro", project: "Ventas", conversation: "Informe", messages: 12, tools: 3, errors: 1, updatedAt: NOW - 60 * 1000, title: "private title", content: "private content" },
            { id: "ses-old", messages: 4, tools: 0, errors: 0, updatedAt: NOW - 60 * 60 * 1000 },
        ],
        pending: 2,
        totals: { sessions: 2, messages: 16, tools: 3, errors: 1 },
        lastUpdatedAt: NOW - 60 * 1000,
    };
}
const RAW_OVERVIEW = {
    agents: [
        {
            id: "agent-b", name: "Pedro", lastReviewAt: NOW - 2000, lastChangeAt: NOW - 3000,
            files: [
                { path: "topics/ventas.md", updatedAt: NOW - 4000, versions: 1, hash: "abc", editable: true },
                { path: "MEMORY.md", updatedAt: NOW - 1000, versions: 4, hash: "0123456789abcdef", editable: true },
                { path: "AGENTS.md", updatedAt: NOW - 1500, versions: 2, hash: "agentshash", editable: true },
                { path: ".agents/skills/revision/SKILL.md", updatedAt: NOW - 4500, versions: 1, hash: "skillhash", editable: true },
                { path: "archive.md", updatedAt: NOW - 5000, versions: 1, hash: "archivehash", editable: true },
            ],
        },
        { id: "agent-a", name: "Andrés", lastReviewAt: 0, lastChangeAt: 0, files: [] },
    ],
    reviews: [
        {
            id: "rev-new", agentId: "agent-b", sessionId: "ses-new", trigger: "manual", status: "proposed",
            summary: "Actualizar memoria", path: "MEMORY.md", before: "viejo\nlinea", after: "viejo\nlinea\nnuevo\nlinea",
            createdAt: NOW - 1000,
        },
        {
            id: "rev-old", agentId: "agent-a", sessionId: "ses-old", trigger: "auto", status: "applied",
            summary: "Aplicada", path: "topics/ventas.md", before: "a", after: "b", createdAt: NOW - 5000,
        },
    ],
    history: [
        { id: "hist-new", agentId: "agent-b", path: "MEMORY.md", author: "Pedro", before: "antes", after: "después", createdAt: NOW - 2000 },
        { id: "hist-old", agentId: "agent-a", path: "archive.md", author: "Andrés", before: "old", after: "new", createdAt: NOW - 6000 },
    ],
    groups: [{
        agentId: "agent-b", key: "entrega-enlace", category: "conducta", summary: "Faltan enlaces en las respuestas",
        count: 3, rootCause: "La regla no está en las instrucciones", confidence: 0.8, component: "AGENTS.md",
        recommendation: "Agregar una regla que exija el enlace de la PR.",
    }],
    automation: { enabled: true, lastRunAt: NOW - 10000, error: "", mode: "local", canManage: true, autoMemory: true },
};
function overview() {
    return overviewModel.parseOverview(RAW_OVERVIEW).value;
}
function overviewWith(patch) {
    const raw = JSON.parse(JSON.stringify(RAW_OVERVIEW));
    Object.assign(raw.automation, (patch && patch.automation) || {});
    if (patch && patch.reviews) raw.reviews = patch.reviews;
    if (patch && patch.agents) raw.agents = patch.agents;
    if (patch && patch.history) raw.history = patch.history;
    if (patch && patch.groups) raw.groups = patch.groups;
    if (patch && patch.automation && Object.prototype.hasOwnProperty.call(patch.automation, "autoMemory") && patch.automation.autoMemory === undefined) {
        delete raw.automation.autoMemory;
    }
    return overviewModel.parseOverview(raw).value;
}
function render(view, input, width) {
    return view.render({ Handler: (fn) => fn, dark: true }, { width: width || 720, height: 600 }, input);
}
function agentView(view, input) {
    const state = { ...input, overview: { ...input.overview, agents: [{ ...input.overview.agents[0], id: "bot-pedro" }] } };
    const root = openTab(view, state, "agents");
    return byKey(root, "obs-session-review-0") ? root : expand(view, state, "obs-agent-toggle-0");
}
function reportsView(view, input) { return openTab(view, input, "reports"); }
function openTab(view, input, name, width) {
    const root = render(view, input, width);
    const tab = byKey(root, "obs-tab-" + name);
    a.ok(tab, "tab " + name);
    tab.props.onPress();
    return render(view, input, width);
}
function expand(view, input, key, width) {
    const root = render(view, input, width);
    const toggle = byKey(root, key);
    a.ok(toggle, "toggle " + key);
    a.equal(toggle.props.role, "button");
    toggle.props.onPress();
    return render(view, input, width);
}
function helps(root) {
    const out = [];
    walk(root, (item) => { if (typeof item.props.help === "string") out.push(item.props.help); });
    return out;
}

test("idle state explains the manual refresh and keeps the secure field in Settings only", () => {
    const made = makeCtx();
    const { actions, calls } = makeActions();
    const view = createObserverView(made.ctx, actions);
    const editor = made.editors[0];
    const root = render(view, model());
    const text = allText(root).join("\n");
    a.match(text, /Sin datos cargados/);
    a.match(text, /Token sin configurar/);
    a.match(text, /Ajustes → Observador/);
    a.equal(byKey(root, "obs-token"), null);
    const settings = view.settings({}, model());
    a.equal(byKey(settings, "obs-refresh"), null);
    a.match(allText(settings).join("\n"), /Bearer a http:\/\/100\.67\.244\.85:8790\/v1\/activity/);
    a.match(allText(settings).join("\n"), /no se comparte con Bots/);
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

test("Resumen only shows decisions and team, never session logs or technical metrics", () => {
    for (const width of [320, 1000]) {
        const view = createObserverView(makeCtx().ctx, makeActions().actions);
        const root = render(view, VIEW_WITH_DATA(), width);
        for (const key of ["obs-team","obs-refresh","obs-tab-reports","obs-summary-review"]) a.ok(byKey(root,key));
        for (const key of ["obs-technical","obs-metrics-overview","obs-metrics-activity","obs-sessions","obs-automation"]) a.equal(byKey(root,key),null);
        a.doesNotMatch(allText(root).join(" "), /Umbral alcanzado|private title|private content|10\+ mensajes/);
    }
});

test("loading keeps the last data and disables the refresh button", () => {
    const made = makeCtx();
    const { actions } = makeActions();
    const view = createObserverView(made.ctx, actions);
    const root = render(view, model({ data: loaded(), tokenConfigured: true, loading: true }));
    const refresh = byKey(root, "obs-refresh");
    a.equal(refresh.props.text, "Actualizando…");
    a.equal(refresh.props.disabled, true);
    a.equal(refresh.props.onPress, undefined);
    a.equal(byKey(root, "obs-sessions"), null);
    a.equal(byKey(root, "obs-loading"), null);
    a.match(allText(root).join("\n"), /Consultando el servidor de Observer/);
});

test("an activity error is shown safely and the previous data stays visible", () => {
    const made = makeCtx();
    const { actions, calls } = makeActions();
    const view = createObserverView(made.ctx, actions);
    const error = { code: "network", message: "No se pudo conectar con Bearer super-secret-token" };
    const root = render(view, model({ data: loaded(), tokenConfigured: true, error }));
    const text = allText(root).join("\n");
    a.ok(byKey(root, "obs-error"));
    a.match(text, /No se pudo actualizar la actividad/);
    a.match(text, /Bearer \[redactado\]/);
    a.equal(text.includes("super-secret-token"), false);
    a.match(text, /Se muestran los últimos datos correctos/);
    a.equal(byKey(root, "obs-sessions"), null);
    byKey(root, "obs-retry").props.onPress();
    a.equal(calls.refresh, 1);
});

test("an activity error without data replaces the idle card with the error card", () => {
    const made = makeCtx();
    const { actions } = makeActions();
    const view = createObserverView(made.ctx, actions);
    const root = render(view, model({ error: { code: "http", message: "El backend respondió HTTP 500." }, tokenConfigured: true }));
    a.ok(byKey(root, "obs-error"));
    a.equal(byKey(root, "obs-idle"), null);
    a.match(allText(root).join("\n"), /HTTP 500/);
});

test("a host without Http.FetchAsync says so and does not offer a dead refresh", () => {
    const made = makeCtx();
    const { actions } = makeActions();
    const view = createObserverView(made.ctx, actions);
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
    const made = makeCtx();
    const { actions } = makeActions();
    const view = createObserverView(made.ctx, actions);
    const root = view.settings({}, model({ storeDurable: false }));
    a.match(allText(root).join("\n"), /solo esta ventana/);
});

test("the view never renders a token even if one is placed in the model or the editor", () => {
    const made = makeCtx();
    const { actions } = makeActions();
    const view = createObserverView(made.ctx, actions);
    made.editors[0].value = "SECRET-IN-EDITOR";
    const root = view.settings({}, model({ token: "SECRET-IN-MODEL", tokenConfigured: true }));
    const text = allText(root).join("\n");
    a.equal(text.includes("SECRET-IN-EDITOR"), false);
    a.equal(text.includes("SECRET-IN-MODEL"), false);
    a.equal(keys(root).includes("obs-token"), true);
});

test("reset clears every editor and the local navigation state", () => {
    const made = makeCtx();
    const view = createObserverView(made.ctx, {});
    made.editors[0].value = "pending token";
    made.editors[1].value = "pending review";
    made.editors[2].value = "pending proposal";
    view.reset();
    a.equal(made.editors[0].value, "");
    a.equal(made.editors[1].value, "");
    a.equal(made.editors[2].value, "");
    const root = render(view, model({ overview: overview(), tokenConfigured: true }));
    a.equal(byKey(root, "obs-team").props.key, "obs-team");
});

test("without callbacks the buttons are present but inert, not decorative no-ops", () => {
    const made = makeCtx();
    const view = createObserverView(made.ctx, {});
    const root = agentView(view, model({ tokenConfigured: true, data: loaded(), overview: overview() }));
    const settings = view.settings({}, model({ tokenConfigured: true }));
    a.equal(byKey(root, "obs-refresh").props.onPress, undefined);
    a.equal(byKey(settings, "obs-save-token").props.disabled, true);
    a.equal(byKey(settings, "obs-clear-token").props.disabled, true);
    a.equal(byKey(root, "obs-session-review-0").props.disabled, true);
});

test("panel redimensionable: solo se desplaza el contenido de cada pestaña", () => {
    const view = createObserverView(makeCtx().ctx, {});
    for (const width of [350, 680]) for (const tab of ["summary","agents","reviews","history"]) {
        const root = openTab(view, VIEW_WITH_DATA(), tab, width);
        a.equal(root.props.h,600);
        a.equal(root.props.w,width);
        a.equal(byKey(root,"obs-body-"+tab).props.scrollY,true);
        a.equal(byKey(root,"obs-close"),null);
        walk(root,node=>a.equal(node.props.pin,undefined));
    }
});

const VIEW_WITH_DATA = () => model({
    data: loaded(), overview: overview(), tokenConfigured: true, lastRefreshAt: NOW - 30 * 1000,
});

test("automation mode is shown only from the backend and missing mode does not assume AI", () => {
    const made = makeCtx();
    const { actions } = makeActions();
    const view = createObserverView(made.ctx, actions);
    const missing = reportsView(view, model({ overview: overviewWith({ automation: { mode: undefined } }), tokenConfigured: true }));
    a.match(allText(missing).join("\n"), /Modo no informado/);
    a.equal(allText(missing).join("\n").includes("IA habilitada"), false);
    const modelMode = reportsView(view, model({ overview: overviewWith({ automation: { mode: "model" } }), tokenConfigured: true }));
    a.match(allText(modelMode).join("\n"), /Modo modelo: IA habilitada/);
});

test("automation.canManage===false hides mutations and shows the exact read-only warning", () => {
    const made = makeCtx();
    const { actions } = makeActions();
    const view = createObserverView(made.ctx, actions);
    const input = model({
        data: loaded(), overview: overviewWith({ automation: { canManage: false } }),
        tokenConfigured: true,
    });
    let root = render(view, input);
    a.ok(byKey(root, "obs-read-only"));
    a.match(allText(root).join("\n"), /Solo lectura\. Para gestionar propuestas usá el token de gestión en Ajustes → Observador/);
    a.equal(byKey(root, "obs-session-review-0"), null);
    openTab(view, input, "reviews");
    a.equal(byKey(root, "obs-groups"), null, "the management-only groups panel is hidden in read-only mode");
    a.equal(byKey(root, "obs-group-0-propose"), null);
    a.equal(allText(root).join("\n").includes("Faltan enlaces"), false);
    root = expand(view, input, "obs-review-0-toggle");
    a.ok(byKey(root, "obs-review-0-body"));
    a.equal(byKey(root, "obs-review-0-approve"), null);
    a.equal(byKey(root, "obs-review-0-edit"), null);
    a.equal(byKey(root, "obs-review-0-reject"), null);
    a.match(allText(root).join("\n"), /Solo lectura\./);
    openTab(view, input, "history");
    root = expand(view, input, "obs-history-0-toggle");
    a.ok(byKey(root, "obs-history-0-body"));
    a.equal(byKey(root, "obs-history-0-revertible"), null);
    a.equal(byKey(root, "obs-history-0-revert"), null);
    a.equal(byKey(root, "obs-history-0-confirm"), null);
    a.match(allText(root).join("\n"), /Solo lectura\./);
});

test("per-session Revisar button triggers the manual review callback", () => {
    const made = makeCtx();
    const { actions, calls } = makeActions();
    const view = createObserverView(made.ctx, actions);
    const root = agentView(view, VIEW_WITH_DATA());
    const review = byKey(root, "obs-session-review-0");
    a.ok(review);
    a.equal(review.props.text, "Revisar");
    review.props.onPress();
    a.deepEqual(calls.trigger, ["ses-new"]);
});

test("Revisar muestra una carga discreta en su fila sin cartel ni bloquear la navegación", () => {
    const made = makeCtx();
    const { actions, calls } = makeActions();
    const view = createObserverView(made.ctx, actions);
    const sending = model({
        data: loaded(), overview: overview(), tokenConfigured: true, lastRefreshAt: NOW,
        reviewRequests: { "ses-new": { status: "sending" } },
    });
    let root = agentView(view, sending);
    const row = byKey(root, "obs-session-review-0");
    a.equal(row.props.text, "Enviando…");
    a.equal(row.props.loading, true);
    a.equal(row.props.disabled, true);
    a.equal(row.props.onPress, undefined);
    a.equal(byKey(root, "obs-notice"), null);
    a.equal(byKey(root, "obs-refresh").props.disabled, false);
    a.equal(allText(root).join("\n").includes("terminó"), false);
    for (const name of ["agents", "reviews", "history", "summary"]) {
        root = openTab(view, sending, name);
        a.ok(byKey(root, "obs-body-" + name), name);
    }
    a.equal(calls.refresh, 0);
    a.equal(calls.trigger.length, 0);

    root = agentView(view, model({ ...sending, reviewRequests: { "ses-new": { status: "sent" } } }));
    a.equal(byKey(root, "obs-session-review-0").props.text, "Revisar");
    a.equal(byKey(root, "obs-notice"), null);
    a.match(allText(byKey(root, "obs-session-feedback-0")).join(""), /Pedido enviado · Actualizá para ver el resultado/);

    root = agentView(view, model({ ...sending, reviewRequests: { "ses-new": { status: "error", code: "unsupported", message: "El VPS no expone esta operación (HTTP 404)." } } }));
    a.equal(byKey(root, "obs-session-review-0").props.text, "Reintentar");
    a.match(allText(byKey(root, "obs-session-feedback-0")).join(""), /No se pudo pedir: El VPS no expone esta operación/);
    byKey(root, "obs-session-review-0").props.onPress();
    a.deepEqual(calls.trigger, ["ses-new"]);
});

test("manual review is disabled without token or on an old VPS", () => {
    const made = makeCtx();
    const { actions } = makeActions();
    const view = createObserverView(made.ctx, actions);
    let root = agentView(view, model({ data: loaded(), overview: overview(), tokenConfigured: false }));
    a.equal(byKey(root, "obs-session-review-0").props.disabled, true);
    root = render(view, model({ data: loaded(), overviewUnsupported: true, tokenConfigured: true }));
    a.equal(byKey(root, "obs-session-review-0"), null);
    a.match(allText(root).join("\n"), /VPS sin las fases nuevas/);
});

test("Agents tab expands the inventory with paths, versions, hashes and dates", () => {
    const made = makeCtx();
    const { actions } = makeActions();
    const view = createObserverView(made.ctx, actions);
    let root = openTab(view, VIEW_WITH_DATA(), "agents");
    a.ok(byKey(root, "obs-agent-0"));
    a.match(allText(root).join("\n"), /Andrés/);
    a.match(allText(root).join("\n"), /Pedro/);
    const toggle = byKey(root, "obs-agent-toggle-1");
    a.equal(toggle.props.role, "button");
    a.equal(toggle.props.label, "Ver inventario de Pedro");
    a.equal(byKey(root, "obs-file-1-0"), null);
    a.ok(byKey(root, "obs-agent-memory-1"), "MEMORY.md chip on the collapsed row");
    a.match(allText(byKey(root, "obs-agent-1")).join("\n"), /5 archivos · Última revisión ahora/);
    toggle.props.onPress();
    root = render(view, VIEW_WITH_DATA());
    const text = allText(root).join("\n");
    a.match(text, /MEMORY\.md/);
    a.match(text, /4 versiones/);
    a.match(text, /1 versión/);
    a.match(text, /0123456789ab…/);
    a.match(text, /Editable/);
    a.match(text, /Último cambio/);
    a.equal(byKey(root, "obs-file-1-0").props.key, "obs-file-1-0");
    a.equal(byKey(root, "obs-file-1-1").props.key, "obs-file-1-1");
    a.equal(byKey(root, "obs-agent-toggle-1").props.label, "Ocultar inventario de Pedro");
});

test("Reviews tab shows status, before/after and approve/edit/reject only for MEMORY.md proposals", () => {
    const made = makeCtx();
    const { actions, calls } = makeActions();
    const view = createObserverView(made.ctx, actions);
    let root = openTab(view, VIEW_WITH_DATA(), "reviews");
    let text = allText(root).join("\n");
    a.match(text, /Por decidir/);
    a.match(text, /Otras revisiones/);
    a.match(text, /Propuesta/);
    a.match(text, /Aplicada/);
    a.match(text, /Actualizar memoria/);
    a.equal(text.includes("viejo"), false, "folded by default");
    a.equal(byKey(root, "obs-review-0-approve"), null);
    a.ok(byKey(byKey(root, "obs-reviews-open-list"), "obs-review-0"));
    a.ok(byKey(byKey(root, "obs-reviews-rest-list"), "obs-review-1"));
    expand(view, VIEW_WITH_DATA(), "obs-review-0-toggle");
    root = expand(view, VIEW_WITH_DATA(), "obs-review-1-toggle");
    text = allText(root).join("\n");
    a.match(text, /viejo/);
    a.match(text, /nuevo/);
    a.match(text, /Disparador/);
    a.match(text, /Manual/);
    a.match(text, /Automática/);
    a.equal(/\bauto\b/.test(text), false);
    a.match(text, /MEMORY\.md · editable/);
    a.ok(byKey(root, "obs-review-0-approve"));
    a.ok(byKey(root, "obs-review-0-edit"));
    a.ok(byKey(root, "obs-review-0-reject"));
    a.equal(byKey(root, "obs-review-1-approve"), null);
    a.match(text, /Sin acciones para el estado Aplicada/);
    // Approving needs an explicit confirmation that carries the path warning.
    byKey(root, "obs-review-0-approve").props.onPress();
    a.deepEqual(calls.approve, []);
    root = render(view, VIEW_WITH_DATA());
    a.ok(byKey(root, "obs-review-0-confirm"));
    a.match(allText(byKey(root, "obs-review-0-confirm")).join("\n"), /¿Aprobar esta propuesta\?/);
    a.match(allText(byKey(root, "obs-review-0-confirm")).join("\n"), /Se escribirá MEMORY\.md\. Se modificará la memoria del agente\./);
    byKey(root, "obs-review-0-cancel-approve").props.onPress();
    root = render(view, VIEW_WITH_DATA());
    a.equal(byKey(root, "obs-review-0-confirm"), null);
    a.deepEqual(calls.approve, []);
    byKey(root, "obs-review-0-approve").props.onPress();
    root = render(view, VIEW_WITH_DATA());
    byKey(root, "obs-review-0-confirm-approve").props.onPress();
    a.deepEqual(calls.approve, [["rev-new"]]);
    root = render(view, VIEW_WITH_DATA());
    byKey(root, "obs-review-0-reject").props.onPress();
    a.deepEqual(calls.reject, ["rev-new"]);

    byKey(root, "obs-review-0-edit").props.onPress();
    root = render(view, VIEW_WITH_DATA());
    a.ok(byKey(root, "obs-review-0-edit-field"));
    a.equal(byKey(root, "obs-review-0-toggle").props.label, "Ocultar detalle de Actualizar memoria");
    a.equal(made.editors[1].value, "nuevo\nlinea");
    made.editors[1].value = "editado";
    byKey(root, "obs-review-0-approve-edit").props.onPress();
    a.deepEqual(calls.approve, [["rev-new"]], "editing also asks for confirmation before sending");
    root = render(view, VIEW_WITH_DATA());
    a.ok(byKey(root, "obs-review-0-confirm"));
    a.match(allText(byKey(root, "obs-review-0-confirm")).join("\n"), /¿Aprobar la propuesta con el texto editado\?/);
    a.match(allText(byKey(root, "obs-review-0-confirm")).join("\n"), /Se aplicará exactamente el contenido editado/);
    byKey(root, "obs-review-0-confirm-approve-edit").props.onPress();
    a.deepEqual(calls.approve, [["rev-new"], ["rev-new", "viejo\nlinea\neditado"]]);
    // Folding again closes the details and cancels the edit locally, without a request.
    byKey(root, "obs-review-0-toggle").props.onPress();
    root = render(view, VIEW_WITH_DATA());
    a.equal(byKey(root, "obs-review-0-edit-field"), null);
    a.equal(byKey(root, "obs-review-0-body"), null);
    a.equal(made.editors[1].value, "");
    a.equal(calls.refresh, 0);
});

test("a non-editable proposed review offers approve/reject but no edit", () => {
    const made = makeCtx();
    const { actions } = makeActions();
    const view = createObserverView(made.ctx, actions);
    const raw = JSON.parse(JSON.stringify(RAW_OVERVIEW));
    raw.reviews = [{
        id: "rev-other", agentId: "agent-a", sessionId: "ses-old", trigger: "manual", status: "proposed",
        summary: "Otra", path: "archive.md", before: "a", after: "b", createdAt: NOW,
    }];
    const input = model({ overview: overviewModel.parseOverview(raw).value, tokenConfigured: true });
    openTab(view, input, "reviews");
    const root = expand(view, input, "obs-review-0-toggle");
    a.ok(byKey(root, "obs-review-0-approve"));
    a.ok(byKey(root, "obs-review-0-reject"));
    a.equal(byKey(root, "obs-review-0-edit"), null);
});

test("long before/after text is previewed, then expanded on demand", () => {
    const made = makeCtx();
    const { actions } = makeActions();
    const view = createObserverView(made.ctx, actions);
    const raw = JSON.parse(JSON.stringify(RAW_OVERVIEW));
    raw.reviews = [{
        id: "rev-long", agentId: "agent-b", sessionId: "ses-new", trigger: "manual", status: "proposed",
        summary: "Larga", path: "MEMORY.md", before: "x".repeat(20), after: "y".repeat(2000), createdAt: NOW,
    }];
    const input = model({ overview: overviewModel.parseOverview(raw).value, tokenConfigured: true });
    openTab(view, input, "reviews");
    let root = expand(view, input, "obs-review-0-toggle");
    const more = byKey(root, "obs-review-0-after-more");
    a.ok(more);
    a.equal(more.props.text, "Ver completo");
    a.equal(allText(root).join("\n").includes("y".repeat(1700)), false);
    more.props.onPress();
    root = render(view, input);
    a.equal(byKey(root, "obs-review-0-after-more").props.text, "Ver menos");
    a.equal(allText(root).join("\n").includes("y".repeat(2000)), true);
});

test("History tab requires an explicit confirmation before reverting", () => {
    const made = makeCtx();
    const { actions, calls } = makeActions();
    const view = createObserverView(made.ctx, actions);
    let root = openTab(view, VIEW_WITH_DATA(), "history");
    a.equal(allText(root).join("\n").includes("antes"), false, "folded by default");
    a.ok(byKey(root, "obs-history-0-revertible"));
    a.equal(byKey(root, "obs-history-1-revertible"), null);
    expand(view, VIEW_WITH_DATA(), "obs-history-1-toggle");
    root = expand(view, VIEW_WITH_DATA(), "obs-history-0-toggle");
    a.match(allText(root).join("\n"), /antes/);
    a.match(allText(root).join("\n"), /después/);
    const removed = byKey(root, "obs-history-0-before-changes-marks").children[0].props;
    const added = byKey(root, "obs-history-0-after-changes-marks").children[0].props;
    a.match(removed.text, /^− L1.*\u0332/);
    a.match(added.text, /^\+ L1.*\u0332/);
    a.notEqual(removed.color, added.color);
    a.match(allText(root).join("\n"), /Autor/);
    a.match(allText(root).join("\n"), /no se puede revertir desde el panel/);
    a.equal(byKey(root, "obs-history-1-revert"), null);
    const first = byKey(root, "obs-history-0-revert");
    a.ok(first);
    first.props.onPress();
    a.equal(calls.revert.length, 0);
    root = render(view, VIEW_WITH_DATA());
    a.ok(byKey(root, "obs-history-0-confirm"));
    a.match(allText(root).join("\n"), /¿Revertir este cambio\?/);
    byKey(root, "obs-history-0-cancel-revert").props.onPress();
    a.equal(calls.revert.length, 0);
    root = render(view, VIEW_WITH_DATA());
    byKey(root, "obs-history-0-revert").props.onPress();
    root = render(view, VIEW_WITH_DATA());
    byKey(root, "obs-history-0-confirm-revert").props.onPress();
    a.deepEqual(calls.revert, ["hist-new"]);
});

test("old VPS compatibility keeps activity and explains the missing tabs", () => {
    const made = makeCtx();
    const { actions } = makeActions();
    const view = createObserverView(made.ctx, actions);
    const input = model({ data: loaded(), overviewUnsupported: true, tokenConfigured: true });
    let root = render(view, input);
    a.ok(byKey(root, "obs-vps-old"));
    a.equal(byKey(root, "obs-sessions"), null);
    a.equal(byKey(root, "obs-metric-agents"), null);
    for (const [name, key] of [["agents", "obs-agents-old"], ["reviews", "obs-reviews-old"], ["history", "obs-history-old"]]) {
        root = openTab(view, input, name);
        a.ok(byKey(root, key), name);
    }
});

test("action error, overview error and notice are visible without dropping activity data", () => {
    const made = makeCtx();
    const { actions, calls } = makeActions();
    const view = createObserverView(made.ctx, actions);
    const input = model({
        data: loaded(), overview: overview(), tokenConfigured: true,
        actionError: { code: "action", message: "El backend rechazó la operación (hash_mismatch)." },
        overviewError: { code: "http", message: "El backend respondió HTTP 500." },
        notice: "Revisión solicitada para ses-new.",
    });
    const root = render(view, input);
    const text = allText(root).join("\n");
    a.ok(byKey(root, "obs-action-error"));
    a.ok(byKey(root, "obs-overview-error"));
    a.ok(byKey(root, "obs-notice"));
    a.match(text, /hash_mismatch/);
    a.match(text, /HTTP 500/);
    a.match(text, /Revisión solicitada/);
    a.equal(byKey(root, "obs-sessions"), null);
    byKey(root, "obs-overview-retry").props.onPress();
    a.equal(calls.refresh, 1);
});

test("format errors are shown in Spanish without the raw English path message", () => {
    const view = createObserverView(makeCtx().ctx, makeActions().actions);
    const root = render(view, model({
        tokenConfigured: true,
        overviewError: { code: "format", message: "reviews[0].status: expected one of queued, running" },
    }));
    const text = allText(root).join("\n");
    a.match(text, /formato inesperado en «reviews\[0\]\.status»/);
    a.equal(text.includes("expected one of"), false);
});

test("Resumen prioritizes decisions and keeps activity collapsed", () => {
    const { actions, calls } = makeActions();
    const view = createObserverView(makeCtx().ctx, actions);
    let root = render(view, VIEW_WITH_DATA());
    a.ok(byKey(root, "obs-team"));
    a.equal(byKey(root, "obs-automation"), null);
    a.equal(byKey(root, "obs-sessions"), null);
    a.equal(byKey(root, "obs-tab-reviews").props.text, "Mejoras · 1");
    byKey(root, "obs-summary-review").props.onPress();
    root = render(view, VIEW_WITH_DATA());
    a.ok(byKey(root, "obs-body-reviews"));
    a.match(allText(root).join("\n"), /Actualización manual/);
    a.equal(calls.refresh, 0);
});

test("light and dark themes paint the panel with their own palette", () => {
    for (const [light, paper] of [[false, "#000000"], [true, "#ffffff"]]) {
        const view = createObserverView(makeCtx({ light }).ctx, makeActions().actions);
        for (const width of [350, 680]) {
            const root = render(view, VIEW_WITH_DATA(), width);
            a.equal(root.props.fill, paper);
            a.equal(root.props.w, width);
        }
    }
});

test("shows weekly compliance audits and findings with their evidence", () => {
    const made = makeCtx();
    const { actions } = makeActions();
    const view = createObserverView(made.ctx, actions);
    const ov = overviewModel.parseOverview({
        ...RAW_OVERVIEW,
        automation: { enabled: true, lastRunAt: NOW - 10000, error: "", mode: "model", weekly: { day: 0, hour: 4, lastAt: NOW - 3600000, nextAt: NOW + 3600000, error: "" } },
        audits: [{
            id: "aud-1", agentId: "agent-b", periodStart: NOW - 7 * 86400000, periodEnd: NOW,
            status: "flagged", summary: "Se detectó un incumplimiento en la semana.", conversations: 2, turns: 12,
            error: "", createdAt: NOW - 1000, updatedAt: NOW - 900,
            findings: [{ id: "f-1", agentId: "agent-b", sessionId: "ses-new", seq: 12, severity: "high", rule: "Siempre pasar el enlace de la PR", evidence: "Respondió con pull/81 en lugar de pull/82", summary: "Enlace equivocado", createdAt: NOW - 1000 }],
        }],
    }).value;
    const root = openTab(view, model({ data: loaded(), overview: ov, tokenConfigured: true }), "reports");
    const text = allText(root).join("\n");
    a.match(text, /Cumplimiento semanal/);
    a.match(text, /Con incumplimientos/);
    a.match(text, /Pedro/);
    a.match(text, /Regla: Siempre pasar el enlace de la PR/);
    a.match(text, /Evidencia: Respondió con pull\/81 en lugar de pull\/82/);
    a.match(text, /Enlace equivocado/);
    a.match(text, /2 conversaciones · 12 turnos/);
    a.ok(byKey(root, "obs-audit-0"));
    a.ok(byKey(root, "obs-finding-0-0"));
    openTab(view, VIEW_WITH_DATA(), "summary");
    const summary = reportsView(view, model({ data: loaded(), overview: ov, tokenConfigured: true }));
    a.match(allText(summary).join("\n"), /Próxima revisión semanal/);
});

test("shows the weekly report with analyzed items, decisions and applied changes", () => {
    const made = makeCtx();
    const { actions } = makeActions();
    const view = createObserverView(made.ctx, actions);
    const ov = overviewModel.parseOverview({
        ...RAW_OVERVIEW,
        automation: { enabled: true, lastRunAt: NOW - 10000, error: "", mode: "model", weekly: { day: 0, hour: 4, lastAt: NOW - 1000, nextAt: NOW + 1000, error: "" } },
        report: { periodStart: NOW - 7 * 86400000, periodEnd: NOW, generatedAt: NOW, markdown: "# Informe semanal de Observer\n## Qué analicé\n- Carlos: 4 conversaciones\n## Decisiones del Observer\n- 2 hallazgos\n## Cambios aplicados\n- AGENTS.md" },
    }).value;
    const root = openTab(view, model({ data: loaded(), overview: ov, tokenConfigured: true }), "reports");
    const text = allText(root).join("\n");
    a.match(text, /Informe semanal/);
    a.match(text, /Qué analicé/);
    a.match(text, /Decisiones del Observer/);
    a.match(text, /Cambios aplicados/);
    a.ok(byKey(root, "obs-report"));
});


test("diagnosis proposals show their trigger in Spanish", () => {
    a.equal(triggerLabel("diagnosis"), "Diagnóstico");
    a.equal(triggerLabel("diagnóstico"), "Diagnóstico");
    a.equal(triggerLabel("manual"), "Manual");
    a.equal(triggerLabel("interval"), "interval");
});

test("automation.autoMemory is shown read-only as a server opt-in, never as a toggle", () => {
    const view = createObserverView(makeCtx().ctx, makeActions().actions);
    for (const [value, label] of [[true, "activada"], [false, "desactivada"]]) {
        const input = model({ overview: overviewWith({ automation: { autoMemory: value } }), tokenConfigured: true });
        const root = reportsView(view, input);
        const line = byKey(root, "obs-automation-auto-memory");
        a.ok(line);
        a.equal(line.kind, "text");
        a.equal(line.props.onPress, undefined);
        const text = allText(line).join(" ");
        a.match(text, /Memoria automática/);
        a.match(text, /preferencias explícitas/);
        a.ok(text.includes(label));
        walk(root, (item) => {
            if (item.kind === "button") a.equal(/Memoria automática|autoMemory|opt-in/i.test(String(item.props.text || "")), false);
        });
    }
    const missing = overviewWith({ automation: { autoMemory: undefined } });
    a.equal(missing.automation.autoMemory, false);
    const root = reportsView(view, model({ overview: missing, tokenConfigured: true }));
    a.match(allText(byKey(root, "obs-automation-auto-memory")).join(" "), /desactivada/);
});

test("Groups panel shows every documented field only for management", () => {
    const { actions, calls } = makeActions();
    const view = createObserverView(makeCtx().ctx, actions);
    const input = model({ data: loaded(), overview: overviewWith({}), tokenConfigured: true });
    const root = openTab(view, input, "reviews");
    const panel = byKey(root, "obs-groups");
    a.ok(panel);
    a.ok(byKey(root, "obs-groups-title"));
    a.match(allText(root).join("\n"), /solo gestión/i);
    const card = byKey(root, "obs-group-0");
    a.ok(card);
    const text = allText(card).join("\n");
    for (const expected of ["Pedro", "conducta", "Faltan enlaces en las respuestas", "3 casos", "La regla no está en las instrucciones", "0.8", "AGENTS.md", "Agregar una regla que exija el enlace de la PR.", "entrega-enlace"]) {
        a.ok(text.includes(expected), expected);
    }
    a.ok(byKey(root, "obs-group-0-propose"));
    // read-only hides the whole management-only group panel
    const roInput = model({ data: loaded(), overview: overviewWith({ automation: { canManage: false } }), tokenConfigured: true });
    const roRoot = openTab(view, roInput, "reviews");
    a.equal(byKey(roRoot, "obs-groups"), null);
    a.equal(byKey(roRoot, "obs-group-0"), null);
    a.equal(allText(roRoot).join("\n").includes("Faltan enlaces"), false);
    a.equal(allText(roRoot).join("\n").includes("Agregar una regla que exija"), false);
    // a group whose agent has no existing editable inventory files cannot propose
    const noTargets = overviewWith({ groups: [{ ...RAW_OVERVIEW.groups[0], agentId: "agent-a", key: "sin-destino" }] });
    const ntRoot = openTab(view, model({ data: loaded(), overview: noTargets, tokenConfigured: true }), "reviews");
    a.ok(byKey(ntRoot, "obs-group-0"));
    a.equal(byKey(ntRoot, "obs-group-0-propose"), null);
    a.match(allText(byKey(ntRoot, "obs-group-0")).join("\n"), /Sin archivos editables en el inventario/);
    // a group for an agent whose only file is archive.md (not allowlisted) cannot propose either
    const onlyArchive = overviewWith({ groups: [{ ...RAW_OVERVIEW.groups[0], agentId: "agent-archive", key: "solo-archivo" }], agents: [
        ...RAW_OVERVIEW.agents,
        { id: "agent-archive", name: "Archivo", lastReviewAt: 0, lastChangeAt: 0, files: [{ path: "archive.md", updatedAt: 0, versions: 1, hash: "x", editable: true }] },
    ] });
    const arRoot = openTab(view, model({ data: loaded(), overview: onlyArchive, tokenConfigured: true }), "reviews");
    a.equal(byKey(arRoot, "obs-group-0-propose"), null);
    // no groups -> no section noise
    const empty = openTab(view, model({ data: loaded(), overview: overviewWith({ groups: [] }), tokenConfigured: true }), "reviews");
    a.equal(byKey(empty, "obs-groups"), null);
    a.equal(calls.refresh, 0);
    a.equal(calls.propose.length, 0);
});

test("Proponer prefills recommendation into an editable addition and only targets inventoried editable files", () => {
    const made = makeCtx();
    const { actions, calls } = makeActions();
    const view = createObserverView(made.ctx, actions);
    const input = model({ data: loaded(), overview: overviewWith({}), tokenConfigured: true });
    let root = openTab(view, input, "reviews");
    a.equal(calls.propose.length, 0);
    byKey(root, "obs-group-0-propose").props.onPress();
    root = render(view, input);
    const form = byKey(root, "obs-group-0-form");
    a.ok(form);
    a.ok(byKey(root, "obs-group-0-addition"));
    a.equal(made.editors[2].value, "Agregar una regla que exija el enlace de la PR.");
    const formText = allText(form).join("\n");
    a.match(formText, /no modifica el archivo/);
    a.match(formText, /pendiente de aprobación/);
    const choices = keys(root).filter((key) => /^obs-group-0-path-\d+$/.test(key));
    a.equal(choices.length, 4);
    a.deepEqual(choices.map((key) => byKey(root, key).props.text),
        ["MEMORY.md", "AGENTS.md", "topics/ventas.md", ".agents/skills/revision/SKILL.md"]);
    a.equal(byKey(root, "obs-group-0-path-0").props.variant, "primary");
    a.equal(calls.propose.length, 0, "opening the form never sends or applies the recommendation");
    a.equal(calls.approve.length, 0);
    a.equal(calls.refresh, 0);
    // the human picks a different target and edits the recommendation before sending
    byKey(root, "obs-group-0-path-1").props.onPress();
    root = render(view, input);
    a.equal(byKey(root, "obs-group-0-path-1").props.variant, "primary");
    a.match(allText(byKey(root, "obs-group-0-form")).join("\n"), /Se modificarán las instrucciones del agente/);
    made.editors[2].value = "";
    byKey(root, "obs-group-0-send").props.onPress();
    a.equal(calls.propose.length, 0, "an empty addition is never sent");
    root = render(view, input);
    a.match(allText(byKey(root, "obs-group-0-error")).join("\n"), /Escribí el texto de la adición/);
    made.editors[2].value = "x".repeat(1501);
    byKey(root, "obs-group-0-send").props.onPress();
    a.equal(calls.propose.length, 0, "an oversized addition is never sent");
    root = render(view, input);
    a.match(allText(byKey(root, "obs-group-0-error")).join("\n"), /límite de 1500 caracteres/);
    made.editors[2].value = "Lectura revisada por una persona";
    byKey(root, "obs-group-0-send").props.onPress();
    a.deepEqual(calls.propose, [["agent-b", "entrega-enlace", "AGENTS.md", "Lectura revisada por una persona"]]);
    a.deepEqual(calls.approve, [], "proposing never approves");
    a.equal(calls.refresh, 0);
    root = render(view, input);
    a.equal(byKey(root, "obs-group-0-form"), null);
    a.equal(made.editors[2].value, "");
    // cancel discards the draft and sends nothing
    byKey(root, "obs-group-0-propose").props.onPress();
    root = render(view, input);
    a.equal(made.editors[2].value, "Agregar una regla que exija el enlace de la PR.");
    made.editors[2].value = "borrador";
    byKey(root, "obs-group-0-cancel").props.onPress();
    root = render(view, input);
    a.equal(byKey(root, "obs-group-0-form"), null);
    a.equal(made.editors[2].value, "");
    a.equal(calls.propose.length, 1);
});

test("Proponer keeps the human draft when the callback fails and clears it after an async success", async () => {
    const made = makeCtx();
    const { actions, calls } = makeActions();
    let result = false;
    actions.onProposeGroup = (agentId, key, path, addition) => {
        calls.propose.push([agentId, key, path, addition]);
        return Promise.resolve(result);
    };
    const view = createObserverView(made.ctx, actions);
    const input = model({ data: loaded(), overview: overviewWith({}), tokenConfigured: true });
    let root = openTab(view, input, "reviews");
    byKey(root, "obs-group-0-propose").props.onPress();
    root = render(view, input);
    made.editors[2].value = "borrador humano";
    byKey(root, "obs-group-0-send").props.onPress();
    await new Promise((resolve) => setImmediate(resolve));
    root = render(view, input);
    a.ok(byKey(root, "obs-group-0-form"), "failed proposal keeps the draft");
    a.equal(made.editors[2].value, "borrador humano");
    a.equal(calls.propose.length, 1);
    result = true;
    byKey(root, "obs-group-0-send").props.onPress();
    await new Promise((resolve) => setImmediate(resolve));
    root = render(view, input);
    a.equal(byKey(root, "obs-group-0-form"), null);
    a.equal(made.editors[2].value, "");
    a.equal(calls.propose.length, 2);
    a.equal(calls.approve.length, 0);
});

test("Approval for allowed paths requires confirmation with an impact warning before sending", () => {
    const made = makeCtx();
    const { actions, calls } = makeActions();
    const view = createObserverView(made.ctx, actions);
    const reviews = [
        { id: "rev-agents", agentId: "agent-b", sessionId: "ses-new", trigger: "manual", status: "proposed", summary: "Instrucciones", path: "AGENTS.md", before: "a", after: "b", createdAt: NOW },
        { id: "rev-topic", agentId: "agent-b", sessionId: "ses-new", trigger: "manual", status: "proposed", summary: "Tema", path: "topics/ventas.md", before: "a", after: "b", createdAt: NOW - 1 },
        { id: "rev-skill", agentId: "agent-b", sessionId: "ses-new", trigger: "manual", status: "proposed", summary: "Skill", path: ".agents/skills/revision/SKILL.md", before: "a", after: "b", createdAt: NOW - 2 },
        { id: "rev-archive", agentId: "agent-b", sessionId: "ses-new", trigger: "manual", status: "proposed", summary: "Archivo", path: "archive.md", before: "a", after: "b", createdAt: NOW - 3 },
    ];
    const input = model({ data: loaded(), overview: overviewWith({ reviews }), tokenConfigured: true });
    let root = openTab(view, input, "reviews");
    const cases = [
        [0, "rev-agents", "AGENTS.md", /Se modificarán las instrucciones del agente/],
        [1, "rev-topic", "topics/ventas.md", /Se modificará un tema de conocimiento/],
        [2, "rev-skill", ".agents/skills/revision/SKILL.md", /Se modificará una skill del agente/],
    ];
    for (let c = 0; c < cases.length; c += 1) {
        const [index, id, path, warning] = cases[c];
        root = expand(view, input, "obs-review-" + index + "-toggle");
        a.ok(byKey(root, "obs-review-" + index + "-edit"), path + " offers edit");
        a.ok(byKey(root, "obs-review-" + index + "-approve"), path + " offers approve");
        byKey(root, "obs-review-" + index + "-approve").props.onPress();
        a.equal(calls.approve.length, c, "first click never writes " + path);
        root = render(view, input);
        const confirm = byKey(root, "obs-review-" + index + "-confirm");
        a.ok(confirm, path + " confirmation");
        const text = allText(confirm).join("\n");
        a.ok(text.includes("Se escribirá " + path + "."), path);
        a.match(text, warning);
        byKey(root, "obs-review-" + index + "-cancel-approve").props.onPress();
        root = render(view, input);
        a.equal(byKey(root, "obs-review-" + index + "-confirm"), null);
        a.equal(calls.approve.length, c);
        byKey(root, "obs-review-" + index + "-approve").props.onPress();
        root = render(view, input);
        byKey(root, "obs-review-" + index + "-confirm-approve").props.onPress();
    }
    a.deepEqual(calls.approve, [["rev-agents"], ["rev-topic"], ["rev-skill"]]);
    // edited approval also waits for confirmation and sends the edited text
    root = openTab(view, input, "reviews");
    byKey(root, "obs-review-0-edit").props.onPress();
    root = render(view, input);
    a.equal(made.editors[1].value, "b");
    made.editors[1].value = "instrucción editada";
    byKey(root, "obs-review-0-approve-edit").props.onPress();
    a.equal(calls.approve.length, 3);
    root = render(view, input);
    a.match(allText(byKey(root, "obs-review-0-confirm")).join("\n"), /texto editado/);
    byKey(root, "obs-review-0-confirm-approve-edit").props.onPress();
    a.deepEqual(calls.approve.at(-1), ["rev-agents", "instrucción editada"]);
    // a non-allowlisted path offers no edit, only approve/reject with confirmation
    root = expand(view, input, "obs-review-3-toggle");
    a.equal(byKey(root, "obs-review-3-edit"), null);
    a.ok(byKey(root, "obs-review-3-approve"));
    a.ok(byKey(root, "obs-review-3-reject"));
    a.equal(calls.refresh, 0);
});

test("Reversion is offered with confirmation and warning only for allowlisted paths with content", () => {
    const made = makeCtx();
    const { actions, calls } = makeActions();
    const view = createObserverView(made.ctx, actions);
    const history = [
        { id: "hist-agents", agentId: "agent-b", path: "AGENTS.md", author: "Pedro", before: "a", after: "b", createdAt: NOW },
        { id: "hist-topic", agentId: "agent-b", path: "topics/ventas.md", author: "Pedro", before: "a", after: "b", createdAt: NOW - 1 },
        { id: "hist-skill", agentId: "agent-b", path: ".agents/skills/revision/SKILL.md", author: "Pedro", before: "a", after: "b", createdAt: NOW - 2 },
        { id: "hist-memory", agentId: "agent-b", path: "MEMORY.md", author: "Pedro", before: "a", after: "b", createdAt: NOW - 3 },
        { id: "hist-archive", agentId: "agent-b", path: "archive.md", author: "Pedro", before: "a", after: "b", createdAt: NOW - 4 },
        { id: "hist-deleted", agentId: "agent-b", path: "AGENTS.md", author: "approval", before: "a", after: "", createdAt: NOW - 5 },
        { id: "hist-created", agentId: "agent-b", path: "AGENTS.md", author: "approval", before: "", after: "b", createdAt: NOW - 6 },
        { id: "hist-unknown", agentId: "agent-b", path: "AGENTS.md", author: "unknown", before: "a", after: "b", createdAt: NOW - 7 },
    ];
    const input = model({ data: loaded(), overview: overviewWith({ history }), tokenConfigured: true });
    let root = openTab(view, input, "history");
    for (let i = 0; i < 4; i += 1) a.ok(byKey(root, "obs-history-" + i + "-revertible"), "revertible " + i);
    for (let i = 4; i < 8; i += 1) a.equal(byKey(root, "obs-history-" + i + "-revertible"), null, "not revertible " + i);
    const cases = [
        [0, "hist-agents", /Se modificarán las instrucciones del agente/],
        [1, "hist-topic", /Se modificará un tema de conocimiento/],
        [2, "hist-skill", /Se modificará una skill del agente/],
        [3, "hist-memory", /Se modificará la memoria del agente/],
    ];
    for (let c = 0; c < cases.length; c += 1) {
        const [index, id, warning] = cases[c];
        root = expand(view, input, "obs-history-" + index + "-toggle");
        byKey(root, "obs-history-" + index + "-revert").props.onPress();
        a.equal(calls.revert.length, c, "first click never reverts");
        root = render(view, input);
        const confirm = byKey(root, "obs-history-" + index + "-confirm");
        a.ok(confirm);
        const text = allText(confirm).join("\n");
        a.match(text, /Atención: se reemplazará el contenido actual/);
        a.match(text, warning);
        a.match(text, /valida el hash/);
        byKey(root, "obs-history-" + index + "-confirm-revert").props.onPress();
    }
    a.deepEqual(calls.revert, ["hist-agents", "hist-topic", "hist-skill", "hist-memory"]);
    for (const index of [4, 5, 6, 7]) {
        root = expand(view, input, "obs-history-" + index + "-toggle");
        a.equal(byKey(root, "obs-history-" + index + "-revert"), null);
        a.match(allText(byKey(root, "obs-history-" + index + "-body")).join("\n"), /no se puede revertir desde el panel/);
    }
    a.equal(calls.refresh, 0);
});

test("Saved snapshots are not presented as a fresh connection", () => {
    const view = createObserverView(makeCtx().ctx, makeActions().actions);
    const input = { ...VIEW_WITH_DATA(), cached: true, lastRefreshAt: NOW - 60000 };
    const root = render(view, input, 320);
    a.match(allText(root).join(" "), /Copia guardada/);
    byKey(root, "obs-team-0").props.onPress();
    a.ok(byKey(render(view, input, 320), "obs-agent-toggle-0"));
});

test("Agentes lets management read only the selected matching file version", () => {
    const calls = [];
    const view = createObserverView(makeCtx().ctx, { onOpenFile: (...args) => calls.push(args) });
    const input = VIEW_WITH_DATA();
    input.overview.agents[1].id = "bot-pedro";
    input.overview.agents[1].files[2].hash = "a".repeat(64);
    openTab(view, input, "agents");
    let root = expand(view, input, "obs-agent-toggle-1");
    byKey(root, "obs-file-1-2-open").props.onPress();
    a.deepEqual(calls, [["bot-pedro", "MEMORY.md", "a".repeat(64)]]);
    const filePreview = { agentId: "bot-pedro", path: "MEMORY.md", hash: "a".repeat(64), content: "example preview" };
    root = render(view, { ...input, filePreview });
    a.ok(allText(root).includes(filePreview.content));
    root = render(view, { ...input, filePreview, readOnly: true });
    a.equal(byKey(root, "obs-file-1-2-open"), null);
    a.ok(!allText(root).includes(filePreview.content));
});

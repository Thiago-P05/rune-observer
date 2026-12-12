// Rune integration for the Observador panel.
//
// It owns the manual-refresh state, the token Store and the only call to the transport
// adapter. The token is never included in the state the view receives: the panel only tells
// the view whether a token is configured.
"use strict";

const client = require("./activity-client");
const { createObserverView } = require("./observer-view");

const PANEL = "observer";
const STORE = "observerSettings";
const PANEL_WIDTH = 680;
const DEFAULT_SETTINGS = { token: "" };

function getService(ctx, name) {
    try {
        return ctx.GetService(name) || null;
    } catch (_) {
        return null;
    }
}

module.exports = function create(ctx) {
    const layout = getService(ctx, "Layout");
    let signal = null;
    try {
        signal = typeof ctx.CreateSignal === "function" ? ctx.CreateSignal() : null;
    } catch (_) {
        signal = null;
    }
    function fire() {
        if (signal && typeof signal.Fire === "function") signal.Fire();
    }

    // The token lives in the plugin's own global Store. A host that refuses it keeps the value
    // in memory for this window instead of breaking the panel; the view says so.
    let settings = null;
    let durable = false;
    let memory = { ...DEFAULT_SETTINGS };
    try {
        const store = getService(ctx, "Store");
        if (store && typeof store.Value === "function") {
            settings = store.Value(STORE, {});
            durable = !!(settings && typeof settings.Get === "function" && typeof settings.Set === "function");
        }
    } catch (_) {
        settings = null;
        durable = false;
    }
    if (!durable) {
        settings = {
            Get: () => memory,
            Set: (value) => {
                memory = value && typeof value === "object" ? { ...value } : { ...DEFAULT_SETTINGS };
            },
        };
    }

    const panel = { open: false, state: "closed", sessionId: "", directory: "", w: 1, h: 1 };
    const state = {
        loading: false,
        data: null,
        error: null,
        lastRefreshAt: 0,
        configOpen: false,
        tokenConfigured: false,
    };
    let ticket = 0;

    // A window that goes away must not receive a late refresh signal or state update.
    try {
        if (ctx.Disposing && typeof ctx.Disposing.Connect === "function") {
            ctx.Disposing.Connect(() => {
                ticket += 1;
                panel.open = false;
                panel.state = "closed";
                state.loading = false;
            });
        }
    } catch (_) { /* older host: the close path still discards the answer */ }

    function readSettings() {
        try {
            const value = settings.Get();
            return value && typeof value === "object" ? value : {};
        } catch (_) {
            return {};
        }
    }

    function readToken() {
        const value = readSettings().token;
        return typeof value === "string" ? value.trim() : "";
    }

    function configured() {
        state.tokenConfigured = readToken() !== "";
        return state.tokenConfigured;
    }

    function safeError(code, message) {
        return { code, message: String(message) };
    }

    function setError(code, message) {
        state.error = safeError(code, message);
    }

    function getHttp() {
        return getService(ctx, "Http");
    }

    function transportAvailable() {
        return client.transportAvailable(getHttp());
    }

    function snapshot() {
        configured();
        return {
            loading: state.loading,
            data: state.data,
            error: state.error,
            lastRefreshAt: state.lastRefreshAt,
            configOpen: state.configOpen,
            tokenConfigured: state.tokenConfigured,
            transportAvailable: transportAvailable(),
            storeDurable: durable,
            now: Date.now(),
        };
    }

    function toggleConfig() {
        state.configOpen = !state.configOpen;
        fire();
        return state.configOpen;
    }

    function saveToken(value) {
        const token = typeof value === "string" ? value.trim() : "";
        state.configOpen = true;
        if (token === "") {
            setError("missing_token", "Escribí el token del backend antes de guardar.");
            fire();
            return false;
        }
        if (!client.validToken(token)) {
            setError("config", "El token tiene caracteres no válidos.");
            fire();
            return false;
        }
        const current = readSettings();
        const previous = readToken();
        const next = { ...current, token };
        try {
            settings.Set(next);
        } catch (_) {
            setError("store", "No se pudo guardar el token en la configuración local.");
            fire();
            return false;
        }
        if (readToken() !== token) {
            setError("store", "El token no se pudo verificar en la configuración local.");
            fire();
            return false;
        }
        if (previous !== token) {
            // A request that used another credential must not land after this change, and data
            // fetched with it is not presented as current.
            ticket += 1;
            state.loading = false;
            state.data = null;
            state.lastRefreshAt = 0;
        }
        state.error = null;
        state.configOpen = false;
        configured();
        fire();
        return true;
    }

    function clearToken() {
        const current = readSettings();
        try {
            settings.Set({ ...current, token: "" });
        } catch (_) {
            setError("store", "No se pudo quitar el token de la configuración local.");
            fire();
            return false;
        }
        if (readToken() !== "") {
            setError("store", "El token no se pudo quitar de la configuración local.");
            fire();
            return false;
        }
        ticket += 1;
        state.loading = false;
        state.error = null;
        state.data = null;
        state.lastRefreshAt = 0;
        state.configOpen = true;
        configured();
        fire();
        return true;
    }

    async function refresh() {
        if (!panel.open) return false;
        if (state.loading) return false;
        configured();
        if (!state.tokenConfigured) {
            setError("missing_token", "Falta el token del backend local. Configuralo para consultar.");
            state.configOpen = true;
            fire();
            return false;
        }
        if (!transportAvailable()) {
            setError("transport", "Este build de Rune no ofrece el servicio Http; no se puede consultar el backend local.");
            fire();
            return false;
        }
        state.loading = true;
        state.error = null;
        fire();
        const current = ++ticket;
        let result;
        try {
            result = await client.fetchActivity(getHttp(), { token: readToken() });
        } catch (_) {
            result = {
                ok: false,
                error: { code: "network", message: "No se pudo conectar con el backend local en 127.0.0.1:8790. ¿Está abierto el túnel?" },
            };
        }
        if (current !== ticket || !panel.open) return false;
        state.loading = false;
        if (!result.ok) {
            state.error = result.error;
            if (result.error && (result.error.code === "missing_token" || result.error.code === "unauthorized" || result.error.code === "config")) {
                state.configOpen = true;
            }
            fire();
            return false;
        }
        state.data = result.value;
        state.error = null;
        state.lastRefreshAt = Date.now();
        configured();
        fire();
        return true;
    }

    const view = createObserverView(ctx, {
        onRefresh: () => refresh(),
        onSaveToken: (value) => saveToken(value),
        onClearToken: () => clearToken(),
        onToggleConfig: () => toggleConfig(),
    });

    function panelState() {
        if (!panel.open || !panel.sessionId) return "closed";
        try {
            return layout && typeof layout.PanelState === "function" ? layout.PanelState(PANEL, panel.sessionId) || "closed" : "closed";
        } catch (_) {
            return "closed";
        }
    }

    function openPanel() {
        try {
            if (layout && typeof layout.OpenPanel === "function") layout.OpenPanel(PANEL);
        } catch (_) { /* the panel can still be opened from the launcher */ }
    }

    if (typeof ctx.AddCommand === "function") {
        ctx.AddCommand({
            id: "observer",
            title: "Abrir Observador",
            slash: { name: "observador" },
            run: openPanel,
        });
    }
    if (typeof ctx.AddPanel !== "function") {
        throw new Error("rune-observer: the host did not provide AddPanel");
    }
    ctx.AddPanel({
        id: PANEL,
        title: "Observador",
        icon: "observer",
        launcher: true,
        width: PANEL_WIDTH,
        onClose: () => {
            ticket += 1;
            panel.open = false;
            panel.state = "closed";
            state.loading = false;
            state.configOpen = false;
            view.reset();
        },
        render: (target, props) => {
            const size = props && typeof props === "object" ? props : {};
            panel.open = true;
            panel.sessionId = typeof size.sessionId === "string" ? size.sessionId : "";
            panel.directory = typeof size.directory === "string" ? size.directory : "";
            panel.w = Math.max(1, Math.floor(Number.isFinite(size.width) ? size.width : 1));
            panel.h = Math.max(1, Math.floor(Number.isFinite(size.height) ? size.height : 1));
            panel.state = panelState();
            return view.render(target, size, snapshot());
        },
    });

    return {
        refresh,
        saveToken,
        clearToken,
        toggleConfig,
        state: snapshot,
        panel: () => ({ ...panel }),
        tokenConfigured: () => {
            configured();
            return state.tokenConfigured;
        },
        transportAvailable,
        storeDurable: () => durable,
        limits: { sessions: 100, panelWidth: PANEL_WIDTH },
    };
};

module.exports.PANEL = PANEL;
module.exports.STORE = STORE;
module.exports.DEFAULT_SETTINGS = DEFAULT_SETTINGS;

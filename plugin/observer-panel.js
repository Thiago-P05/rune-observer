// Rune integration for Observador.
//
// It owns the manual-refresh state, the token Store, the overview actions and the only calls
// to the transport adapters. The token is never included in the state the view receives.
// Native side panel for activity, Settings only for the token. Proposals always go through
// an explicit management action and a review; the recommendation is never applied directly.
"use strict";

const activityModel = require("./activity-model");
const activityClient = require("./activity-client");
const overviewClient = require("./overview-client");
const overviewModel = require("./overview-model");
const { createObserverView } = require("./observer-view");

const PANEL = "observer";
const STORE = "observerSettings";
const MAX_CACHE_CHARS = 4 * 1024 * 1024;
const DEFAULT_SETTINGS = { token: "" };
const READ_ONLY_MESSAGE = "Solo lectura. Para gestionar propuestas usá el token de gestión en Ajustes → Observador";
const EDITABLE_PATHS_MESSAGE = "Sólo se pueden editar MEMORY.md, AGENTS.md, topics/*.md y .agents/skills/*/SKILL.md.";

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

    // The token is the Observador's own Store value; it is not shared with Bots or another
    // plugin. A host that refuses the Store keeps it in memory for this window.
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

    let disposed = false;
    const state = {
        loading: false,
        data: null,
        error: null,
        overview: null,
        overviewError: null,
        overviewUnsupported: false,
        actionError: null,
        notice: "",
        busy: null,
        // Per-session manual review requests: { [sessionId]: {status, code?, message?} }.
        // "sending" while the POST is in flight, "sent" once the server accepted it, "error"
        // otherwise. Local UI only: never persisted, cleared by the next completed Actualizar.
        reviewRequests: {},
        lastRefreshAt: 0,
        tokenConfigured: false,
    };
    let ticket = 0;
    // Bumped when the data is dropped or the window goes away; a late review answer from an
    // older epoch is discarded. Refresh does not bump it, so Actualizar never cancels a review.
    let epoch = 0;
    let owner = readToken();
    restoreCache();

    // Token and snapshot share one Store record, so token replacement drops
    // the old snapshot atomically. Never persist request or transient UI state.
    function restoreCache() {
        const saved = readSettings();
        if (!owner || !durable || typeof saved.dashboard !== "string" || saved.dashboard.length > MAX_CACHE_CHARS) return;
        try {
            const cache = JSON.parse(saved.dashboard);
            if (cache.version !== 1 || !Number.isSafeInteger(cache.at) || cache.at <= 0) return;
            const activity = activityModel.parseActivity(cache.activity);
            const overview = overviewModel.parseOverview(cache.overview);
            if (!activity.ok || !overview.ok) return;
            state.data = activity.value;
            state.overview = overview.value;
            state.cached = true;
            state.lastRefreshAt = cache.at;
        } catch (_) { /* corrupt cache: never break navigation */ }
    }

    function persist(token, remove) {
        if (!durable || token !== readToken()) return;
        try {
            const next = { ...readSettings() };
            if (remove) delete next.dashboard;
            else next.dashboard = JSON.stringify({version: 1, at: state.lastRefreshAt,
                activity: state.data, overview: state.overview});
            if (!remove && next.dashboard.length > MAX_CACHE_CHARS) throw new Error("cache_limit");
            settings.Set(next);
            if (readSettings().dashboard !== next.dashboard) throw new Error("store");
        } catch (_) {
            state.overviewError = safeError("cache", "No se pudo guardar la caché local. Los datos nuevos quedan en esta ventana.");
        }
    }

    // A window that goes away must not receive a late refresh or action signal.
    try {
        if (ctx.Disposing && typeof ctx.Disposing.Connect === "function") {
            ctx.Disposing.Connect(() => {
                ticket += 1;
                epoch += 1;
                disposed = true;
                state.loading = false;
                state.busy = null;
            });
        }
    } catch (_) { /* older host: the page simply stops receiving updates */ }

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
        const current = readToken();
        if (current !== owner) {
            owner = current;
            resetData();
            restoreCache();
        }
        state.tokenConfigured = current !== "";
        return state.tokenConfigured;
    }

    /** Require explicit management permission. */
    function readOnly() {
        const automation = state.overview && state.overview.automation;
        return state.tokenConfigured && transportAvailable() && !(automation && automation.canManage === true);
    }

    function safeError(code, message) {
        return { code, message: String(message) };
    }

    function setError(code, message) {
        state.error = safeError(code, message);
    }

    function failAction(code, message) {
        state.actionError = safeError(code, message);
        state.notice = "";
        fire();
        return false;
    }

    function getHttp() {
        return getService(ctx, "Http");
    }

    function transportAvailable() {
        return activityClient.transportAvailable(getHttp());
    }

    function snapshot() {
        if (signal && typeof signal.Version === "function") signal.Version();
        configured();
        return {
            filePreview: state.filePreview || null,
            loading: state.loading,
            data: state.data,
            error: state.error,
            overview: state.overview,
            overviewError: state.overviewError,
            overviewUnsupported: state.overviewUnsupported,
            actionError: state.actionError,
            notice: state.notice,
            busy: state.busy,
            reviewRequests: copyRequests(),
            readOnly: readOnly(),
            readOnlyMessage: READ_ONLY_MESSAGE,
            cached: state.cached === true,
            lastRefreshAt: state.lastRefreshAt,
            tokenConfigured: state.tokenConfigured,
            transportAvailable: transportAvailable(),
            storeDurable: durable,
            now: Date.now(),
        };
    }

    function copyRequests() {
        const out = {};
        for (const [id, request] of Object.entries(state.reviewRequests)) out[id] = { ...request };
        return out;
    }

    function setRequest(sessionId, value) {
        const next = { ...state.reviewRequests };
        if (value) next[sessionId] = value;
        else delete next[sessionId];
        state.reviewRequests = next;
    }

    /** After a completed Actualizar the snapshot speaks for itself; keep only requests in flight. */
    function pruneRequests() {
        const next = {};
        for (const [id, request] of Object.entries(state.reviewRequests)) {
            if (request.status === "sending") next[id] = request;
        }
        state.reviewRequests = next;
    }

    function resetData() {
        state.filePreview = null;
        ticket += 1;
        epoch += 1;
        state.reviewRequests = {};
        state.loading = false;
        state.data = null;
        state.error = null;
        state.overview = null;
        state.overviewError = null;
        state.overviewUnsupported = false;
        state.actionError = null;
        state.notice = "";
        state.busy = null;
        state.cached = false;
        state.lastRefreshAt = 0;
    }

    function saveToken(value) {
        const token = typeof value === "string" ? value.trim() : "";
        if (token === "") {
            setError("missing_token", "Escribí el token del servidor de Observer antes de guardar.");
            fire();
            return false;
        }
        if (!activityClient.validToken(token)) {
            setError("config", "El token tiene caracteres no válidos.");
            fire();
            return false;
        }
        const current = readSettings();
        const previous = readToken();
        const next = { ...current, token };
        if (previous !== token) delete next.dashboard;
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
        if (previous !== token) view.reset();
        state.error = null;
        configured();
        fire();
        return true;
    }

    function clearToken() {
        const current = readSettings();
        try {
            const next = { ...current, token: "" };
            delete next.dashboard;
            settings.Set(next);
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
        view.reset();
        resetData();
        configured();
        fire();
        return true;
    }

    function applyActivity(result) {
        if (result.ok) {
            state.data = result.value;
            state.error = null;
            return true;
        }
        state.error = result.error || { code: "unknown", message: "Error desconocido." };
        return false;
    }

    function applyOverview(result) {
        if (result.ok) {
            state.overview = result.value;
            state.overviewError = null;
            state.overviewUnsupported = false;
            return true;
        }
        if (result.error && result.error.code === "unsupported") {
            state.overview = null;
            state.overviewError = null;
            state.overviewUnsupported = true;
            return false;
        }
        state.overviewError = result.error || { code: "unknown", message: "Error desconocido." };
        state.overviewUnsupported = false;
        return false;
    }

    async function refresh() {
        if (disposed) return false;
        if (state.loading || state.busy) return false;
        configured();
        if (!state.tokenConfigured) {
            setError("missing_token", "Falta el token del servidor de Observer. Configuralo en Ajustes → Observador.");
            fire();
            return false;
        }
        if (!transportAvailable()) {
            setError("transport", "Este build de Rune no ofrece el servicio Http; no se puede consultar el servidor de Observer.");
            fire();
            return false;
        }
        state.filePreview = null;
        state.loading = true;
        state.error = null;
        state.overviewError = null;
        state.actionError = null;
        state.notice = "";
        fire();
        const current = ++ticket;
        const token = readToken();
        let activity, overview;
        try {
            const results = await Promise.all([
                activityClient.fetchActivity(getHttp(), { token }),
                overviewClient.fetchOverview(getHttp(), { token }),
            ]);
            activity = results[0];
            overview = results[1];
        } catch (_) {
            activity = {
                ok: false,
                error: { code: "network", message: "No se pudo conectar con el servidor de Observer. Verificá la URL configurada y la red privada." },
            };
            overview = activity;
        }
        if (current !== ticket || disposed) return false;
        state.loading = false;
        if (readToken() !== token) { configured(); fire(); return false; }
        if (activity.error?.code === "unauthorized" || overview.error?.code === "unauthorized") {
            view.reset();
            resetData();
            persist(token, true);
            state.error = activity.error || overview.error;
            state.overviewError = overview.error || activity.error;
            fire();
            return false;
        }
        const activityOk = applyActivity(activity);
        const overviewOk = applyOverview(overview);
        if (activityOk || overviewOk) pruneRequests();
        if (activityOk && overviewOk) {
            state.cached = false;
            state.lastRefreshAt = Date.now();
            persist(token, false);
        } else if (!state.lastRefreshAt && (activityOk || overviewOk)) state.lastRefreshAt = Date.now();
        configured();
        fire();
        // Keep the original contract of the activity page: its refresh succeeded or not.
        return activityOk;
    }

    function findReview(id) {
        const reviews = state.overview && Array.isArray(state.overview.reviews) ? state.overview.reviews : [];
        return reviews.find((review) => review.id === id) || null;
    }

    function findHistory(id) {
        const history = state.overview && Array.isArray(state.overview.history) ? state.overview.history : [];
        return history.find((entry) => entry.id === id) || null;
    }

    function findGroup(agentId, key) {
        const groups = state.overview && Array.isArray(state.overview.groups) ? state.overview.groups : [];
        return groups.find((group) => group.agentId === agentId && group.key === key) || null;
    }

    /** Only existing inventoried files explicitly marked editable:true inside the allowlist. */
    function findEditableFile(agentId, path) {
        const agents = state.overview && Array.isArray(state.overview.agents) ? state.overview.agents : [];
        const matches = overviewModel.editableFilesFor(agents, agentId);
        return matches.find((file) => file.path === path && overviewModel.isEditablePath(file.path)) || null;
    }

    function openFile(agentId, path, hash) {
        configured();
        const file = state.overview?.agents.find(a => a.id === agentId)?.files.find(f => f.path === path);
        if (!file || file.hash !== hash || !state.overview?.automation?.canManage || readOnly()) return false;
        if (state.filePreview?.agentId === agentId && state.filePreview.path === path) {
            state.filePreview = null;
            fire();
            return true;
        }
        return runAction("file:" + agentId + ":" + path, () =>
            overviewClient.fetchFile(getHttp(), { token: readToken(), agentId, path, hash }), "");
    }

    async function runAction(key, request, successMessage) {
        if (disposed) return false;
        if (readOnly()) return failAction("read_only", READ_ONLY_MESSAGE);
        if (state.loading || state.busy) return false;
        configured();
        if (!state.tokenConfigured) {
            return failAction("missing_token", "Configurá el token en Ajustes → Observador.");
        }
        if (!transportAvailable()) {
            return failAction("transport", "Este build de Rune no ofrece el servicio Http; no se puede consultar el servidor de Observer.");
        }
        state.filePreview = null;
        state.busy = key;
        state.actionError = null;
        state.notice = "";
        fire();
        const current = ticket;
        const actionToken = readToken();
        let result;
        try {
            result = await request();
        } catch (_) {
            result = {
                ok: false,
                error: { code: "network", message: "No se pudo conectar con el servidor de Observer. Verificá la URL configurada y la red privada." },
            };
        }
        if (disposed || state.busy !== key || current !== ticket) return false;
        if (actionToken !== readToken()) { configured(); fire(); return false; }
        const decision = /^(approve|reject):/.test(key);
        if (decision && (result.ok || ["not_proposed", "conflict"].includes(result.error?.code))) {
            // Never retry a mutation. Invalidate the old snapshot even if the follow-up GET fails.
            state.busy = null;
            state.overview = null;
            persist(actionToken, true);
            await refresh();
            if (disposed || (ticket !== current && ticket !== current + 1) || actionToken !== readToken()) return result.ok;
            if (result.ok) state.notice = successMessage;
            else if (result.error.code === "not_proposed" && state.overview)
                state.notice = "La propuesta ya estaba resuelta. Lista actualizada sin repetir la operación.";
            else state.actionError = result.error;
            fire();
            return result.ok;
        }
        if (!result.ok) {
            if (result.error?.code === "unauthorized") {
                view.reset();
                resetData();
                persist(actionToken, true);
            }
            state.busy = null;
            state.actionError = result.error || { code: "unknown", message: "Error desconocido." };
            fire();
            return false;
        }
        state.busy = null;
        state.actionError = null;
        if (key.startsWith("file:")) {
            state.filePreview = result.value;
            fire();
            return true;
        }
        state.notice = successMessage + " Pulsá Actualizar para ver el resultado.";
        fire();
        return true;
    }

    /**
     * Manual review for one session. It does not use the global busy lock: navigation, other
     * rows and Actualizar stay available. The row shows "sending" while the POST is in flight
     * and then only what the server confirmed (request accepted or failed); it never claims
     * the analysis finished and never polls. Actualizar brings the result.
     */
    async function triggerReview(sessionId) {
        if (disposed) return false;
        if (readOnly()) return failAction("read_only", READ_ONLY_MESSAGE);
        configured();
        if (!state.tokenConfigured) {
            return failAction("missing_token", "Configurá el token en Ajustes → Observador.");
        }
        if (!transportAvailable()) {
            return failAction("transport", "Este build de Rune no ofrece el servicio Http; no se puede consultar el servidor de Observer.");
        }
        if (typeof sessionId !== "string" || sessionId === "") return failAction("config", "La sesión no es válida.");
        if (state.reviewRequests[sessionId]?.status === "sending") return false;
        const token = readToken();
        const at = epoch;
        setRequest(sessionId, { status: "sending" });
        fire();
        let result;
        try {
            result = await overviewClient.triggerReview(getHttp(), { token, sessionId });
        } catch (_) {
            result = {
                ok: false,
                error: { code: "network", message: "No se pudo conectar con el servidor de Observer. Verificá la URL configurada y la red privada." },
            };
        }
        if (disposed || at !== epoch) return false;
        if (token !== readToken()) { configured(); fire(); return false; }
        if (!result || !result.ok) {
            const failure = result?.error || { code: "unknown", message: "Error desconocido." };
            if (failure.code === "unauthorized") {
                view.reset();
                resetData();
                persist(token, true);
                state.actionError = failure;
                fire();
                return false;
            }
            setRequest(sessionId, { status: "error", code: String(failure.code || "unknown"), message: String(failure.message || "") });
            fire();
            return false;
        }
        setRequest(sessionId, { status: "sent" });
        fire();
        return true;
    }

    function proposeGroup(agentId, key, path, addition) {
        if (readOnly()) return failAction("read_only", READ_ONLY_MESSAGE);
        configured();
        if (!state.tokenConfigured) return failAction("missing_token", "Configurá el token en Ajustes → Observador.");
        if (!transportAvailable()) {
            return failAction("transport", "Este build de Rune no ofrece el servicio Http; no se puede consultar el servidor de Observer.");
        }
        if (typeof agentId !== "string" || typeof key !== "string" || !findGroup(agentId, key)) {
            return failAction("not_found", "No se encontró el grupo.");
        }
        if (typeof path !== "string" || !overviewModel.isEditablePath(path)) {
            return failAction("config", "El archivo destino debe ser MEMORY.md, AGENTS.md, topics/*.md o .agents/skills/*/SKILL.md.");
        }
        if (!findEditableFile(agentId, path)) {
            return failAction("config", "El archivo destino debe existir en el inventario del agente y estar marcado como editable.");
        }
        if (typeof addition !== "string" || addition.trim() === "" || addition.includes("\u0000")) {
            return failAction("config", "Escribí el texto de la adición sin caracteres nulos.");
        }
        if (addition.length > overviewModel.MAX_ADDITION) {
            return failAction("config", "La adición supera el límite de " + overviewModel.MAX_ADDITION + " caracteres.");
        }
        // Creates a proposed review only. It never applies the recommendation or edits a file;
        // the human must review, approve (and possibly edit) it afterwards.
        return runAction(
            "propose:" + agentId + ":" + key,
            () => overviewClient.proposeGroup(getHttp(), { token: readToken(), agentId, key, path, addition }),
            "Propuesta enviada.",
        );
    }

    function approveReview(id, after) {
        if (readOnly()) return failAction("read_only", READ_ONLY_MESSAGE);
        const review = findReview(id);
        if (!review) return failAction("not_found", "No se encontró la revisión.");
        if (!overviewModel.canAct(review.status)) return failAction("not_proposed", "La propuesta ya no está pendiente.");
        if (after !== undefined) {
            if (typeof after !== "string") return failAction("config", "El contenido editado debe ser texto.");
            if (!review.editable || !overviewModel.isEditablePath(review.path)) {
                return failAction("config", EDITABLE_PATHS_MESSAGE);
            }
            if (after.length > overviewModel.MAX_TEXT) {
                return failAction("config", "El contenido editado supera el límite permitido.");
            }
        }
        return runAction(
            "approve:" + id,
            () => overviewClient.approveReview(getHttp(), { token: readToken(), id, after }),
            after === undefined ? "Revisión aprobada." : "Revisión aprobada con cambios.",
        );
    }

    function rejectReview(id) {
        if (readOnly()) return failAction("read_only", READ_ONLY_MESSAGE);
        if (!findReview(id)) return failAction("not_found", "No se encontró la revisión.");
        if (!overviewModel.canAct(findReview(id).status)) return failAction("not_proposed", "La propuesta ya no está pendiente.");
        return runAction(
            "reject:" + id,
            () => overviewClient.rejectReview(getHttp(), { token: readToken(), id }),
            "Revisión rechazada.",
        );
    }

    function revertHistory(id) {
        if (readOnly()) return failAction("read_only", READ_ONLY_MESSAGE);
        const entry = findHistory(id);
        if (!entry) return failAction("not_found", "No se encontró la entrada del historial.");
        if (!overviewModel.isEditablePath(entry.path)) {
            return failAction("config", "Este archivo no se puede revertir desde el panel: " + EDITABLE_PATHS_MESSAGE);
        }
        if (typeof entry.before !== "string" || entry.before.trim() === "" ||
            typeof entry.after !== "string" || entry.after.trim() === "") {
            return failAction("config", "Este cambio no tiene contenido anterior y nuevo para revertir.");
        }
        if (!overviewModel.isRevertibleEntry(entry)) {
            return failAction("config", "Este cambio externo no se puede revertir desde el panel; sólo una aprobación o reversión anterior de Observer.");
        }
        return runAction(
            "revert:" + id,
            () => overviewClient.revertHistory(getHttp(), { token: readToken(), id }),
            "Cambio revertido.",
        );
    }

    const view = createObserverView(ctx, {
        onOpenFile: openFile,
        onRefresh: () => refresh(),
        onSaveToken: (value) => saveToken(value),
        onClearToken: () => clearToken(),
        onTriggerReview: (sessionId) => triggerReview(sessionId),
        onProposeGroup: (agentId, key, path, addition) => proposeGroup(agentId, key, path, addition),
        onApproveReview: (id, after) => approveReview(id, after),
        onRejectReview: (id) => rejectReview(id),
        onRevertHistory: (id) => revertHistory(id),
    });

    function openPanel() {
        layout?.OpenPanel?.(PANEL);
    }

    ctx.AddPanel({
        id: PANEL, title: "Observador", icon: "observer",
        launcher: true, width: 680,
        onClose: () => {
            state.filePreview = null;
            if (state.busy?.startsWith("file:")) {
                ticket++;
                state.busy = null;
            }
            view.reset();
        },
        render: (target, props) => view.render(target, props || {}, snapshot()),
    });

    if (typeof ctx.AddCommand === "function") {
        ctx.AddCommand({
            id: "observer",
            title: "Abrir Observador",
            slash: { name: "observador" },
            run: openPanel,
        });
    }
    if (typeof ctx.AddSettingsPage === "function") {
        ctx.AddSettingsPage({
            id: "observer",
            title: "Observador",
            description: "Conexión y token del Observador",
            icon: "observer",
            entries: [{ id: "obs-config", title: "Conexión" }],
            render: target => view.settings(target, snapshot()),
        });
    }

    return {
        refresh,
        openFile,
        saveToken,
        clearToken,
        triggerReview,
        proposeGroup,
        approveReview,
        rejectReview,
        revertHistory,
        state: snapshot,
        tokenConfigured: () => {
            configured();
            return state.tokenConfigured;
        },
        transportAvailable,
        storeDurable: () => durable,
        limits: {
            sessions: 100,
            agents: overviewModel.MAX_AGENTS,
            files: overviewModel.MAX_FILES,
            reviews: overviewModel.MAX_REVIEWS,
            groups: overviewModel.MAX_GROUPS,
            history: overviewModel.MAX_HISTORY,
            text: overviewModel.MAX_TEXT,
        },
    };
};

module.exports.PANEL = PANEL;
module.exports.STORE = STORE;
module.exports.DEFAULT_SETTINGS = DEFAULT_SETTINGS;

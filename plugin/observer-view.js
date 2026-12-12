// UI for the Observador panel. It is a plain Rune panel: no browser, no timers and no
// automatic polling. Every fetch is started by the Actualizar button (or Reintentar).
//
// The view only receives aggregate data and session identifiers. It never receives the
// backend token, a message, a title or a tool name, so it cannot render them.
"use strict";

const ui = require("@opencode/ui");
const model = require("./activity-model");
const theme = require("./observer-theme");

const compactBreakpoint = 560;
const headerHeight = 52;

function safeErrorMessage(value) {
    const text = typeof value === "string" && value.trim() !== "" ? value.trim() : "Error desconocido.";
    return text.replace(/Bearer\s+[^\s]+/gi, "Bearer [redactado]");
}

function createObserverView(ctx, actions) {
    const callbacks = actions && typeof actions === "object" ? actions : {};
    let tokenEditor = null;
    try {
        tokenEditor = ctx.CreateEditor("");
    } catch (_) {
        tokenEditor = null;
    }
    let signal = null;
    try {
        signal = typeof ctx.CreateSignal === "function" ? ctx.CreateSignal() : null;
    } catch (_) {
        signal = null;
    }
    const scheme = theme.watch(ctx, () => {
        if (signal && typeof signal.Fire === "function") signal.Fire();
    });

    function invoke(name, ...args) {
        const fn = callbacks[name];
        if (typeof fn !== "function") return undefined;
        try {
            return fn(...args);
        } catch (_) {
            return undefined;
        }
    }

    function editorText() {
        try {
            return tokenEditor && typeof tokenEditor.Text === "function" ? tokenEditor.Text() : "";
        } catch (_) {
            return "";
        }
    }
    function clearEditor() {
        try {
            if (tokenEditor && typeof tokenEditor.SetText === "function") tokenEditor.SetText("");
        } catch (_) { /* an editor released by the host has nothing to clear */ }
    }
    function saveToken() {
        if (invoke("onSaveToken", editorText()) === true) clearEditor();
    }

    function reset() {
        clearEditor();
    }

    function render(view, props, input) {
        const state = input && typeof input === "object" ? input : {};
        const w = Math.max(1, Math.floor(props && Number.isFinite(props.width) ? props.width : 1));
        const h = Math.max(1, Math.floor(props && Number.isFinite(props.height) ? props.height : 1));
        const dark = scheme.dark(view);
        const C = theme.pick(theme.chrome, dark);
        const hex = (value) => (typeof ui.hex === "function" ? ui.hex(value) : value);
        const ink = hex(C.ink);
        const muted = hex(C.muted);
        const faint = hex(C.faint);
        const compact = w < compactBreakpoint;

        const txt = (value, size, color, extra) => ui.text(String(value), { size: size || 12, color: color || ink, ...(extra || {}) });
        const button = (key, label, help, onPress, options) => {
            const extra = options || {};
            const propsForButton = {
                key, text: label, label: help || label, help: help || label, size: "small",
                ...extra,
            };
            if (!extra.disabled && typeof onPress === "function") {
                propsForButton.onPress = onPress;
            }
            return ui.button(propsForButton);
        };

        const data = state.data && typeof state.data === "object" ? state.data : null;
        const error = state.error && typeof state.error === "object" ? state.error : null;
        const loading = state.loading === true;
        const configured = state.tokenConfigured === true;
        const configOpen = state.configOpen === true || !configured;
        const transport = state.transportAvailable !== false;
        const durable = state.storeDurable !== false;
        const lastRefreshAt = Number.isFinite(state.lastRefreshAt) ? state.lastRefreshAt : 0;
        const now = Number.isFinite(state.now) ? state.now : Date.now();
        const sessions = data && Array.isArray(data.sessions) ? data.sessions : [];
        const totals = data && data.totals && typeof data.totals === "object" ? data.totals : null;

        function subtitle() {
            if (!transport) return "Transporte HTTP no disponible";
            if (!configured) return "Token sin configurar";
            if (loading) return "Consultando el backend local…";
            if (error) return "La última consulta falló";
            if (data) return "Actualizado " + model.relativeTime(lastRefreshAt || 0, now);
            return "Sin datos cargados";
        }

        const heading = ui.col({ grow: 1, shrink: true, minW: 0, gap: 1 }, [
            txt("Observador", 16, ink, { weight: "semibold", truncate: true }),
            txt(subtitle(), 11, error ? hex(C.error) : muted, { truncate: true }),
        ]);
        const refresh = button(
            "obs-refresh",
            loading ? "Actualizando…" : "Actualizar",
            loading ? "Esperando la respuesta del backend" : "Consultar el backend local ahora; no hay refresco automático",
            () => invoke("onRefresh"),
            { variant: "primary", disabled: loading || !transport || typeof callbacks.onRefresh !== "function", loading },
        );
        // With no token the configuration is forced open, so a "hide" button would do nothing.
        const configToggle = configured
            ? button(
                "obs-config-toggle",
                configOpen ? "Ocultar token" : "Configurar token",
                configOpen ? "Cerrar la configuración del token" : "Configurar el token del backend local",
                () => invoke("onToggleConfig"),
                { variant: "ghost", disabled: typeof callbacks.onToggleConfig !== "function" },
            )
            : null;
        const rightChildren = configToggle ? [configToggle, refresh] : [refresh];
        const right = compact ? null : ui.row({ gap: 6, align: "center", shrink: false }, rightChildren);
        const header = compact
            ? ui.col({ gap: 0, fill: hex(C.bar) }, [
                ui.row({ h: 44, px: 10, gap: 6, align: "center" }, configToggle ? [heading, configToggle] : [heading]),
                ui.row({ h: 38, px: 10, gap: 6, align: "center" }, [refresh]),
            ])
            : ui.row({ h: headerHeight, px: 12, gap: 8, align: "center", fill: hex(C.bar) }, [heading, right]);

        const content = [];

        if (configOpen) {
            const statusColor = configured ? hex(C.success) : hex(C.warning);
            const status = ui.row({ gap: 6, align: "center" }, [
                ui.box({ w: 7, h: 7, radius: 4, fill: statusColor }, []),
                txt(configured ? "Token configurado" : "Token sin configurar", 12, statusColor, { weight: "medium" }),
            ]);
            const field = tokenEditor
                ? ui.field({
                    key: "obs-token", editor: tokenEditor, secure: true, w: "full", size: "small",
                    label: "Token del backend", placeholder: "Pegá el token y guardá",
                    onSubmit: saveToken,
                })
                : txt("Este build no ofrece un editor de texto para configurar el token.", 11, hex(C.error));
            const save = button("obs-save-token", "Guardar token", "Guardar el token en la configuración local del plugin", saveToken,
                { variant: "primary", disabled: !tokenEditor || typeof callbacks.onSaveToken !== "function" });
            const clear = button("obs-clear-token", "Quitar", "Quitar el token guardado", () => {
                if (invoke("onClearToken") === true) clearEditor();
            }, { variant: "ghost", disabled: !configured || typeof callbacks.onClearToken !== "function" });
            const notes = [
                txt("Se envía como Bearer a http://127.0.0.1:8790/v1/activity.", 10, faint),
                txt("El plugin no lo muestra ni lo registra.", 10, faint),
            ];
            if (!durable) notes.push(txt("Este build no ofrece Store: el token dura solo esta ventana.", 10, hex(C.warning)));
            if (!transport) notes.push(txt("Este build no ofrece Http.FetchAsync: no hay transporte al backend.", 10, hex(C.error)));
            content.push(ui.col({
                key: "obs-config", pad: 12, gap: 8, fill: hex(C.card), border: hex(C.rim), radius: 12,
            }, [status, field, ui.row({ gap: 6, pt: 2 }, [save, clear]), ...notes]));
        }

        if (error) {
            const retry = button("obs-retry", "Reintentar", "Volver a consultar el backend local", () => invoke("onRefresh"), {
                variant: "primary", disabled: loading || !transport || typeof callbacks.onRefresh !== "function",
            });
            content.push(ui.col({
                key: "obs-error", pad: 10, gap: 6,
                fill: hex(C.errorBg), border: hex(C.error), radius: 10,
            }, [
                txt("No se pudo actualizar", 12, hex(C.error), { weight: "semibold", role: "alert" }),
                txt(safeErrorMessage(error.message), 12, hex(C.error)),
                ...(data ? [txt("Se muestran los últimos datos correctos.", 10, hex(C.error))] : []),
                ...(transport ? [ui.row({ gap: 6, pt: 2 }, [retry])] : []),
            ]));
        }

        if (data && totals) {
            const metric = (key, label, value, tone) => ui.col({
                key: "obs-metric-" + key, grow: 1, minW: 104, gap: 2, pad: 10,
                fill: hex(C.card), border: hex(tone || C.rim), radius: 10,
            }, [
                txt(label.toUpperCase(), 9, faint, { weight: "semibold" }),
                txt(value, 22, tone || ink, { weight: "semibold" }),
            ]);
            const cards = [
                metric("sessions", "Sesiones", totals.sessions),
                metric("messages", "Mensajes", totals.messages),
                metric("tools", "Herramientas", totals.tools),
                metric("errors", "Errores", totals.errors, totals.errors > 0 ? C.error : null),
                metric("pending", "Pendientes", data.pending, data.pending > 0 ? C.warning : null),
            ];
            if (compact) {
                content.push(ui.col({ gap: 6 }, [
                    ui.row({ gap: 6 }, [cards[0], cards[1]]),
                    ui.row({ gap: 6 }, [cards[2], cards[3]]),
                    ui.row({ gap: 6 }, [cards[4]]),
                ]));
            } else {
                content.push(ui.row({ gap: 6, wrap: true }, cards));
            }
            content.push(txt("Pendientes = sesiones que alcanzaron 10 mensajes sin revisar.", 10, faint));
            content.push(txt("Lo calcula el backend.", 10, faint));

            if (sessions.length === 0) {
                content.push(ui.col({
                    key: "obs-empty", pad: 16, gap: 6, fill: hex(C.card), border: hex(C.rim), radius: 12,
                }, [
                    txt("Sin actividad todavía", 16, ink, { weight: "semibold" }),
                    txt("El backend respondió sin sesiones en el último refresco.", 12, muted),
                ]));
            } else {
                content.push(ui.row({ gap: 6, align: "center" }, [
                    txt("Sesiones (últimas 100)", 13, ink, { weight: "semibold" }),
                    txt(String(sessions.length), 10, faint),
                ]));
                const rows = sessions.map((session, index) => {
                    const stats = session.messages + " msg · " + session.tools + " tools · " + session.errors + " err";
                    return ui.row({
                        key: "obs-session-" + index, px: 10, py: 8, gap: 8, align: "center",
                        fill: hex(index % 2 === 0 ? C.card : C.rowAlt),
                    }, [
                        ui.col({ grow: 1, shrink: true, minW: 0, gap: 1 }, [
                            txt(session.id, 12, ink, { weight: "medium", truncate: true }),
                            txt(model.relativeTime(session.updatedAt, now), 10, faint, { truncate: true }),
                        ]),
                        txt(stats, 10, session.errors > 0 ? hex(C.error) : muted, { shrink: false }),
                    ]);
                });
                content.push(ui.col({
                    key: "obs-sessions", gap: 0, fill: hex(C.card), border: hex(C.rim), radius: 10, clip: true,
                }, rows));
            }
        } else if (!error) {
            const title = loading ? "Consultando el backend local…" : "Sin datos cargados";
            const explanation = loading
                ? "Esperá la respuesta; el panel no consulta solo."
                : !transport
                    ? "Este build de Rune no ofrece Http.FetchAsync; el adaptador no tiene transporte al backend."
                    : !configured
                        ? "Configurá el token del backend y después pulsá Actualizar."
                        : "Pulsá Actualizar para consultar el backend local.";
            content.push(ui.col({
                key: loading ? "obs-loading" : "obs-idle", pad: 16, gap: 6,
                fill: hex(C.card), border: hex(transport ? C.rim : C.error), radius: 12,
            }, [
                txt(title, 16, ink, { weight: "semibold" }),
                txt(explanation, 12, transport ? muted : hex(C.error)),
            ]));
        }

        content.push(txt("Solo agregados; sin mensajes, títulos ni contenido.", 10, faint));

        return ui.col({ w, h, clip: true, fill: hex(C.paper) }, [
            header,
            ui.box({ h: 1, fill: hex(C.rim) }, []),
            ui.col({ w, grow: 1, px: 12, py: 12, gap: 10, scrollY: true, fill: hex(C.paper) }, content),
        ]);
    }

    return { render, reset };
}

module.exports = { createObserverView };

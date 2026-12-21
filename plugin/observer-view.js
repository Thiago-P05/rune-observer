// Native UI for Observador.
//
// Rune owns the panel frame. Only the active tab scrolls. Settings holds the token.
// The look follows the installed Bots plugin: quiet list rows with a round avatar, a strong
// name and a weak status line; chevrons fold details; one primary action per screen.
// Group proposals are management-only and never apply a recommendation without review.
"use strict";

const ui = require("@opencode/ui");
const model = require("./activity-model");
const overviewModel = require("./overview-model");
const activityClient = require("./activity-client");
const diff = require("./observer-diff");
const faces = require("./bot-faces");
const theme = require("./observer-theme");

const compactBreakpoint = 560;
const headerHeight = 56;
const previewChars = 1600;
const READ_ONLY_DEFAULT = "Solo lectura. Para gestionar propuestas usá el token de gestión en Ajustes → Observador";

function safeErrorMessage(value) {
    const text = typeof value === "string" && value.trim() !== "" ? value.trim() : "Error desconocido.";
    return text.replace(/Bearer\s+[^\s]+/gi, "Bearer [redactado]");
}

/** Spanish, safe text for an error object. Model format errors carry an English field path. */
function errorText(error) {
    if (!error || typeof error !== "object") return "Error desconocido.";
    const message = safeErrorMessage(error.message);
    if (error.code === "format") {
        const field = /^([A-Za-z0-9_.[\]]+):\s/.exec(message);
        if (field) return "El servidor devolvió un formato inesperado en «" + field[1] + "».";
    }
    return message;
}

function plural(count, one, many) {
    return count + " " + (count === 1 ? one : many);
}

function agentLabel(raw) {
    const name = (typeof raw === "string" ? raw : "").replace(/^bot-/i, "");
    return name ? name[0].toUpperCase() + name.slice(1) : "";
}

function triggerLabel(value) {
    const text = typeof value === "string" ? value.trim().toLowerCase() : "";
    if (text === "" || text === "manual") return "Manual";
    if (["auto", "automatic", "automatico", "automático", "automatica", "automática", "schedule", "scheduled", "cron"].includes(text)) {
        return "Automática";
    }
    if (text === "threshold" || text === "umbral") return "Por umbral";
    if (text === "diagnosis" || text === "diagnóstico" || text === "diagnostico") return "Diagnóstico";
    return value;
}

function automationModeText(mode) {
    if (mode === "local") return "Modo local: reglas explícitas, sin IA.";
    if (mode === "model") return "Modo modelo: IA habilitada.";
    return "Modo no informado.";
}

/** Human warning shown before writing an allowed file. Never chooses a path by itself. */
function pathImpactWarning(path) {
    if (path === "MEMORY.md") return "Se modificará la memoria del agente.";
    if (path === "AGENTS.md") return "Se modificarán las instrucciones del agente; puede cambiar su comportamiento.";
    if (typeof path === "string" && path.startsWith("topics/")) return "Se modificará un tema de conocimiento del agente.";
    if (typeof path === "string" && path.startsWith(".agents/skills/")) return "Se modificará una skill del agente; puede cambiar su comportamiento.";
    return "Se modificará un archivo del agente.";
}

const REVERTIBLE_PATHS_TEXT = "sólo MEMORY.md, AGENTS.md, topics/*.md y .agents/skills/*/SKILL.md con contenido anterior y nuevo";

function createObserverView(ctx, actions) {
    const callbacks = actions && typeof actions === "object" ? actions : {};
    const editors = [];
    function makeEditor() {
        try {
            const editor = ctx.CreateEditor("");
            editors.push(editor);
            return editor;
        } catch (_) {
            return null;
        }
    }
    const tokenEditor = makeEditor();
    const reviewEditor = makeEditor();
    const proposalEditor = makeEditor();

    let signal = null;
    try {
        signal = typeof ctx.CreateSignal === "function" ? ctx.CreateSignal() : null;
    } catch (_) {
        signal = null;
    }
    const scheme = theme.watch(ctx, () => {
        if (signal && typeof signal.Fire === "function") signal.Fire();
    });

    // Local navigation state only: none of it is persisted and none of it opens a request.

    let tab = "summary";
    let expandedAgentId = null;
    let editingReviewId = null;
    const expandedReviews = new Set();
    const expandedHistory = new Set();
    const expandedText = new Set();
    let confirmRevert = null;
    let confirmApprove = null;
    let editingGroup = null;
    let proposalPath = null;
    let proposalError = "";

    function fireView() {
        if (signal && typeof signal.Fire === "function") signal.Fire();
    }

    function invoke(name, ...args) {
        const fn = callbacks[name];
        if (typeof fn !== "function") return undefined;
        try {
            return fn(...args);
        } catch (_) {
            return undefined;
        }
    }

    function readEditor(editor) {
        try {
            return editor && typeof editor.Text === "function" ? editor.Text() : "";
        } catch (_) {
            return "";
        }
    }
    function clearEditor(editor) {
        try {
            if (editor && typeof editor.SetText === "function") editor.SetText("");
        } catch (_) { /* an editor released by the host has nothing to clear */ }
    }
    function saveToken() {
        if (invoke("onSaveToken", readEditor(tokenEditor)) === true) clearEditor(tokenEditor);
    }

    function reset() {
        clearEditor(tokenEditor);
        clearEditor(reviewEditor);
        clearEditor(proposalEditor);

        tab = "summary";
        expandedAgentId = null;
        editingReviewId = null;
        expandedReviews.clear();
        expandedHistory.clear();
        expandedText.clear();
        confirmRevert = null;
        confirmApprove = null;
        editingGroup = null;
        proposalPath = null;
        proposalError = "";
    }

    function render(view, props, input, settingsOnly = false) {
        if (signal && typeof signal.Version === "function") signal.Version();
        const state = input && typeof input === "object" ? input : {};
        const width = Number.isFinite(props?.width)
            ? props.width
            : Number.isFinite(view?.width) ? view.width : "full";
        const w = width === "full" ? "full" : Math.max(1, Math.floor(width));
        const dark = scheme.dark(view);
        const C = theme.pick(theme.chrome, dark);
        const hex = (value) => (typeof ui.hex === "function" ? ui.hex(value) : value);
        const ink = hex(C.ink);
        const muted = hex(C.muted);
        const faint = hex(C.faint);
        const compact = typeof w === "number" && w < compactBreakpoint;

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
        // Icons are optional host features: a build without them shows a plain glyph.
        const glyphs = { "chevron-right": "›", "chevron-down": "⌄" };
        const icon = (name, size, color, key) => (typeof ui.icon === "function"
            ? ui.icon(name, { size: size || 12, color: color || muted, ...(key ? { key } : {}) })
            : txt(glyphs[name] || "•", size || 12, color || muted, key ? { key } : undefined));
        const divider = (key) => ui.box({ key, h: 1, fill: hex(C.rim) }, []);

        const data = state.data && typeof state.data === "object" ? state.data : null;
        const error = state.error && typeof state.error === "object" ? state.error : null;
        const overview = state.overview && typeof state.overview === "object" ? state.overview : null;
        const overviewError = state.overviewError && typeof state.overviewError === "object" ? state.overviewError : null;
        const overviewUnsupported = state.overviewUnsupported === true;
        const actionError = state.actionError && typeof state.actionError === "object" ? state.actionError : null;
        const notice = typeof state.notice === "string" ? state.notice : "";
        const busy = typeof state.busy === "string" && state.busy !== "" ? state.busy : "";
        const reviewRequests = state.reviewRequests && typeof state.reviewRequests === "object" ? state.reviewRequests : {};
        const loading = state.loading === true;
        const configured = state.tokenConfigured === true;
        const transport = state.transportAvailable !== false;
        const durable = state.storeDurable !== false;
        const lastRefreshAt = Number.isFinite(state.lastRefreshAt) ? state.lastRefreshAt : 0;
        const now = Number.isFinite(state.now) ? state.now : Date.now();
        const sessions = data && Array.isArray(data.sessions) ? data.sessions : [];

        const agents = overview && Array.isArray(overview.agents) ? overview.agents : [];
        const reviews = overview && Array.isArray(overview.reviews) ? overview.reviews : [];
        const history = overview && Array.isArray(overview.history) ? overview.history : [];
        const audits = overview && Array.isArray(overview.audits) ? overview.audits : [];
        const groups = overview && Array.isArray(overview.groups) ? overview.groups : [];
        const automation = overview && overview.automation && typeof overview.automation === "object" ? overview.automation : null;
        const readOnly = state.readOnly === true || !(automation && automation.canManage === true);
        const readOnlyMessage = typeof state.readOnlyMessage === "string" && state.readOnlyMessage !== ""
            ? state.readOnlyMessage
            : READ_ONLY_DEFAULT;
        const counts = overview && overview.counts && typeof overview.counts === "object" ? overview.counts : {
            agents: agents.length,
            files: agents.reduce((sum, agent) => sum + (Array.isArray(agent.files) ? agent.files.length : 0), 0),
            reviews: reviews.length,
            proposed: reviews.filter((review) => review.status === "proposed").length,
            history: history.length,
        };

        if (readOnly) {
            if (editingReviewId) {
                editingReviewId = null;
                clearEditor(reviewEditor);
            }
            confirmRevert = null;
            confirmApprove = null;
            if (editingGroup || proposalPath || proposalError) {
                editingGroup = null;
                proposalPath = null;
                proposalError = "";
                clearEditor(proposalEditor);
            }
        }

        function toneColor(tone) {
            if (tone === "success") return hex(C.success);
            if (tone === "warning") return hex(C.warning);
            if (tone === "error") return hex(C.error);
            if (tone === "accent") return hex(C.accent);
            return hex(C.muted);
        }
        function chip(key, label, color, help) {
            return ui.row({
                key, gap: 4, align: "center", px: 6, py: 2, radius: 6, fill: hex(C.chip), shrink: false,
                ...(help ? { help } : {}),
            }, [txt(label, 10, color || muted, { weight: "semibold", noWrap: true })]);
        }
        function statusBadge(status, key) {
            const tone = toneColor(overviewModel.statusTone(status));
            return ui.row({ key, gap: 5, align: "center", px: 6, py: 2, radius: 6, fill: hex(C.chip), shrink: false }, [
                ui.box({ w: 7, h: 7, radius: 4, fill: tone }, []),
                txt(overviewModel.statusLabel(status), 10, tone, { weight: "semibold", noWrap: true }),
            ]);
        }
        function dot(color) {
            return ui.box({ w: 8, h: 8, radius: 4, fill: color, shrink: false }, []);
        }
        function avatar(name, size) {
            const d = size || 30;
            const face = faces[String(name).toLowerCase().replace(/^bot-/, "")];
            if (typeof face === "string" && typeof ui.image === "function") return ui.image({ src: face, w: d, h: d, label: name });
            const initial = (String(name || "?").trim()[0] || "?").toUpperCase();
            return ui.row({
                w: d, h: d, radius: Math.round(d / 2), fill: hex(theme.avatarColor(name)),
                align: "center", justify: "center", shrink: false,
            }, [txt(initial, Math.round(d * 0.45), hex(C.avatarInk), { weight: "semibold" })]);
        }
        function agentStats(id) {
            const pending = reviews.filter(r => r.agentId === id && overviewModel.canAct(r.status)).length;
            const issues = groups.filter(g => g.agentId === id).length;
            const applied = reviews.filter(r => r.agentId === id && r.status === "applied").length;
            return [plural(pending, "pendiente", "pendientes"), ...(readOnly ? [] : [plural(issues, "grupo", "grupos")]), plural(applied, "aplicada", "aplicadas")].join(" · ");
        }
        function agentName(id) {
            const found = agents.find((agent) => agent.id === id);
            return found ? found.name : id;
        }
        function sectionHeader(key, title, detail) {
            return ui.row({ key, gap: 8, align: "center", pt: 4 }, [
                txt(title, 13, ink, { weight: "semibold" }),
                ...(detail ? [txt(detail, 11, faint, { truncate: true })] : []),
            ]);
        }
        function listCard(key, rows) {
            const children = [];
            rows.forEach((row, index) => {
                if (index > 0) children.push(divider(key + "-div-" + index));
                children.push(row);
            });
            return ui.col({ key, gap: 0, fill: hex(C.card), border: hex(C.rim), radius: 10, clip: true }, children);
        }
        function emptyCard(key, title, text, tone) {
            return ui.col({
                key, pad: 16, gap: 6, fill: hex(C.card), border: hex(tone || C.rim), radius: 12,
            }, [
                txt(title, 14, ink, { weight: "semibold" }),
                txt(text, 12, muted),
            ]);
        }
        function unsupportedCard(key, what) {
            return emptyCard(key, "No disponible en este VPS",
                "La versión instalada no expone /v1/overview; " + what + " queda fuera de esta pantalla.", C.warning);
        }
        function overviewMissingCard(key, what) {
            if (loading) return emptyCard(key, "Consultando…", "Esperá la respuesta del servidor.");
            if (overviewError) return emptyCard(key, "Sin datos de " + what, "Revisá el aviso de arriba y volvé a intentar.");
            if (!configured) return emptyCard(key, "Token sin configurar", "Configurá el token en Ajustes → Observador.");
            return emptyCard(key, "Sin datos cargados", "Pulsá Actualizar para consultar el servidor.");
        }
        function selectTab(id) {
            tab = id;
            confirmRevert = null;
            confirmApprove = null;
            editingReviewId = null;
            editingGroup = null;
            proposalPath = null;
            proposalError = "";
            expandedText.clear();
            clearEditor(reviewEditor);
            clearEditor(proposalEditor);
            fireView();
        }

        function detailRow(key, label, value, color) {
            const labelText = txt(label, 10, faint, { weight: "semibold", noWrap: true });
            const valueText = txt(value, 11, color || ink, { wrap: true });
            return compact
                ? ui.col({ key, gap: 1 }, [labelText, valueText])
                : ui.row({ key, gap: 10, align: "start" }, [ui.box({ w: 92, shrink: false }, [labelText]), ui.col({ grow: 1, minW: 0 }, [valueText])]);
        }
        function details(key, pairs) {
            return ui.col({ key, gap: 6, px: 10, py: 8, fill: hex(C.rowAlt), radius: 8 },
                pairs.filter(Boolean).map(([label, value, color], index) => detailRow(key + "-" + index, label, value, color)));
        }
        function textPanel(label, value, key, marks, removed) {
            const expanded = expandedText.has(key);
            const preview = overviewModel.previewText(value, previewChars);
            const contentText = expanded ? value : preview.text;
            const children = [
                ui.row({ gap: 6, align: "center" }, [
                    txt(label.toUpperCase(), 9, faint, { weight: "semibold" }),
                    txt(plural(value.length, "carácter", "caracteres"), 9, faint),
                ]),
                ...(marks?.length ? [changeMarks(marks, removed, key)] : []),
                txt(contentText === "" ? "(vacío)" : contentText, 11, contentText === "" ? faint : ink, { wrap: true }),
            ];
            if (preview.truncated) {
                children.push(button(key + "-more", expanded ? "Ver menos" : "Ver completo",
                    expanded ? "Contraer el contenido" : "Mostrar el contenido completo", () => {
                        if (expandedText.has(key)) expandedText.delete(key);
                        else expandedText.add(key);
                        fireView();
                    }, { variant: "ghost" }));
            }
            return ui.col({ key, minW: 0, gap: 4, pad: 8, fill: hex(C.chip), border: hex(C.rim), radius: 8 }, children);
        }
        function changeMarks(marks, removed, key) {
            const color = hex(removed ? C.error : C.success);
            const more = key + "-changes";
            const open = expandedText.has(more);
            const rows = marks.slice(0, open ? 100 : 6).map(({ line, text }) => {
                const visible = text.trim() ? text.replace(/\n$/, "") : text.replace(/ /g, "·").replace(/\n/g, "↵").replace(/\t/g, "⇥").replace(/\r/g, "␍");
                // Plain Rune text: underline the excerpt without altering the original document.
                const excerpt = overviewModel.previewText(visible, open ? 1600 : 320).text;
                const marked = Array.from(excerpt).map(c => /\s/.test(c) ? c : c + "\u0332").join("");
                return txt((removed ? "− " : "+ ") + "L" + line + "   " + marked, 12, color, { wrap: true, help: excerpt });
            });
            if (marks.length > 6 || marks.some(m => m.text.length > 320)) {
                rows.push(button(more, open ? "Ver menos cambios" : "Ampliar cambios", "Alternar extractos", () => {
                    if (open) expandedText.delete(more); else expandedText.add(more);
                    fireView();
                }, { variant: "ghost" }));
            }
            if (open && marks.length > 100) rows.push(txt("Primeros 100 fragmentos. Consultá el texto completo debajo.", 11, muted));
            return ui.col({ key: more + "-marks", gap: 4, py: 4 }, rows);
        }
        function beforeAfter(before, after, key) {
            const { left, right } = diff.changes(before, after);
            return ui.col({ key: key + "-texts", gap: 6 }, [
                textPanel("Antes", before, key + "-before", left, true),
                textPanel("Después", after, key + "-after", right, false),
            ]);
        }
        /** A Bots-style foldable row: the whole header is the button, the chevron shows its state. */
        function foldHeader(key, expanded, help, leading, title, subtitle, trailing, onToggle) {
            const body = ui.col({ grow: 1, shrink: true, minW: 0, gap: 2 }, [title, ...(subtitle ? [subtitle] : [])]);
            const children = [...leading, body];
            if (!compact) children.push(...trailing);
            children.push(icon(expanded ? "chevron-down" : "chevron-right", 12, faint));
            const header = ui.row({
                key, role: "button", label: help, help, onPress: onToggle, hover: "surface-hover",
                minH: 44, px: 10, py: 8, gap: 10, align: "center", radius: 8,
            }, children);
            if (!compact || trailing.length === 0) return header;
            return ui.col({ key: key + "-wrap", gap: 0 }, [
                header,
                ui.row({ key: key + "-chips", gap: 6, wrap: true, pl: 10, pb: 6 }, trailing),
            ]);
        }

        if (settingsOnly) {
            const statusColor = configured ? hex(C.success) : hex(C.warning);
            const status = ui.row({ gap: 8, align: "center" }, [
                dot(statusColor),
                txt(configured ? "Token configurado" : "Token sin configurar", 13, ink, { weight: "medium" }),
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
                if (invoke("onClearToken") === true) clearEditor(tokenEditor);
            }, { variant: "ghost", disabled: !configured || typeof callbacks.onClearToken !== "function" });
            const notes = [
                txt("Se envía como Bearer a " + activityClient.DEFAULT_BASE_URL + "/v1/activity.", 11, faint),
                txt("El mismo token se usa para el resumen, las revisiones y el historial.", 11, faint),
                txt("Para gestionar propuestas, el token de este mismo campo debe permitir gestión.", 11, faint),
                txt("El token es propio de Observador; no se comparte con Bots.", 11, faint),
            ];
            if (!durable) notes.push(txt("Este build no ofrece Store: el token dura solo esta ventana.", 11, hex(C.warning)));
            if (!transport) notes.push(txt("Este build no ofrece Http.FetchAsync: no hay transporte al backend.", 11, hex(C.error)));
            if (error && ["config", "store", "missing_token", "unauthorized"].includes(error.code)) {
                notes.push(txt(errorText(error), 12, hex(C.error)));
            }
            return ui.col({ gap: 14, pad: 16 }, [ui.col({
                key: "obs-config", pad: 14, gap: 10, fill: hex(C.card), border: hex(C.rim), radius: 12,
            }, [
                ui.col({ gap: 2 }, [
                    txt("Conexión", 14, ink, { weight: "semibold" }),
                    txt("Servidor privado de Observer configurado en el plugin.", 11, muted),
                ]),
                status, field, ui.row({ gap: 6, pt: 2 }, [save, clear]),
                divider("obs-config-div"),
                ui.col({ gap: 4 }, notes),
            ])]);
        }

        // ---- Header: one status line, one primary action ------------------------------------
        function headerStatus() {
            if (!transport) return ["Transporte HTTP no disponible", hex(C.error)];
            if (!configured) return ["Token sin configurar", hex(C.warning)];
            if (loading) return ["Consultando el servidor de Observer…", muted];
            if (error || overviewError || actionError) return ["La última operación falló", hex(C.error)];
            if (overviewUnsupported) return ["Actividad disponible · VPS sin fases nuevas", hex(C.warning)];
            if (state.cached) return ["Copia guardada · " + model.relativeTime(lastRefreshAt, now), muted];
            if (data || overview) return ["Actualizado " + model.relativeTime(lastRefreshAt || 0, now), hex(C.success)];
            return ["Sin datos cargados", faint];
        }
        const [statusText, statusColor] = headerStatus();
        const headingLines = [
            ui.row({ gap: 6, align: "center" }, [
                dot(statusColor),
                txt(statusText, 12, (error || overviewError || actionError) ? hex(C.error) : ink, { weight: "medium", truncate: true }),
            ]),
        ];
        if ((data || overview) && lastRefreshAt > 0) {
            headingLines.push(ui.row({ help: "Última consulta: " + model.exactTime(lastRefreshAt), minW: 0 }, [
                txt(state.cached || error || overviewError || !transport ? "Datos guardados · " + model.relativeTime(lastRefreshAt, now) : "Actualización manual",
                    10, faint, { truncate: true }),
            ]));
        } else if (configured && transport && !loading) {
            headingLines.push(txt("Pulsá Actualizar para traer los datos", 10, faint, { truncate: true }));
        }
        const heading = ui.col({ grow: 1, shrink: true, minW: 0, gap: 2 }, headingLines);
        const refresh = button(
            "obs-refresh",
            loading ? "Actualizando…" : "Actualizar",
            loading ? "Esperando la respuesta del servidor" : "Consultar actividad, agentes, revisiones e historial; no hay refresco automático",
            () => invoke("onRefresh"),
            { variant: "primary", icon: "refresh", disabled: loading || !!busy || !transport || typeof callbacks.onRefresh !== "function", loading },
        );
        const header = compact
            ? ui.col({ gap: 6, px: 12, pt: 10, pb: 8, fill: hex(C.bar) }, [heading, ui.row({ gap: 6, align: "center" }, [refresh])])
            : ui.row({ h: headerHeight, px: 12, gap: 10, align: "center", fill: hex(C.bar) }, [heading, refresh]);

        const tabs = [
            ["summary", "Resumen"],
            ["agents", "Agentes"],
            ["reviews", counts.proposed > 0 ? "Mejoras · " + counts.proposed : "Mejoras"],
            ["reports", "Informes"],
            ["history", "Historial"],
        ];
        const tabBar = ui.row({ gap: 4, wrap: true, px: 12, py: 8 }, tabs.map(([id, label]) => button(
            "obs-tab-" + id, label, "Ver " + label, () => selectTab(id), { variant: tab === id ? "primary" : "ghost" },
        )));

        const content = [];

        // ---- Global notices: errors stay prominent, success stays quiet ------------------------
        if (notice) {
            content.push(ui.row({
                key: "obs-notice", px: 10, py: 6, gap: 8, align: "center", fill: hex(C.chip), radius: 8,
            }, [dot(muted), txt(notice, 11, muted, { wrap: true })]));
        }
        if (actionError) {
            content.push(ui.col({
                key: "obs-action-error", pad: 10, gap: 4, fill: hex(C.errorBg), border: hex(C.error), radius: 10,
            }, [
                txt("La operación no se completó", 12, hex(C.error), { weight: "semibold", role: "alert" }),
                txt(errorText(actionError), 12, hex(C.error)),
            ]));
        }
        if (overviewUnsupported) {
            content.push(ui.col({
                key: "obs-vps-old", pad: 10, gap: 4, fill: hex(C.warningBg), border: hex(C.warning), radius: 10,
            }, [
                txt("VPS sin las fases nuevas", 12, hex(C.warning), { weight: "semibold" }),
                txt("GET /v1/overview no está disponible. La actividad sigue funcionando; agentes, revisiones e historial no.", 11, hex(C.warning)),
            ]));
        }
        if (readOnly) {
            content.push(ui.col({
                key: "obs-read-only", pad: 10, gap: 4, fill: hex(C.warningBg), border: hex(C.warning), radius: 10,
            }, [
                txt("Solo lectura", 12, hex(C.warning), { weight: "semibold", role: "alert" }),
                txt(readOnlyMessage, 11, hex(C.warning)),
            ]));
        }
        if (error) {
            const retry = button("obs-retry", "Reintentar", "Volver a consultar el servidor de Observer", () => invoke("onRefresh"), {
                variant: "primary", disabled: loading || !!busy || !transport || typeof callbacks.onRefresh !== "function",
            });
            content.push(ui.col({
                key: "obs-error", pad: 10, gap: 6,
                fill: hex(C.errorBg), border: hex(C.error), radius: 10,
            }, [
                txt("No se pudo actualizar la actividad", 12, hex(C.error), { weight: "semibold", role: "alert" }),
                txt(errorText(error), 12, hex(C.error)),
                ...(data ? [txt("Se muestran los últimos datos correctos.", 10, hex(C.error))] : []),
                ...(transport ? [ui.row({ gap: 6, pt: 2 }, [retry])] : []),
            ]));
        }
        if (overviewError) {
            const retry = button("obs-overview-retry", "Reintentar", "Volver a consultar agentes, revisiones e historial", () => invoke("onRefresh"), {
                variant: "primary", disabled: loading || !!busy || !transport || typeof callbacks.onRefresh !== "function",
            });
            content.push(ui.col({
                key: "obs-overview-error", pad: 10, gap: 6,
                fill: hex(C.errorBg), border: hex(C.error), radius: 10,
            }, [
                txt("No se pudo actualizar el resumen de agentes", 12, hex(C.error), { weight: "semibold", role: "alert" }),
                txt(errorText(overviewError), 12, hex(C.error)),
                ...(overview ? [txt("Se muestran los últimos datos de agentes.", 10, hex(C.error))] : []),
                ...(transport ? [ui.row({ gap: 6, pt: 2 }, [retry])] : []),
            ]));
        }

        // ---- Resumen --------------------------------------------------------------------------
        function automationCard() {
            const lines = [
                ui.row({ gap: 8, align: "center", wrap: true }, [
                    dot(hex(automation.enabled ? C.success : C.warning)),
                    txt(automation.enabled ? "Automatización activa" : "Automatización inactiva", 13, ink, { weight: "medium" }),
                ]),
                txt(automationModeText(automation.mode), 11, muted),
                txt("Memoria automática para preferencias explícitas: " +
                    (automation.autoMemory === true ? "activada" : "desactivada"), 11,
                    automation.autoMemory === true ? hex(C.success) : muted,
                    { key: "obs-automation-auto-memory" }),
                txt("Última corrida: " + model.relativeTime(automation.lastRunAt, now), 11, faint),
            ];
            if (automation.weekly) {
                const weekly = automation.weekly;
                if (weekly.nextAt) lines.push(txt("Próxima revisión semanal: " + new Date(weekly.nextAt).toISOString().slice(0, 16).replace("T", " ") + " UTC", 11, faint));
                if (weekly.lastAt) lines.push(txt("Última revisión semanal: " + model.relativeTime(weekly.lastAt, now), 11, faint));
                if (weekly.error) lines.push(txt("Error semanal: " + safeErrorMessage(weekly.error), 11, hex(C.error)));
            }
            if (automation.error) lines.push(txt("Error: " + safeErrorMessage(automation.error), 11, hex(C.error)));

            return ui.col({ key: "obs-automation", pad: 12, gap: 4, fill: hex(C.card), border: hex(C.rim), radius: 10 }, lines);
        }

        function latestSessionAction(agent, index) {
            if (readOnly || agent.id === "bot-observer" || !agent.id.startsWith("bot-")) return [];
            const session = sessions.filter(s => s.agent === agent.id).sort((a,b) => b.updatedAt - a.updatedAt)[0];
            if (!session) return [];
            const action = [];
                const request = reviewRequests[session.id] && typeof reviewRequests[session.id] === "object" ? reviewRequests[session.id] : null;
                const sending = request?.status === "sending";
                const disabled = sending || !configured || !transport || overviewUnsupported || typeof callbacks.onTriggerReview !== "function";
                const help = overviewUnsupported ? "El VPS no expone las fases nuevas"
                    : sending ? "Enviando el pedido al servidor; podés seguir navegando"
                        : "Pedir una revisión manual de esta sesión";
                action.push(button("obs-session-review-" + index,
                    sending ? "Enviando…" : request?.status === "error" ? "Reintentar" : "Revisar",
                    help, () => invoke("onTriggerReview", session.id),
                    { variant: "ghost", disabled, loading: sending }));
                if (request?.status === "sent") {
                    action.push(ui.row({ key: "obs-session-feedback-" + index, help: "El servidor recibió el pedido. La revisión puede tardar; el panel no consulta solo." }, [
                        txt("Pedido enviado · Actualizá para ver el resultado", 10, faint, { wrap: true }),
                    ]));
                } else if (request?.status === "error") {
                    action.push(ui.row({ key: "obs-session-feedback-" + index }, [
                        txt("No se pudo pedir: " + errorText(request), 10, hex(C.error), { wrap: true }),
                    ]));
                }
            return [ui.row({ gap: 8, px: 12, py: 6, align: "center", wrap: true }, [
                txt("Última conversación · " + model.relativeTime(session.updatedAt, now), 12, muted),
                ...action,
            ])];
        }
        function weeklyAuditCard(audit, index) {
            const tone = toneColor(overviewModel.auditStatusTone(audit.status));
            const period = new Date(audit.periodStart).toISOString().slice(0, 10) + " — " + new Date(audit.periodEnd).toISOString().slice(0, 10);
            const findings = Array.isArray(audit.findings) ? audit.findings : [];
            const children = [
                ui.row({ gap: 8, align: "center", wrap: true }, [
                    ui.row({ gap: 5, align: "center", px: 6, py: 2, radius: 6, fill: hex(C.chip) }, [
                        ui.box({ w: 7, h: 7, radius: 4, fill: tone }, []),
                        txt(overviewModel.auditStatusLabel(audit.status), 10, tone, { weight: "semibold" }),
                    ]),
                    txt(agentName(audit.agentId), 13, ink, { weight: "semibold", truncate: true }),
                    txt("Semana " + period, 10, faint),
                    txt(audit.conversations + " conversaciones · " + audit.turns + " turnos", 10, faint),
                ]),
                ...(audit.summary ? [txt(audit.summary, 12, ink)] : []),
                ...(audit.error ? [txt("Error: " + safeErrorMessage(audit.error), 11, tone)] : []),
            ];
            findings.forEach((finding, fi) => {
                const sevTone = toneColor(finding.severity === "high" ? "error" : finding.severity === "medium" ? "warning" : "muted");
                children.push(ui.col({
                    key: "obs-finding-" + index + "-" + fi, pad: 8, gap: 3, fill: hex(C.chip), border: hex(C.rim), radius: 8,
                }, [
                    ui.row({ gap: 6, align: "center", wrap: true }, [
                        txt(overviewModel.severityLabel(finding.severity).toUpperCase(), 9, sevTone, { weight: "semibold" }),
                        txt("Regla: " + (finding.rule || "sin regla"), 11, ink, { weight: "medium" }),
                        txt("Sesión " + overviewModel.shortId(finding.sessionId) + (finding.seq !== null && finding.seq !== undefined ? " · turno " + finding.seq : ""), 9, faint),
                    ]),
                    ...(finding.evidence ? [txt("Evidencia: " + finding.evidence, 11, muted)] : []),
                    txt(finding.summary, 11, ink),
                ]));
            });
            return ui.col({
                key: "obs-audit-" + index, pad: 12, gap: 6, fill: hex(C.card), border: hex(C.rim), radius: 12,
            }, children);
        }

        if (tab === "summary") {
            if (overview && counts) {
                const pending = counts.proposed;
                content.push(ui.col({ key: "obs-summary-state", gap: 8, py: 10 }, [
                    txt(pending ? plural(pending, "propuesta por decidir", "propuestas por decidir") : "Sin propuestas pendientes", 19, ink, { weight: "semibold", wrap: true }),
                    txt(readOnly ? "Vista de solo lectura" : groups.length ? plural(groups.length, "problema agrupado", "problemas agrupados") : audits.length ? "Sin problemas agrupados" : "Todavía no hay diagnósticos semanales.", 12, muted),
                    ...(pending || groups.length ? [button("obs-summary-review", "Ver mejoras", "Abrir mejoras", () => selectTab("reviews"), { variant: "primary" })] : []),
                ]));
                content.push(sectionHeader("obs-summary-agents", "Equipo", null));
                if (agents.length) content.push(listCard("obs-team", agents.map((agent, i) => ui.row({
                    key: "obs-team-" + i, gap: 12, align: "center", pad: 12, role: "button", label: "Ver " + agent.name,
                    hover: "surface-hover", onPress: () => { expandedAgentId = agent.id; selectTab("agents"); },
                }, [avatar(agent.name, 40), ui.col({ grow: 1, minW: 0, gap: 4 }, [
                    txt(agent.name, 15, ink, { weight: "semibold" }),
                    txt(agentStats(agent.id), 12, muted, { wrap: true }),
                    txt(agent.lastReviewAt ? "Última revisión " + model.relativeTime(agent.lastReviewAt, now) : "Sin revisiones", 11, faint),
                ])]))));
                if (automation && automation.error) content.push(txt(safeErrorMessage(automation.error), 12, hex(C.error)));
            } else if (!overviewError && !overviewUnsupported && !loading && (data || configured)) {
                content.push(txt("Sin resumen de agentes cargado. Pulsá Actualizar.", 11, muted));
            }

            if (!error && !data && !overview) {
                const title = loading ? "Consultando el servidor de Observer…" : "Sin datos cargados";
                const explanation = loading
                    ? "Esperá la respuesta; el panel no consulta solo."
                    : !transport
                        ? "Este build de Rune no ofrece Http.FetchAsync; el adaptador no tiene transporte al backend."
                        : !configured
                            ? "Configurá el token en Ajustes → Observador y después pulsá Actualizar."
                            : "Pulsá Actualizar para consultar el servidor de Observer.";
                content.push(ui.col({
                    key: loading ? "obs-loading" : "obs-idle", pad: 16, gap: 6,
                    fill: hex(C.card), border: hex(transport ? C.rim : C.error), radius: 12,
                }, [
                    txt(title, 15, ink, { weight: "semibold" }),
                    txt(explanation, 12, transport ? muted : hex(C.error)),
                ]));
            }
        // ---- Agentes (Bots-style list) ----------------------------------------------------------
        } else if (tab === "agents") {
            if (overviewUnsupported) content.push(unsupportedCard("obs-agents-old", "el inventario"));
            else if (!overview) content.push(overviewMissingCard("obs-agents-missing", "inventario"));
            else {
                content.push(sectionHeader("obs-agents-title", "Agentes", plural(agents.length, "agente", "agentes") + " · " + plural(counts.files, "archivo", "archivos")));
                if (agents.length === 0) content.push(emptyCard("obs-agents-empty", "Sin agentes en el inventario", "El backend no devolvió agentes."));
                else {
                    if (expandedAgentId && !agents.some((agent) => agent.id === expandedAgentId)) expandedAgentId = null;
                    const rows = agents.map((agent, ai) => {
                        const expanded = expandedAgentId === agent.id;
                        const files = Array.isArray(agent.files) ? agent.files : [];
                        const hasMemory = files.some((file) => file.path === "MEMORY.md" && file.editable === true);
                        const status = plural(files.length, "archivo", "archivos") + " · Última revisión " + model.relativeTime(agent.lastReviewAt, now);
                        const toggle = foldHeader(
                            "obs-agent-toggle-" + ai, expanded,
                            (expanded ? "Ocultar inventario de " : "Ver inventario de ") + agent.name,
                            [avatar(agent.name, 40)],
                            txt(agent.name, 13, ink, { weight: "medium", truncate: true }),
                            txt(status, 11, faint, { truncate: true }),
                            hasMemory ? [chip("obs-agent-memory-" + ai, "MEMORY.md", muted)] : [],
                            () => {
                                expandedAgentId = expanded ? null : agent.id;
                                fireView();
                            },
                        );
                        const children = [toggle, ui.col({ px: 12, pb: 10 }, [txt(agentStats(agent.id), 12, muted, { wrap: true })])];
                        if (expanded) {
                            children.push(...latestSessionAction(agent, ai));
                            const fileRows = files.map((file, fi) => {
                                const editable = file.editable === true;
                                const key = "obs-file-" + ai + "-" + fi;
                                const preview = state.filePreview;
                                const showing = !readOnly && preview && preview.agentId === agent.id &&
                                    preview.path === file.path && preview.hash === file.hash;
                                const canOpen = !readOnly && typeof callbacks.onOpenFile === "function" &&
                                    overviewModel.readableVersion(agent.id, file.path, file.hash);
                                return ui.col({ key, gap: 6, px: 10, py: 8, fill: hex(C.chip), radius: 8 }, [
                                    txt(file.path, 12, ink, { weight: "medium", wrap: true }),
                                    ui.row({ gap: 8, wrap: true, align: "center" }, [
                                        txt(plural(file.versions, "versión", "versiones") + " · " + model.relativeTime(file.updatedAt, now) + " · " + overviewModel.hashShort(file.hash), 10, muted),
                                        ...(editable ? [chip("obs-file-edit-" + ai + "-" + fi, readOnly ? "Solo lectura" : "Editable",
                                            readOnly ? faint : hex(C.success))] : []),
                                        ...(canOpen ? [button(key + "-open", showing ? "Cerrar" : "Ver archivo", "Leer " + file.path,
                                            () => invoke("onOpenFile", agent.id, file.path, file.hash),
                                            { variant: "ghost", disabled: loading || !!busy, loading: busy === "file:" + agent.id + ":" + file.path })] : []),
                                    ]),
                                    ...(showing ? [textPanel("Solo lectura", preview.content, key + "-preview")] : []),
                                ]);
                            });
                            children.push(ui.col({ key: "obs-agent-body-" + ai, gap: 6, pl: compact ? 10 : 50, pr: 10, pb: 10 }, [
                                details("obs-agent-details-" + ai, [
                                    ["ID", agent.id],
                                    ["Última revisión", model.relativeTime(agent.lastReviewAt, now)],
                                    ["Último cambio", model.relativeTime(agent.lastChangeAt, now)],
                                ]),
                                txt("Inventario · " + plural(files.length, "archivo", "archivos"), 11, muted, { weight: "semibold" }),
                                ...(files.length === 0 ? [txt("Sin archivos.", 11, faint)] : fileRows),
                            ]));
                        }
                        return ui.col({ key: "obs-agent-" + ai, gap: 0 }, children);
                    });
                    content.push(listCard("obs-agents", rows));
                }
            }
        } else if (tab === "reports") {
            if (!overview) content.push(overviewMissingCard("obs-reports-missing", "informes"));
            else {
                if (automation) content.push(automationCard());
                if (audits.length || !overview.report) {
                    content.push(sectionHeader("obs-weekly-title", "Cumplimiento semanal", audits.length ? audits.length + (audits.length === 1 ? " auditoría" : " auditorías") : "Sin auditorías todavía"));
                    if (audits.length === 0) content.push(emptyCard("obs-weekly-empty", "Sin auditorías semanales todavía", "La revisión semanal automática analizará las conversaciones de cada bot cuando se ejecute."));
                    else [...audits].sort((a,b) => b.periodStart - a.periodStart).forEach((audit, ai) => content.push(weeklyAuditCard(audit, ai)));
                }
                if (overview.report) {
                    content.push(sectionHeader("obs-report-title", "Informe semanal", "Lo analizado, las decisiones y los cambios aplicados"));
                    content.push(ui.col({ key: "obs-report", pad: 12, gap: 6, fill: hex(C.card), border: hex(C.rim), radius: 12 }, [
                        ...overview.report.markdown.split(/\n/).filter(line => line.trim()).map(line => {
                            const heading = /^#+ /.test(line);
                            return txt(line.replace(/^#+ /, "").replace(/^[-*] /, "• ").replace(/\*\*/g, ""), heading ? 15 : 12, ink, { wrap: true, weight: heading ? "semibold" : "regular" });
                        }),
                    ]));
                }
            }
        } else if (tab === "reviews") {
            if (overviewUnsupported) content.push(unsupportedCard("obs-reviews-old", "las revisiones"));
            else if (!overview) content.push(overviewMissingCard("obs-reviews-missing", "revisiones"));
            else {
                const targetRank = (path) => {
                    if (path === "MEMORY.md") return 0;
                    if (path === "AGENTS.md") return 1;
                    if (typeof path === "string" && path.startsWith("topics/")) return 2;
                    return 3;
                };
                const groupTargets = (agentId) => overviewModel.editableFilesFor(agents, agentId)
                    .slice()
                    .sort((a, b) => (targetRank(a.path) - targetRank(b.path)) ||
                        (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
                const clearProposal = () => {
                    editingGroup = null;
                    proposalPath = null;
                    proposalError = "";
                    clearEditor(proposalEditor);
                };
                const groupItem = (group, gi) => {
                    const key = "obs-group-" + gi;
                    const targets = groupTargets(group.agentId);
                    const editing = !!(editingGroup && editingGroup.agentId === group.agentId && editingGroup.key === group.key);
                    if (editing && (!proposalPath || !targets.some((file) => file.path === proposalPath))) {
                        proposalPath = targets.length ? targets[0].path : null;
                    }
                    const busyPropose = busy === "propose:" + group.agentId + ":" + group.key;
                    const anyBusy = loading || busy !== "";
                    const children = [
                        ui.row({ gap: 8, align: "start", wrap: true }, [
                            avatar(agentName(group.agentId), 26),
                            ui.col({ grow: 1, shrink: true, minW: 0, gap: 1 }, [
                                txt(group.summary || group.key, 13, ink, { weight: "medium", wrap: true }),
                                txt(agentName(group.agentId) + " · " + (group.category || "Sin categoría") + " · " +
                                    plural(group.count, "caso", "casos"), 11, faint, { wrap: true }),
                            ]),
                        ]),
                        ...(group.summary ? [txt(group.summary, 12, ink, { wrap: true })] : []),
                        details(key + "-details", [
                            ["Clave", group.key],
                            ["Agente", agentName(group.agentId)],
                            ["Categoría", group.category || "Sin categoría"],
                            ["Casos", String(group.count)],
                            ["Causa raíz", group.rootCause || "Sin informar"],
                            ["Confianza", overviewModel.confidenceText(group.confidence)],
                            ["Componente", group.component || "Sin informar"],
                        ]),
                        ui.col({ key: key + "-recommendation", gap: 3, pad: 8, fill: hex(C.chip), border: hex(C.rim), radius: 8 }, [
                            txt("RECOMENDACIÓN", 9, faint, { weight: "semibold" }),
                            txt(group.recommendation ? group.recommendation : "(sin recomendación)", 11, group.recommendation ? ink : faint, { wrap: true }),
                        ]),
                    ];
                    if (targets.length === 0) {
                        children.push(txt("Sin archivos editables en el inventario de este agente para proponer.", 10, faint));
                    } else if (!editing) {
                        children.push(ui.row({ gap: 6, pt: 2, wrap: true }, [
                            button(key + "-propose", "Proponer…",
                                "Proponer una adición textual a un archivo existente del inventario; no se aplica hasta aprobarla", () => {
                                    editingGroup = { agentId: group.agentId, key: group.key };
                                    proposalPath = targets[0].path;
                                    proposalError = "";
                                    try { proposalEditor?.SetText(group.recommendation || ""); } catch (_) { /* the field shows what it can */ }
                                    fireView();
                                }, { variant: "ghost", disabled: typeof callbacks.onProposeGroup !== "function" }),
                        ]));
                    } else {
                        const targetButtons = targets.map((file, ti) => button(key + "-path-" + ti, file.path,
                            "Elegir " + file.path + " como archivo destino de la propuesta", () => {
                                proposalPath = file.path;
                                proposalError = "";
                                fireView();
                            }, { variant: proposalPath === file.path ? "primary" : "ghost", disabled: anyBusy }));
                        const additionField = proposalEditor
                            ? ui.field({
                                key: key + "-addition", editor: proposalEditor, multiline: true, w: "full",
                                minH: 120, maxH: 280, label: "Adición textual para " + (proposalPath || "el archivo elegido"),
                            })
                            : txt("Este build no ofrece un editor de texto para la adición.", 10, hex(C.error));
                        children.push(ui.col({ key: key + "-form", gap: 6, pad: 10, fill: hex(C.rowAlt), border: hex(C.rim), radius: 8 }, [
                            txt("Propuesta para " + agentName(group.agentId), 12, ink, { weight: "semibold" }),
                            txt("Elegí un archivo existente y editable del inventario. La recomendación se copió solo como borrador: revisala y editá la adición. Enviar la propuesta no modifica el archivo; queda pendiente de aprobación.", 11, muted, { wrap: true }),
                            ui.row({ gap: 6, wrap: true, pt: 2 }, targetButtons),
                            ...(proposalPath ? [txt("Destino: " + proposalPath + " · " + pathImpactWarning(proposalPath), 10, hex(C.warning), { wrap: true })] : []),
                            additionField,
                            ...(proposalError ? [txt(proposalError, 10, hex(C.error), { key: key + "-error", role: "alert", wrap: true })] : []),
                            ui.row({ gap: 6, pt: 2, wrap: true }, [
                                button(key + "-send", busyPropose ? "Enviando…" : "Enviar propuesta",
                                    "Enviar la propuesta al servidor; no se aplica hasta que la apruebes", () => {
                                        const addition = readEditor(proposalEditor);
                                        if (typeof addition !== "string" || addition.trim() === "" || addition.includes("\u0000") ||
                                            addition.length > overviewModel.MAX_ADDITION) {
                                            proposalError = addition.includes("\u0000")
                                                ? "La adición no puede contener caracteres nulos."
                                                : addition.length > overviewModel.MAX_ADDITION
                                                    ? "La adición supera el límite de " + overviewModel.MAX_ADDITION + " caracteres."
                                                    : "Escribí el texto de la adición antes de enviar.";
                                            fireView();
                                            return;
                                        }
                                        proposalError = "";
                                        const result = invoke("onProposeGroup", group.agentId, group.key, proposalPath, addition);
                                        if (result === true) {
                                            clearProposal();
                                            fireView();
                                        } else if (result && typeof result.then === "function") {
                                            result.then((ok) => {
                                                if (ok === true) {
                                                    clearProposal();
                                                    fireView();
                                                }
                                            }).catch(() => {});
                                        }
                                    }, {
                                        variant: "primary",
                                        disabled: anyBusy || !proposalPath || !proposalEditor || !targets.some((file) => file.path === proposalPath) ||
                                            typeof callbacks.onProposeGroup !== "function",
                                        loading: busyPropose,
                                    }),
                                button(key + "-cancel", "Cancelar", "Cerrar el formulario de propuesta sin enviar nada", () => {
                                    clearProposal();
                                    fireView();
                                }, { variant: "ghost", disabled: busyPropose }),
                            ]),
                        ]));
                    }
                    return ui.col({ key, gap: 8, px: 10, py: 10 }, children);
                };
                if (editingGroup && !groups.some((group) => group.agentId === editingGroup.agentId && group.key === editingGroup.key)) {
                    clearProposal();
                }
                if (!readOnly && groups.length > 0) {
                    content.push(sectionHeader("obs-groups-title", "Grupos recurrentes",
                        plural(groups.length, "grupo", "grupos") + " · solo gestión"));
                    content.push(listCard("obs-groups", groups.map((group, gi) => groupItem(group, gi))));
                }

                content.push(sectionHeader("obs-reviews-title", "Revisiones",
                    reviews.length + " en total · " + counts.proposed + " por decidir"));
                if (reviews.length === 0) content.push(emptyCard("obs-reviews-empty", "Sin revisiones todavía", "El backend no devolvió revisiones."));
                else {
                    if (editingReviewId) {
                        const current = reviews.find((review) => review.id === editingReviewId);
                        if (!current || !current.editable || !overviewModel.canAct(current.status)) {
                            editingReviewId = null;
                            clearEditor(reviewEditor);
                        }
                    }
                    if (confirmApprove) {
                        const current = reviews.find((review) => review.id === confirmApprove.id);
                        if (!current || !overviewModel.canAct(current.status) ||
                            (confirmApprove.edited && (!current.editable || editingReviewId !== current.id))) {
                            confirmApprove = null;
                        }
                    }
                    for (const id of [...expandedReviews]) if (!reviews.some((review) => review.id === id)) expandedReviews.delete(id);
                    const reviewItem = (review, ri) => {
                        const key = "obs-review-" + ri;
                        const canAct = overviewModel.canAct(review.status);
                        const editable = review.editable === true;
                        const prefix = review.after.startsWith(review.before)
                            ? review.before + review.after.slice(review.before.length).match(/^[\r\n]*/)[0] : "";
                        const editing = editingReviewId === review.id;
                        const expanded = editing || expandedReviews.has(review.id);
                        const title = review.summary ? review.summary.split("\n")[0] : "Revisión de " + review.path;
                        const subtitle = agentName(review.agentId) + " · " + review.path + " · " + model.relativeTime(review.createdAt, now);
                        const confirming = !!(confirmApprove && confirmApprove.id === review.id);
                        const header = foldHeader(key + "-toggle", expanded,
                            (expanded ? "Ocultar detalle de " : "Ver detalle de ") + title,
                            [avatar(agentName(review.agentId), 26)],
                            txt(title, 13, ink, { weight: "medium", truncate: true }),
                            txt(subtitle, 11, faint, { truncate: true }),
                            [statusBadge(review.status, key + "-status")],
                            () => {
                                if (expanded) {
                                    expandedReviews.delete(review.id);
                                    if (editing) {
                                        editingReviewId = null;
                                        clearEditor(reviewEditor);
                                    }
                                    if (confirmApprove && confirmApprove.id === review.id) confirmApprove = null;
                                } else expandedReviews.add(review.id);
                                fireView();
                            });
                        const children = [header];
                        if (expanded) {
                            const busyApprove = busy === "approve:" + review.id;
                            const busyReject = busy === "reject:" + review.id;
                            const anyBusy = loading || busy !== "";
                            const actionsRow = [];
                            // Every approval needs an explicit confirmation with the path warning.
                            const approvalWarning = (edited) => ui.col({
                                key: key + "-confirm", pad: 10, gap: 6,
                                fill: hex(C.warningBg), border: hex(C.warning), radius: 8,
                            }, [
                                txt(edited ? "¿Aprobar la propuesta con el texto editado?" : "¿Aprobar esta propuesta?", 12, hex(C.warning), { weight: "semibold" }),
                                txt("ADVERTENCIA", 9, hex(C.warning), { weight: "semibold" }),
                                txt("Se escribirá " + review.path + ". " + pathImpactWarning(review.path), 11, hex(C.warning), { wrap: true }),
                                txt(edited
                                    ? "Se aplicará exactamente el contenido editado; revisalo antes de confirmar."
                                    : "Se aplicará el cambio propuesto y quedará registrado en el historial.", 11, hex(C.warning), { wrap: true }),
                                ui.row({ gap: 6, pt: 2, wrap: true }, [
                                    button(key + (edited ? "-cancel-approve-edit" : "-cancel-approve"), "Cancelar",
                                        "No aprobar esta propuesta", () => {
                                            confirmApprove = null;
                                            fireView();
                                        }, { variant: "ghost", disabled: anyBusy }),
                                    button(key + (edited ? "-confirm-approve-edit" : "-confirm-approve"),
                                        busyApprove ? "Aprobando…" : "Confirmar aprobación",
                                        "Confirmar la aprobación y escribir el archivo", () => {
                                            confirmApprove = null;
                                            if (edited) invoke("onApproveReview", review.id, prefix + readEditor(reviewEditor));
                                            else invoke("onApproveReview", review.id);
                                            fireView();
                                        }, { variant: "primary", disabled: anyBusy || typeof callbacks.onApproveReview !== "function", loading: busyApprove }),
                                ]),
                            ]);
                            if (readOnly) {
                                actionsRow.push(txt("Solo lectura.", 10, faint));
                            } else if (editing) {
                                actionsRow.push(txt(prefix || !review.before ? "Editá solo el agregado. El contenido anterior se conserva." : "El servidor solo admite agregados al texto original.", 11, muted));
                                actionsRow.push(ui.field({
                                    key: key + "-edit-field", editor: reviewEditor, multiline: true, w: "full",
                                    minH: 160, maxH: 300, label: "Contenido propuesto para " + review.path,
                                }));
                                if (confirming && confirmApprove.edited) {
                                    actionsRow.push(approvalWarning(true));
                                } else {
                                    actionsRow.push(ui.row({ gap: 6, pt: 2, wrap: true }, [
                                        button(key + "-approve-edit", "Aprobar con cambios",
                                            "Revisar y confirmar la aprobación con el contenido editado", () => {
                                                confirmApprove = { id: review.id, edited: true };
                                                fireView();
                                            }, { variant: "primary", disabled: anyBusy || typeof callbacks.onApproveReview !== "function" }),
                                        button(key + "-cancel-edit", "Cancelar", "Descartar los cambios de esta edición", () => {
                                            editingReviewId = null;
                                            confirmApprove = null;
                                            clearEditor(reviewEditor);
                                            fireView();
                                        }, { variant: "ghost", disabled: anyBusy }),
                                    ]));
                                }
                            } else if (!canAct) {
                                actionsRow.push(txt("Sin acciones para el estado " + overviewModel.statusLabel(review.status) + ".", 10, faint));
                            } else if (confirming) {
                                actionsRow.push(approvalWarning(false));
                            } else {
                                const buttons = [
                                    button(key + "-approve", "Aprobar",
                                        "Revisar y confirmar la aplicación de la propuesta", () => {
                                            confirmApprove = { id: review.id, edited: false };
                                            fireView();
                                        }, { variant: "primary", disabled: anyBusy || typeof callbacks.onApproveReview !== "function" }),
                                ];
                                if (editable) {
                                    buttons.push(button(key + "-edit", "Editar", "Editar el contenido propuesto de " + review.path, () => {
                                        editingReviewId = review.id;
                                        confirmApprove = null;
                                        expandedReviews.add(review.id);
                                        try { reviewEditor?.SetText(review.after.slice(prefix.length)); } catch (_) { /* the field shows what it can */ }
                                        fireView();
                                    }, { variant: "ghost", disabled: anyBusy || typeof callbacks.onApproveReview !== "function" }));
                                }
                                buttons.push(button(key + "-reject", busyReject ? "Rechazando…" : "Rechazar",
                                    "Rechazar esta revisión", () => invoke("onRejectReview", review.id),
                                    { variant: "ghost", disabled: anyBusy || typeof callbacks.onRejectReview !== "function", loading: busyReject }));
                                actionsRow.push(ui.row({ gap: 6, pt: 2, wrap: true }, buttons));
                            }
                            children.push(ui.col({ key: key + "-body", gap: 8, px: 10, pb: 12 }, [
                                ...(review.summary ? [txt(review.summary, 12, ink, { wrap: true })] : []),
                                details(key + "-details", [
                                    ["Estado", overviewModel.statusLabel(review.status), toneColor(overviewModel.statusTone(review.status))],
                                    ["Agente", agentName(review.agentId)],
                                    ["Sesión", overviewModel.shortId(review.sessionId)],
                                    ["Disparador", triggerLabel(review.trigger)],
                                    ["Archivo", review.path + (editable && !readOnly ? " · editable" : " · solo lectura")],
                                    ["Creada", model.relativeTime(review.createdAt, now) + " · " + model.exactTime(review.createdAt)],
                                ]),
                                ...(review.before || review.after ? [beforeAfter(review.before, review.after, key)] : []),
                                ...actionsRow,
                            ]));
                        }
                        return ui.col({ key, gap: 0 }, children);
                    };
                    const indexed = reviews.map((review, ri) => [review, ri]);
                    const open = indexed.filter(([review]) => overviewModel.canAct(review.status));
                    const rest = indexed.filter(([review]) => !overviewModel.canAct(review.status));
                    if (open.length) {
                        content.push(sectionHeader("obs-reviews-open", "Por decidir", plural(open.length, "propuesta", "propuestas")));
                        content.push(listCard("obs-reviews-open-list", open.map(([review, ri]) => reviewItem(review, ri))));
                    }
                    if (rest.length) {
                        content.push(sectionHeader("obs-reviews-rest", "Otras revisiones", "En curso, aplicadas, rechazadas o sin cambios"));
                        content.push(listCard("obs-reviews-rest-list", rest.map(([review, ri]) => reviewItem(review, ri))));
                    }
                }
            }
        // ---- Historial (foldable) -----------------------------------------------------------------
        } else if (tab === "history") {
            if (overviewUnsupported) content.push(unsupportedCard("obs-history-old", "el historial"));
            else if (!overview) content.push(overviewMissingCard("obs-history-missing", "historial"));
            else {
                content.push(sectionHeader("obs-history-title", "Historial", plural(history.length, "cambio aplicado", "cambios aplicados")));
                if (history.length === 0) content.push(emptyCard("obs-history-empty", "Sin historial todavía", "El backend no devolvió cambios aplicados."));
                else {
                    if (confirmRevert && !history.some((entry) => entry.id === confirmRevert.id)) confirmRevert = null;
                    for (const id of [...expandedHistory]) if (!history.some((entry) => entry.id === id)) expandedHistory.delete(id);
                    const rows = history.map((entry, hi) => {
                        const key = "obs-history-" + hi;
                        const confirming = !!(confirmRevert && confirmRevert.id === entry.id);
                        const expanded = confirming || expandedHistory.has(entry.id);
                        const revertible = !readOnly && overviewModel.isRevertibleEntry(entry);
                        const header = foldHeader(key + "-toggle", expanded,
                            (expanded ? "Ocultar detalle de " : "Ver detalle de ") + entry.path,
                            [avatar(agentName(entry.agentId), 26)],
                            txt(entry.path, 13, ink, { weight: "medium", truncate: true }),
                            txt(agentName(entry.agentId) + " · " + (entry.author || "sin autor") + " · " + model.relativeTime(entry.createdAt, now), 11, faint, { truncate: true }),
                            revertible ? [chip(key + "-revertible", "Reversible", muted)] : [],
                            () => {
                                if (expanded) {
                                    expandedHistory.delete(entry.id);
                                    if (confirming) confirmRevert = null;
                                } else expandedHistory.add(entry.id);
                                fireView();
                            });
                        const children = [header];
                        if (expanded) {
                            const busyRevert = busy === "revert:" + entry.id;
                            const anyBusy = loading || busy !== "";
                            const revertAction = !revertible
                                ? [txt(readOnly ? "Solo lectura." : "Este cambio no se puede revertir desde el panel: " + REVERTIBLE_PATHS_TEXT + ".", 10, faint)]
                                : confirming
                                    ? [ui.col({
                                        key: key + "-confirm", pad: 10, gap: 6,
                                        fill: hex(C.warningBg), border: hex(C.warning), radius: 8,
                                    }, [
                                        txt("¿Revertir este cambio?", 12, hex(C.warning), { weight: "semibold" }),
                                        txt("ADVERTENCIA", 9, hex(C.warning), { weight: "semibold" }),
                                        txt("Atención: se reemplazará el contenido actual de " + entry.path + " por la versión anterior. " + pathImpactWarning(entry.path), 11, hex(C.warning), { wrap: true }),
                                        txt("El backend valida el hash antes de escribir; si el archivo cambió, no se revierte.", 11, hex(C.warning), { wrap: true }),
                                        ui.row({ gap: 6, pt: 2, wrap: true }, [
                                            button(key + "-cancel-revert", "Cancelar", "No revertir este cambio", () => {
                                                confirmRevert = null;
                                                fireView();
                                            }, { variant: "ghost", disabled: anyBusy }),
                                            button(key + "-confirm-revert", busyRevert ? "Revirtiendo…" : "Revertir",
                                                "Confirmar la reversión de este cambio", () => {
                                                    confirmRevert = null;
                                                    invoke("onRevertHistory", entry.id);
                                                    fireView();
                                                }, { variant: "primary", disabled: anyBusy || typeof callbacks.onRevertHistory !== "function", loading: busyRevert }),
                                        ]),
                                    ])]
                                    : [ui.row({ gap: 6 }, [button(key + "-revert", busyRevert ? "Revirtiendo…" : "Revertir…", "Revertir este cambio (pide confirmación)", () => {
                                        confirmRevert = { id: entry.id, path: entry.path };
                                        expandedHistory.add(entry.id);
                                        fireView();
                                    }, { variant: "ghost", disabled: anyBusy || typeof callbacks.onRevertHistory !== "function", loading: busyRevert })])];
                            children.push(ui.col({ key: key + "-body", gap: 8, px: 10, pb: 12 }, [
                                details(key + "-details", [
                                    ["Archivo", entry.path],
                                    ["Agente", agentName(entry.agentId)],
                                    ["Autor", entry.author || "sin autor"],
                                    ["Fecha", model.relativeTime(entry.createdAt, now) + " · " + model.exactTime(entry.createdAt)],
                                    ["Registro", overviewModel.shortId(entry.id)],
                                ]),
                                ...(entry.before || entry.after ? [beforeAfter(entry.before, entry.after, key)] : []),
                                ...revertAction,
                            ]));
                        }
                        return ui.col({ key, gap: 0 }, children);
                    });
                    content.push(listCard("obs-history-list", rows));
                }
            }
        }

        if (!content.length) content.push(txt("Sin datos para mostrar.", 11, muted));

        const h = Number.isFinite(props?.height) ? Math.max(1, Math.floor(props.height)) : "full";
        return ui.col({ w, h, clip: true, fill: hex(C.paper) }, [
            header,
            ui.box({ h: 1, fill: hex(C.rim) }, []),
            tabBar,
            ui.box({ h: 1, fill: hex(C.rim) }, []),
            ui.col({ key: "obs-body-" + tab, w, grow: 1, scrollY: true, px: 12, py: 12, gap: 10, fill: hex(C.paper) }, content),
        ]);
    }

    return { render, settings: (target, state) => render(target, {}, state, true), reset };
}

module.exports = { createObserverView, errorText, triggerLabel };
// Transport for the parallel Observador endpoints:
//   GET  /v1/overview
//   POST /v1/review   {sessionId}
//   POST /v1/propose  {agentId, key, path, addition}
//   POST /v1/approve  {id, after?}
//   POST /v1/reject   {id}
//   POST /v1/revert   {id}
//
// Same Bearer token and same private endpoint as /v1/activity. No token in URLs, logs or
// errors. Old VPS compatibility: 404/405/501 become a dedicated "unsupported" error so the
// activity page can keep working.
"use strict";

const base = require("./activity-client");
const { readableVersion, badText, parseOverview, isEditablePath, MAX_TEXT, MAX_KEY, MAX_ADDITION } = require("./overview-model");

const OVERVIEW_PATH = "/v1/overview";
const REVIEW_PATH = "/v1/review";
const PROPOSE_PATH = "/v1/propose";
const APPROVE_PATH = "/v1/approve";
const REJECT_PATH = "/v1/reject";
const REVERT_PATH = "/v1/revert";
const ACTION_TIMEOUT = 30;

function configError(message) {
    return { ok: false, error: { code: "config", message } };
}

function transportError() {
    return {
        ok: false,
        error: {
            code: "transport",
            message: "Este build de Rune no ofrece el servicio Http; no se puede consultar el servidor de Observer.",
        },
    };
}

function networkError() {
    return {
        ok: false,
        error: {
            code: "network",
            message: "No se pudo conectar con el servidor de Observer. Verificá la URL configurada y la red privada.",
        },
    };
}

function formatError(message) {
    return { ok: false, error: { code: "format", message } };
}

function boundedIdentifier(value, label, max) {
    if (typeof value !== "string" || value.length < 1 || value.length > max ||
        /[\u0000-\u001f\u007f]/.test(value)) {
        return configError(label + " inválido.");
    }
    return { ok: true, value };
}

function identifier(value, label) {
    return boundedIdentifier(value, label, 200);
}

function requestSpec(method, path, token, body, baseUrl) {
    if (typeof token !== "string" || token.trim() === "") {
        return { ok: false, error: { code: "missing_token", message: "Falta el token del servidor de Observer." } };
    }
    if (!base.validToken(token)) {
        return { ok: false, error: { code: "config", message: "El token tiene caracteres no válidos." } };
    }
    const endpoint = base.normalizeBaseUrl(baseUrl);
    if (!endpoint.ok) return endpoint;
    const spec = {
        url: endpoint.value.origin + path,
        method,
        timeout: method === "GET" ? base.TIMEOUT_SECONDS : ACTION_TIMEOUT,
        headers: {
            Authorization: "Bearer " + token.trim(),
            Accept: "application/json",
        },
    };
    if (body !== undefined) {
        spec.headers["Content-Type"] = "application/json";
        spec.json = body;
    }
    return { ok: true, value: spec };
}

function parseJson(value) {
    if (value === undefined || value === null) return undefined;
    if (typeof value === "object") return value;
    if (typeof value === "string" && value.trim() !== "") {
        try { return JSON.parse(value); } catch (_) { return undefined; }
    }
    return undefined;
}

function safeCode(value) {
    if (typeof value !== "string") return "";
    return value.replace(/[^A-Za-z0-9_.-]/g, "").slice(0, 80);
}

// Operation-level 403 codes the backend documents for a valid token. Any other 403 is
// treated as an authorization refusal so a private error body is never echoed.
const OPERATION_FORBIDDEN = new Set(["management_required", "read_only_path", "cross_site", "not_allowed"]);

function failure(status, payload) {
    const code = safeCode(payload && payload.error);
    if (status === 409 && (code === "not_proposed" || code === "conflict")) {
        return { ok: false, error: { code, message: code === "not_proposed"
            ? "La propuesta ya no está pendiente. No se repitió la operación."
            : "El archivo cambió desde la propuesta. No se sobrescribió." } };
    }
    if (status === 401 || (status === 403 && !OPERATION_FORBIDDEN.has(code))) {
        return {
            ok: false,
            error: { code: "unauthorized", message: "El backend rechazó el token (HTTP " + status + ")." },
        };
    }
    if (status === 404 || status === 405 || status === 501) {
        return {
            ok: false,
            error: { code: "unsupported", message: "El VPS no expone esta operación (HTTP " + status + ")." },
        };
    }
    if (status > 0) {
        return {
            ok: false,
            error: {
                code: code === "" ? "http" : "action",
                message: code === ""
                    ? "El backend respondió HTTP " + status + "."
                    : "El backend rechazó la operación (" + code + ").",
            },
        };
    }
    return {
        ok: false,
        error: { code: "http", message: "El backend no confirmó la operación." },
    };
}

async function call(http, spec, onSuccess) {
    if (!spec.ok) return spec;
    if (!base.transportAvailable(http)) return transportError();
    let answer;
    try {
        answer = await http.FetchAsync(spec.value);
    } catch (_) {
        return networkError();
    }
    if (answer === null || answer === undefined) return networkError();
    const status = Number.isInteger(answer.status) ? answer.status : 0;
    let payload = parseJson(answer.json);
    if (payload === undefined) payload = parseJson(answer.text);
    if (answer.ok !== true || status >= 400) return failure(status, payload);
    if (payload === undefined) return formatError("La respuesta del backend no es JSON válido.");
    return onSuccess(payload);
}

function fetchOverview(http, options) {
    const settings = options && typeof options === "object" ? options : {};
    const spec = requestSpec("GET", OVERVIEW_PATH, settings.token, undefined, settings.baseUrl);
    return call(http, spec, (payload) => {
        const parsed = parseOverview(payload);
        return parsed.ok ? parsed : { ok: false, error: parsed.error };
    });
}

function postAction(http, path, token, body, baseUrl) {
    const spec = requestSpec("POST", path, token, body, baseUrl);
    return call(http, spec, (payload) => {
        if (payload.ok !== true) {
            return formatError("La respuesta del backend no confirmó la operación.");
        }
        return { ok: true, value: payload };
    });
}

function triggerReview(http, options) {
    const settings = options && typeof options === "object" ? options : {};
    const session = identifier(settings.sessionId, "sessionId");
    if (!session.ok) return Promise.resolve(session);
    return postAction(http, REVIEW_PATH, settings.token, { sessionId: session.value }, settings.baseUrl);
}

function proposeGroup(http, options) {
    const settings = options && typeof options === "object" ? options : {};
    const agentId = identifier(settings.agentId, "agentId");
    if (!agentId.ok) return Promise.resolve(agentId);
    const key = boundedIdentifier(settings.key, "key", MAX_KEY);
    if (!key.ok) return Promise.resolve(key);
    // Defense in depth: only the bounded allowlist can ever be sent as a proposal target.
    if (typeof settings.path !== "string" || !isEditablePath(settings.path)) {
        return Promise.resolve(configError("La ruta destino no es editable."));
    }
    if (typeof settings.addition !== "string" || settings.addition.trim() === "" ||
        settings.addition.includes("\u0000")) {
        return Promise.resolve(configError("La adición debe ser texto no vacío y sin caracteres nulos."));
    }
    if (settings.addition.length > MAX_ADDITION) {
        return Promise.resolve(configError("La adición supera el límite de " + MAX_ADDITION + " caracteres."));
    }
    const body = {
        agentId: agentId.value,
        key: key.value,
        path: settings.path,
        addition: settings.addition,
    };
    return postAction(http, PROPOSE_PATH, settings.token, body, settings.baseUrl);
}

function approveReview(http, options) {
    const settings = options && typeof options === "object" ? options : {};
    const id = identifier(settings.id, "id");
    if (!id.ok) return Promise.resolve(id);
    const body = { id: id.value };
    if (settings.after !== undefined) {
        if (typeof settings.after !== "string") return Promise.resolve(configError("after debe ser texto."));
        if (settings.after.length > MAX_TEXT) {
            return Promise.resolve(configError("El contenido editado supera el límite permitido."));
        }
        body.after = settings.after;
    }
    return postAction(http, APPROVE_PATH, settings.token, body, settings.baseUrl);
}

function rejectReview(http, options) {
    const settings = options && typeof options === "object" ? options : {};
    const id = identifier(settings.id, "id");
    if (!id.ok) return Promise.resolve(id);
    return postAction(http, REJECT_PATH, settings.token, { id: id.value }, settings.baseUrl);
}

function revertHistory(http, options) {
    const settings = options && typeof options === "object" ? options : {};
    const id = identifier(settings.id, "id");
    if (!id.ok) return Promise.resolve(id);
    return postAction(http, REVERT_PATH, settings.token, { id: id.value }, settings.baseUrl);
}

function fetchFile(http, { token, agentId, path, hash, baseUrl }) {
    if (!readableVersion(agentId, path, hash))
        return configError("El archivo no tiene una versión válida. Actualizá el inventario.");
    return call(http, requestSpec("POST", "/v1/file", token, { agentId, path, hash }, baseUrl), payload => {
        if (!payload || payload.agentId !== agentId || payload.path !== path || payload.hash !== hash ||
            typeof payload.content !== "string" || badText(payload.content, true))
            return formatError("El archivo recibido no coincide con la versión solicitada.");
        if (payload.content.length > 65536) return formatError("La vista previa admite hasta 64 KiB.");
        return { ok: true, value: { agentId, path, hash, content: payload.content } };
    });
}

module.exports = {
    fetchFile,
    OVERVIEW_PATH,
    REVIEW_PATH,
    PROPOSE_PATH,
    APPROVE_PATH,
    REJECT_PATH,
    REVERT_PATH,
    ACTION_TIMEOUT,
    fetchOverview,
    triggerReview,
    proposeGroup,
    approveReview,
    rejectReview,
    revertHistory,
};

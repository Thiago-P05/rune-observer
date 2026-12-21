// Transport adapter for the Observador plugin.
//
// The backend uses DEFAULT_BASE_URL (loopback by default; set your private endpoint, e.g. Tailscale). The token travels only
// in the Authorization header: never in the URL, never in a command line, never in a log and
// never in an error message. The host's Http service (Http.FetchAsync) is the only transport;
// this plugin deliberately does not spawn curl or another process, because its arguments
// would expose the token to the process list and the host log.
"use strict";

const { parseActivity } = require("./activity-model");

const DEFAULT_BASE_URL = "http://127.0.0.1:8790";
const ACTIVITY_PATH = "/v1/activity";
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);
const TIMEOUT_SECONDS = 10;
const INVALID_TOKEN = /[\s\u0000-\u001f\u007f]/;

function validToken(value) {
    if (typeof value !== "string") return false;
    const token = value.trim();
    return token !== "" && !INVALID_TOKEN.test(token);
}

function configError(message) {
    return { ok: false, error: { code: "config", message } };
}

/**
 * Accepts the configured DEFAULT_BASE_URL and loopback fixtures. The panel always uses the default; the
 * parameter exists so the adapter can be tested against a local fixture on another port.
 *
 * This is parsed by hand instead of with the web URL global: the plugin runtime is not
 * guaranteed to expose URL (the local plugins avoid it), and the accepted grammar is
 * deliberately tiny: http://<loopback>[:port] with no path, query, hash or credentials.
 */
function normalizeBaseUrl(value) {
    const text = typeof value === "string" && value.trim() !== "" ? value.trim() : DEFAULT_BASE_URL;
    if (text === DEFAULT_BASE_URL) return { ok: true, value: { origin: text, url: text + ACTIVITY_PATH } };
    const match = /^http:\/\/(\[::1\]|127\.0\.0\.1|localhost)(?::(\d{1,5}))?\/?$/i.exec(text);
    if (!match) {
        return configError("La URL del backend debe ser la dirección privada autorizada, sin ruta ni parámetros.");
    }
    const host = match[1].toLowerCase();
    const portText = match[2];
    let port = 80;
    if (portText !== undefined) {
        port = Number(portText);
        if (!Number.isInteger(port) || port < 1 || port > 65535) {
            return configError("El puerto del backend no es válido.");
        }
    }
    if (!LOOPBACK_HOSTS.has(host)) {
        return configError("El backend debe usar la URL privada configurada o una dirección loopback.");
    }
    const origin = "http://" + host + ":" + port;
    return { ok: true, value: { origin, url: origin + ACTIVITY_PATH } };
}

function requestSpec(token, baseUrl) {
    if (typeof token !== "string" || token.trim() === "") {
        return { ok: false, error: { code: "missing_token", message: "Falta el token del servidor de Observer." } };
    }
    if (!validToken(token)) {
        return { ok: false, error: { code: "config", message: "El token tiene caracteres no válidos." } };
    }
    const endpoint = normalizeBaseUrl(baseUrl);
    if (!endpoint.ok) return endpoint;
    return {
        ok: true,
        value: {
            url: endpoint.value.url,
            method: "GET",
            timeout: TIMEOUT_SECONDS,
            headers: {
                Authorization: "Bearer " + token.trim(),
                Accept: "application/json",
            },
        },
    };
}

function transportAvailable(http) {
    return !!(http && typeof http.FetchAsync === "function");
}

function parseJson(value) {
    if (value === undefined || value === null) return undefined;
    if (typeof value === "object") return value;
    if (typeof value === "string" && value.trim() !== "") {
        try { return JSON.parse(value); } catch (_) { return undefined; }
    }
    return undefined;
}

/**
 * Performs one manual GET. It never throws and never includes the token or a response body in
 * the returned error: the panel only has to show a short, safe message.
 */
async function fetchActivity(http, options) {
    const settings = options && typeof options === "object" ? options : {};
    const spec = requestSpec(settings.token, settings.baseUrl);
    if (!spec.ok) return spec;
    if (!transportAvailable(http)) {
        return {
            ok: false,
            error: {
                code: "transport",
                message: "Este build de Rune no ofrece el servicio Http; no se puede consultar el servidor de Observer.",
            },
        };
    }
    let answer;
    try {
        answer = await http.FetchAsync(spec.value);
    } catch (_) {
        return {
            ok: false,
            error: {
                code: "network",
                message: "No se pudo conectar con el servidor de Observer. Verificá la URL configurada y la red privada.",
            },
        };
    }
    if (answer === null || answer === undefined) {
        return {
            ok: false,
            error: { code: "network", message: "El servidor de Observer no devolvió una respuesta." },
        };
    }
    const status = Number.isInteger(answer.status) ? answer.status : 0;
    if (answer.ok !== true) {
        if (status === 401 || status === 403) {
            return {
                ok: false,
                error: { code: "unauthorized", message: "El backend rechazó el token (HTTP " + status + ")." },
            };
        }
        if (status > 0) {
            return {
                ok: false,
                error: { code: "http", message: "El backend respondió HTTP " + status + "." },
            };
        }
        return {
            ok: false,
            error: { code: "http", message: "El backend no confirmó la consulta." },
        };
    }
    let payload = parseJson(answer.json);
    if (payload === undefined) payload = parseJson(answer.text);
    if (payload === undefined) {
        return {
            ok: false,
            error: { code: "format", message: "La respuesta del backend no es JSON válido." },
        };
    }
    const parsed = parseActivity(payload);
    return parsed.ok ? parsed : { ok: false, error: parsed.error };
}

module.exports = {
    DEFAULT_BASE_URL,
    ACTIVITY_PATH,
    TIMEOUT_SECONDS,
    normalizeBaseUrl,
    requestSpec,
    transportAvailable,
    validToken,
    fetchActivity,
};

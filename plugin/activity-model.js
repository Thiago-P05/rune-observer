// Pure model for the Observador panel.
//
// Optional display labels only; never copy arbitrary backend fields.
"use strict";

const MAX_SESSIONS = 100;
const MAX_ID = 200;
const MAX_COUNT = 1e9;

function plain(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}

function count(value) {
    return Number.isInteger(value) && value >= 0 && value <= MAX_COUNT;
}

function timestamp(value) {
    return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= Number.MAX_SAFE_INTEGER;
}

function formatError(path, message) {
    return { ok: false, error: { code: "format", message: path + ": " + message } };
}

function parseSession(raw, index) {
    const at = "sessions[" + index + "]";
    if (!plain(raw)) return formatError(at, "expected an object");
    if (typeof raw.id !== "string" || raw.id.length < 1 || raw.id.length > MAX_ID) {
        return formatError(at + ".id", "expected a non-empty string of at most " + MAX_ID + " characters");
    }
    if (/[\u0000-\u001f\u007f]/.test(raw.id)) {
        return formatError(at + ".id", "must not contain control characters");
    }
    for (const field of ["messages", "tools", "errors"]) {
        if (!count(raw[field])) {
            return formatError(at + "." + field, "expected a non-negative integer");
        }
    }
    if (!timestamp(raw.updatedAt)) {
        return formatError(at + ".updatedAt", "expected unix milliseconds");
    }
    const labels = {};
    for (const key of ["agent", "project", "conversation"]) {
        const value = raw[key];
        if (typeof value === "string" && value.trim() && value.length <= 100 &&
            !/[\x00-\x1f\x7f-\x9f\u2028-\u202e\u2066-\u2069]|Bearer\s/i.test(value)) labels[key] = value.trim();
    }
    return {
        ok: true,
        value: {
            id: raw.id,
            ...labels,
            messages: raw.messages,
            tools: raw.tools,
            errors: raw.errors,
            updatedAt: raw.updatedAt,
        },
    };
}

/**
 * Validates GET /v1/activity and returns aggregate metrics. The first 100 entries are read
 * (the backend is expected to send the latest 100); they are then ordered newest first.
 * Extra keys, including any content-shaped ones, never enter the value.
 */
function parseActivity(payload) {
    if (!plain(payload)) return formatError("payload", "expected a JSON object");
    if (!Array.isArray(payload.sessions)) return formatError("sessions", "expected an array");
    if (!count(payload.pending)) return formatError("pending", "expected a non-negative integer");
    const sessions = [];
    const input = payload.sessions.slice(0, MAX_SESSIONS);
    for (let i = 0; i < input.length; i += 1) {
        const parsed = parseSession(input[i], i);
        if (!parsed.ok) return parsed;
        sessions.push(parsed.value);
    }
    sessions.sort((a, b) => (b.updatedAt - a.updatedAt) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    let messages = 0, tools = 0, errors = 0;
    for (const session of sessions) {
        messages += session.messages;
        tools += session.tools;
        errors += session.errors;
    }
    return {
        ok: true,
        value: {
            sessions,
            pending: payload.pending,
            totals: {
                sessions: sessions.length,
                messages,
                tools,
                errors,
            },
            lastUpdatedAt: sessions.length ? sessions[0].updatedAt : 0,
        },
    };
}

/** Human relative time for a session row; deterministic when `now` is supplied in tests. */
function relativeTime(updatedAt, now) {
    if (!timestamp(updatedAt) || updatedAt === 0) return "sin fecha";
    const current = timestamp(now) ? now : Date.now();
    const delta = Math.max(0, current - updatedAt);
    if (delta < 60 * 1000) return "ahora";
    const minutes = Math.floor(delta / (60 * 1000));
    if (minutes < 60) return "hace " + minutes + " min";
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return "hace " + hours + " h";
    const days = Math.floor(hours / 24);
    if (days < 7) return "hace " + days + " d";
    return new Date(updatedAt).toISOString().slice(0, 10);
}

/** Exact, compact UTC time used only as a tooltip. */
function exactTime(updatedAt) {
    if (!timestamp(updatedAt) || updatedAt === 0) return "sin fecha";
    return new Date(updatedAt).toISOString().replace("T", " ").replace(".000Z", " UTC");
}

module.exports = {
    MAX_SESSIONS,
    parseActivity,
    relativeTime,
    exactTime,
};

// Pure model for Observador: agents inventory, reviews, history, grouped findings and
// automation. It keeps only the documented fields, bounds every list and text, and never
// exposes arbitrary backend data to the view.
"use strict";

const MAX_AGENTS = 100;
const MAX_FILES = 500;
const MAX_REVIEWS = 100;
const MAX_HISTORY = 100;
const MAX_AUDITS = 20;
const MAX_FINDINGS = 20;
const MAX_GROUPS = 100;
const MAX_ADDITION = 1500;
const MAX_REPORT_TEXT = 20000;
const MAX_ID = 200;
const MAX_PATH = 512;
const MAX_NAME = 200;
const MAX_SUMMARY = 4000;
const MAX_TRIGGER = 64;
const MAX_AUTHOR = 200;
const MAX_HASH = 256;
const MAX_ERROR = 1000;
const MAX_TEXT = 256 * 1024;
const MAX_COUNT = 1e9;
const MAX_KEY = 256;
const MAX_CATEGORY = 200;
const MAX_COMPONENT = 256;
const MAX_CONFIDENCE = 64;
// The only relative paths the panel can propose, edit or revert. Inventory paths are
// relative to the bot directory; no other prefix, nesting or traversal is accepted.
const TOPIC_PATH = /^topics\/[A-Za-z0-9][A-Za-z0-9._-]{0,63}\.md$/;
const SKILL_PATH = /^\.agents\/skills\/[A-Za-z0-9][A-Za-z0-9._-]{0,63}\/SKILL\.md$/;
const STATUSES = ["queued", "running", "proposed", "rejected", "applied", "failed", "clear", "conflict"];
const STATUS_LABEL = {
    queued: "En cola",
    running: "En curso",
    proposed: "Propuesta",
    rejected: "Rechazada",
    applied: "Aplicada",
    failed: "Falló",
    clear: "Sin cambios",
    conflict: "Conflicto",
};
const AUDIT_STATUSES = ["queued", "running", "clear", "flagged", "failed"];
const AUDIT_STATUS_LABEL = {
    queued: "En cola",
    running: "En curso",
    clear: "Sin incumplimientos",
    flagged: "Con incumplimientos",
    failed: "Falló",
};
const AUDIT_STATUS_TONE = {
    queued: "muted",
    running: "accent",
    clear: "success",
    flagged: "warning",
    failed: "error",
};
const SEVERITY_LABEL = { high: "Alta", medium: "Media", low: "Baja" };
const STATUS_TONE = {
    queued: "muted",
    running: "accent",
    proposed: "warning",
    rejected: "error",
    applied: "success",
    failed: "error",
    clear: "muted",
    conflict: "warning",
};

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

function badText(value, allowMultiline) {
    // File contents may contain tabs and line breaks. Other C0 controls, bidi overrides and
    // line/paragraph separators are rejected in every field.
    const pattern = allowMultiline
        ? /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u2028-\u202e\u2066-\u2069]/
        : /[\u0000-\u001f\u007f-\u009f\u2028-\u202e\u2066-\u2069]/;
    return pattern.test(value);
}

function stringValue(value, path, max, allowEmpty, allowMultiline) {
    if (typeof value !== "string") return formatError(path, "expected a string");
    if (value.length > max) return formatError(path, "at most " + max + " characters");
    if (badText(value, allowMultiline)) return formatError(path, "must not contain control characters");
    if (!allowEmpty && value.trim() === "") return formatError(path, "expected a non-empty string");
    return { ok: true, value };
}

function identifier(value, path) {
    return stringValue(value, path, MAX_ID, false);
}

function filePath(value, path) {
    return stringValue(value, path, MAX_PATH, false);
}

function statusValue(value, path) {
    if (typeof value !== "string" || !STATUSES.includes(value)) {
        return formatError(path, "expected one of " + STATUSES.join(", "));
    }
    return { ok: true, value };
}

function optionalArray(value, path) {
    if (value === undefined || value === null) return { ok: true, value: [] };
    if (!Array.isArray(value)) return formatError(path, "expected an array");
    return { ok: true, value };
}

function parseFile(raw, index) {
    const at = "files[" + index + "]";
    if (!plain(raw)) return formatError(at, "expected an object");
    const path = filePath(raw.path, at + ".path");
    if (!path.ok) return path;
    if (!timestamp(raw.updatedAt)) return formatError(at + ".updatedAt", "expected unix milliseconds or 0");
    if (!count(raw.versions)) return formatError(at + ".versions", "expected a non-negative integer");
    const hash = stringValue(raw.hash === undefined ? "" : raw.hash, at + ".hash", MAX_HASH, true);
    if (!hash.ok) return hash;
    // The backend marks editable files explicitly. Missing means not editable; the path
    // allowlist is enforced again on top so a forged flag can never widen permissions.
    let editable = false;
    if (raw.editable !== undefined) {
        if (typeof raw.editable !== "boolean") return formatError(at + ".editable", "expected a boolean");
        editable = raw.editable;
    }
    editable = editable && isEditablePath(path.value);
    return { ok: true, value: { path: path.value, updatedAt: raw.updatedAt, versions: raw.versions, hash: hash.value, editable } };
}

function parseAgent(raw, index) {
    const at = "agents[" + index + "]";
    if (!plain(raw)) return formatError(at, "expected an object");
    const id = identifier(raw.id, at + ".id");
    if (!id.ok) return id;
    const name = stringValue(raw.name === undefined ? id.value : raw.name, at + ".name", MAX_NAME, true);
    if (!name.ok) return name;
    if (!timestamp(raw.lastReviewAt)) return formatError(at + ".lastReviewAt", "expected unix milliseconds or 0");
    if (!timestamp(raw.lastChangeAt)) return formatError(at + ".lastChangeAt", "expected unix milliseconds or 0");
    const files = optionalArray(raw.files, at + ".files");
    if (!files.ok) return files;
    const parsedFiles = [];
    const inputFiles = files.value.slice(0, MAX_FILES);
    for (let i = 0; i < inputFiles.length; i += 1) {
        const file = parseFile(inputFiles[i], i);
        if (!file.ok) return file;
        parsedFiles.push(file.value);
    }
    parsedFiles.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    return {
        ok: true,
        value: {
            id: id.value,
            name: name.value.trim() === "" ? id.value : name.value,
            files: parsedFiles,
            lastReviewAt: raw.lastReviewAt,
            lastChangeAt: raw.lastChangeAt,
        },
    };
}

function parseReview(raw, index) {
    const at = "reviews[" + index + "]";
    if (!plain(raw)) return formatError(at, "expected an object");
    const id = identifier(raw.id, at + ".id");
    if (!id.ok) return id;
    const agentId = identifier(raw.agentId, at + ".agentId");
    if (!agentId.ok) return agentId;
    const sessionId = identifier(raw.sessionId, at + ".sessionId");
    if (!sessionId.ok) return sessionId;
    const trigger = stringValue(raw.trigger === undefined ? "" : raw.trigger, at + ".trigger", MAX_TRIGGER, true);
    if (!trigger.ok) return trigger;
    const status = statusValue(raw.status, at + ".status");
    if (!status.ok) return status;
    const summary = stringValue(raw.summary === undefined ? "" : raw.summary, at + ".summary", MAX_SUMMARY, true, true);
    if (!summary.ok) return summary;
    const path = filePath(raw.path, at + ".path");
    if (!path.ok) return path;
    const before = stringValue(raw.before === undefined ? "" : raw.before, at + ".before", MAX_TEXT, true, true);
    if (!before.ok) return before;
    const after = stringValue(raw.after === undefined ? "" : raw.after, at + ".after", MAX_TEXT, true, true);
    if (!after.ok) return after;
    if (!timestamp(raw.createdAt)) return formatError(at + ".createdAt", "expected unix milliseconds or 0");
    let editable = isEditablePath(path.value);
    if (raw.editable !== undefined) {
        if (typeof raw.editable !== "boolean") return formatError(at + ".editable", "expected a boolean");
        editable = editable && raw.editable;
    }
    return {
        ok: true,
        value: {
            id: id.value,
            agentId: agentId.value,
            sessionId: sessionId.value,
            trigger: trigger.value,
            status: status.value,
            summary: summary.value,
            path: path.value,
            before: before.value,
            after: after.value,
            createdAt: raw.createdAt,
            editable,
        },
    };
}

function parseHistory(raw, index) {
    const at = "history[" + index + "]";
    if (!plain(raw)) return formatError(at, "expected an object");
    const id = identifier(raw.id, at + ".id");
    if (!id.ok) return id;
    const agentId = identifier(raw.agentId, at + ".agentId");
    if (!agentId.ok) return agentId;
    const path = filePath(raw.path, at + ".path");
    if (!path.ok) return path;
    const author = stringValue(raw.author === undefined ? "" : raw.author, at + ".author", MAX_AUTHOR, true);
    if (!author.ok) return author;
    const before = stringValue(raw.before === undefined ? "" : raw.before, at + ".before", MAX_TEXT, true, true);
    if (!before.ok) return before;
    const after = stringValue(raw.after === undefined ? "" : raw.after, at + ".after", MAX_TEXT, true, true);
    if (!after.ok) return after;
    if (!timestamp(raw.createdAt)) return formatError(at + ".createdAt", "expected unix milliseconds or 0");
    return {
        ok: true,
        value: {
            id: id.value,
            agentId: agentId.value,
            path: path.value,
            author: author.value,
            before: before.value,
            after: after.value,
            createdAt: raw.createdAt,
        },
    };
}

function parseFinding(raw, index) {
    const at = "findings[" + index + "]";
    if (!plain(raw)) return formatError(at, "expected an object");
    const id = identifier(raw.id, at + ".id");
    if (!id.ok) return id;
    const agentId = identifier(raw.agentId, at + ".agentId");
    if (!agentId.ok) return agentId;
    const sessionId = identifier(raw.sessionId, at + ".sessionId");
    if (!sessionId.ok) return sessionId;
    const seq = raw.seq === null || raw.seq === undefined ? null : raw.seq;
    if (seq !== null && !count(seq)) return formatError(at + ".seq", "expected a non-negative integer or null");
    if (!["high", "medium", "low"].includes(raw.severity)) return formatError(at + ".severity", "expected high, medium or low");
    const rule = stringValue(raw.rule === undefined ? "" : raw.rule, at + ".rule", 400, true, true);
    if (!rule.ok) return rule;
    const evidence = stringValue(raw.evidence === undefined ? "" : raw.evidence, at + ".evidence", 900, true, true);
    if (!evidence.ok) return evidence;
    const summary = stringValue(raw.summary === undefined ? "" : raw.summary, at + ".summary", 500, true, true);
    if (!summary.ok) return summary;
    if (!timestamp(raw.createdAt)) return formatError(at + ".createdAt", "expected unix milliseconds or 0");
    return { ok: true, value: { id: id.value, agentId: agentId.value, sessionId: sessionId.value, seq, severity: raw.severity, rule: rule.value, evidence: evidence.value, summary: summary.value, createdAt: raw.createdAt } };
}

function parseAudit(raw, index) {
    const at = "audits[" + index + "]";
    if (!plain(raw)) return formatError(at, "expected an object");
    const id = identifier(raw.id, at + ".id");
    if (!id.ok) return id;
    const agentId = identifier(raw.agentId, at + ".agentId");
    if (!agentId.ok) return agentId;
    if (!timestamp(raw.periodStart)) return formatError(at + ".periodStart", "expected unix milliseconds");
    if (!timestamp(raw.periodEnd)) return formatError(at + ".periodEnd", "expected unix milliseconds");
    if (!AUDIT_STATUSES.includes(raw.status)) return formatError(at + ".status", "expected one of " + AUDIT_STATUSES.join(", "));
    const summary = stringValue(raw.summary === undefined ? "" : raw.summary, at + ".summary", MAX_SUMMARY, true, true);
    if (!summary.ok) return summary;
    if (!count(raw.conversations)) return formatError(at + ".conversations", "expected a non-negative integer");
    if (!count(raw.turns)) return formatError(at + ".turns", "expected a non-negative integer");
    const error = stringValue(raw.error === undefined ? "" : raw.error, at + ".error", MAX_ERROR, true, true);
    if (!error.ok) return error;
    if (!timestamp(raw.createdAt)) return formatError(at + ".createdAt", "expected unix milliseconds or 0");
    if (!timestamp(raw.updatedAt)) return formatError(at + ".updatedAt", "expected unix milliseconds or 0");
    const findingsRaw = optionalArray(raw.findings, at + ".findings");
    if (!findingsRaw.ok) return findingsRaw;
    const findings = [];
    for (let i = 0; i < findingsRaw.value.slice(0, MAX_FINDINGS).length; i += 1) {
        const finding = parseFinding(findingsRaw.value[i], i);
        if (!finding.ok) return finding;
        findings.push(finding.value);
    }
    return { ok: true, value: { id: id.value, agentId: agentId.value, periodStart: raw.periodStart, periodEnd: raw.periodEnd, status: raw.status, summary: summary.value, conversations: raw.conversations, turns: raw.turns, error: error.value, createdAt: raw.createdAt, updatedAt: raw.updatedAt, findings } };
}

function parseConfidence(raw, at) {
    if (raw === undefined) return { ok: true, value: "" };
    if (typeof raw === "number") {
        if (!Number.isFinite(raw) || raw < 0 || raw > 100) {
            return formatError(at, "expected a finite number between 0 and 100 or a bounded string");
        }
        return { ok: true, value: raw };
    }
    return stringValue(raw, at, MAX_CONFIDENCE, true);
}

function parseGroup(raw, index) {
    const at = "groups[" + index + "]";
    if (!plain(raw)) return formatError(at, "expected an object");
    const agentId = identifier(raw.agentId, at + ".agentId");
    if (!agentId.ok) return agentId;
    const key = stringValue(raw.key, at + ".key", MAX_KEY, false);
    if (!key.ok) return key;
    const category = stringValue(raw.category === undefined ? "" : raw.category, at + ".category", MAX_CATEGORY, true);
    if (!category.ok) return category;
    const summary = stringValue(raw.summary === undefined ? "" : raw.summary, at + ".summary", MAX_SUMMARY, true, true);
    if (!summary.ok) return summary;
    let groupCount = 0;
    if (raw.count !== undefined) {
        if (!count(raw.count)) return formatError(at + ".count", "expected a non-negative integer");
        groupCount = raw.count;
    }
    const rootCause = stringValue(raw.rootCause === undefined ? "" : raw.rootCause, at + ".rootCause", MAX_SUMMARY, true, true);
    if (!rootCause.ok) return rootCause;
    const confidence = parseConfidence(raw.confidence, at + ".confidence");
    if (!confidence.ok) return confidence;
    const component = stringValue(raw.component === undefined ? "" : raw.component, at + ".component", MAX_COMPONENT, true);
    if (!component.ok) return component;
    const recommendation = stringValue(raw.recommendation === undefined ? "" : raw.recommendation, at + ".recommendation", MAX_SUMMARY, true, true);
    if (!recommendation.ok) return recommendation;
    return {
        ok: true,
        value: {
            agentId: agentId.value,
            key: key.value,
            category: category.value,
            summary: summary.value,
            count: groupCount,
            rootCause: rootCause.value,
            confidence: confidence.value,
            component: component.value,
            recommendation: recommendation.value,
        },
    };
}

function parseReport(raw) {
    if (raw === undefined || raw === null) return { ok: true, value: null };
    if (!plain(raw)) return formatError("report", "expected an object or null");
    if (!timestamp(raw.periodStart)) return formatError("report.periodStart", "expected unix milliseconds");
    if (!timestamp(raw.periodEnd)) return formatError("report.periodEnd", "expected unix milliseconds");
    if (!timestamp(raw.generatedAt)) return formatError("report.generatedAt", "expected unix milliseconds");
    const markdown = stringValue(raw.markdown, "report.markdown", MAX_REPORT_TEXT, true, true);
    if (!markdown.ok) return markdown;
    return { ok: true, value: { periodStart: raw.periodStart, periodEnd: raw.periodEnd, generatedAt: raw.generatedAt, markdown: markdown.value } };
}

function parseAutomation(raw) {
    if (raw === undefined || raw === null) {
        return { ok: true, value: { enabled: false, lastRunAt: 0, error: "", mode: "", canManage: false, autoMemory: false, weekly: null } };
    }
    if (!plain(raw)) return formatError("automation", "expected an object");
    if (typeof raw.enabled !== "boolean") return formatError("automation.enabled", "expected a boolean");
    if (!timestamp(raw.lastRunAt)) return formatError("automation.lastRunAt", "expected unix milliseconds or 0");
    const error = stringValue(raw.error === undefined ? "" : raw.error, "automation.error", MAX_ERROR, true);
    if (!error.ok) return error;
    // mode is optional and informational. An old backend may omit it; an unknown value is
    // ignored instead of blocking the whole overview. It never implies AI by itself.
    const mode = raw.mode === "local" || raw.mode === "model" ? raw.mode : "";
    const canManage = raw.canManage === true;
    // autoMemory is a read-only server opt-in for explicit preferences. Missing defaults to
    // false; a present non-boolean is malformed instead of being guessed.
    let autoMemory = false;
    if (raw.autoMemory !== undefined) {
        if (typeof raw.autoMemory !== "boolean") return formatError("automation.autoMemory", "expected a boolean");
        autoMemory = raw.autoMemory;
    }
    let weekly = null;
    if (raw.weekly !== undefined && raw.weekly !== null) {
        if (!plain(raw.weekly)) return formatError("automation.weekly", "expected an object");
        const w = raw.weekly;
        if (!Number.isInteger(w.day) || w.day < 0 || w.day > 6) return formatError("automation.weekly.day", "expected a weekday 0-6");
        if (!Number.isInteger(w.hour) || w.hour < 0 || w.hour > 23) return formatError("automation.weekly.hour", "expected an hour 0-23");
        if (!timestamp(w.lastAt)) return formatError("automation.weekly.lastAt", "expected unix milliseconds or 0");
        if (!timestamp(w.nextAt)) return formatError("automation.weekly.nextAt", "expected unix milliseconds or 0");
        const weeklyError = stringValue(w.error === undefined ? "" : w.error, "automation.weekly.error", MAX_ERROR, true, true);
        if (!weeklyError.ok) return weeklyError;
        weekly = { day: w.day, hour: w.hour, lastAt: w.lastAt, nextAt: w.nextAt, error: weeklyError.value };
    }
    return { ok: true, value: { enabled: raw.enabled, lastRunAt: raw.lastRunAt, error: error.value, mode, canManage, autoMemory, weekly } };
}

/**
 * Validates GET /v1/overview. Missing agents/reviews/history/automation are treated as empty
 * (an old backend may serve a smaller envelope); malformed present fields are format errors.
 * Only the first bounded slice of each list is read.
 */
function parseOverview(payload) {
    if (!plain(payload)) return formatError("payload", "expected a JSON object");
    const agentsRaw = optionalArray(payload.agents, "agents");
    if (!agentsRaw.ok) return agentsRaw;
    const reviewsRaw = optionalArray(payload.reviews, "reviews");
    if (!reviewsRaw.ok) return reviewsRaw;
    const historyRaw = optionalArray(payload.history, "history");
    if (!historyRaw.ok) return historyRaw;
    const automation = parseAutomation(payload.automation);
    if (!automation.ok) return automation;
    const auditsRaw = optionalArray(payload.audits, "audits");
    if (!auditsRaw.ok) return auditsRaw;
    const groupsRaw = optionalArray(payload.groups, "groups");
    if (!groupsRaw.ok) return groupsRaw;
    const report = parseReport(payload.report);
    if (!report.ok) return report;

    const agents = [];
    const inputAgents = agentsRaw.value.slice(0, MAX_AGENTS);
    for (let i = 0; i < inputAgents.length; i += 1) {
        const agent = parseAgent(inputAgents[i], i);
        if (!agent.ok) return agent;
        agents.push(agent.value);
    }
    agents.sort((a, b) => {
        const an = a.name.toLowerCase(), bn = b.name.toLowerCase();
        return (an < bn ? -1 : an > bn ? 1 : 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    });

    const reviews = [];
    const inputReviews = reviewsRaw.value.slice(0, MAX_REVIEWS);
    for (let i = 0; i < inputReviews.length; i += 1) {
        // A manual review can be queued before its bot is known, or fail
        // without resolving it. Never turn an unassigned row into an action.
        if (inputReviews[i]?.agentId === "") continue;
        const review = parseReview(inputReviews[i], i);
        if (!review.ok) return review;
        reviews.push(review.value);
    }
    reviews.sort((a, b) => (b.createdAt - a.createdAt) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

    const history = [];
    const inputHistory = historyRaw.value.slice(0, MAX_HISTORY);
    for (let i = 0; i < inputHistory.length; i += 1) {
        const entry = parseHistory(inputHistory[i], i);
        if (!entry.ok) return entry;
        history.push(entry.value);
    }
    history.sort((a, b) => (b.createdAt - a.createdAt) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

    const audits = [];
    const inputAudits = auditsRaw.value.slice(0, MAX_AUDITS);
    for (let i = 0; i < inputAudits.length; i += 1) {
        const audit = parseAudit(inputAudits[i], i);
        if (!audit.ok) return audit;
        audits.push(audit.value);
    }
    audits.sort((a, b) => (b.createdAt - a.createdAt) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

    const groups = [];
    const inputGroups = groupsRaw.value.slice(0, MAX_GROUPS);
    for (let i = 0; i < inputGroups.length; i += 1) {
        const group = parseGroup(inputGroups[i], i);
        if (!group.ok) return group;
        groups.push(group.value);
    }

    let files = 0;
    for (const agent of agents) files += agent.files.length;
    const proposed = reviews.filter((review) => review.status === "proposed").length;
    return {
        ok: true,
        value: {
            agents,
            reviews,
            history,
            audits,
            groups,
            report: report.value,
            automation: automation.value,
            counts: {
                agents: agents.length,
                files,
                reviews: reviews.length,
                proposed,
                history: history.length,
            },
        },
    };
}

// True only for the bounded editable allowlist: MEMORY.md, AGENTS.md, topics/*.md and
// .agents/skills/<name>/SKILL.md, using the exact relative form the backend inventories.
function isEditablePath(value) {
    if (typeof value !== "string" || value === "" || value.length > MAX_PATH) return false;
    if (badText(value, false)) return false;
    if (value === "MEMORY.md" || value === "AGENTS.md") return true;
    return TOPIC_PATH.test(value) || SKILL_PATH.test(value);
}

/** Existing inventoried files explicitly marked editable:true and inside the allowlist. */
function editableFilesFor(agents, agentId) {
    const list = Array.isArray(agents) ? agents : [];
    const agent = list.find((item) => item && item.id === agentId);
    if (!agent || !Array.isArray(agent.files)) return [];
    return agent.files.filter((file) => file && file.editable === true && isEditablePath(file.path));
}

function confidenceText(value) {
    if (typeof value === "number" && Number.isFinite(value)) return String(value);
    if (typeof value === "string" && value.trim() !== "") return value;
    return "Sin informar";
}

/** An allowed history entry with content on both sides. External changes on paths other
 *  than MEMORY.md are reported by the backend as author "unknown"; they are not offered. */
function isRevertibleEntry(entry) {
    if (!entry || typeof entry !== "object") return false;
    if (!isEditablePath(entry.path)) return false;
    if (typeof entry.before !== "string" || entry.before.trim() === "") return false;
    if (typeof entry.after !== "string" || entry.after.trim() === "") return false;
    if (entry.path !== "MEMORY.md" && (entry.author === "unknown" || entry.author === "automatic")) return false;
    return true;
}

function hashShort(value) {
    if (typeof value !== "string" || value === "") return "sin hash";
    return value.length <= 12 ? value : value.slice(0, 12) + "…";
}

function shortId(value) {
    if (typeof value !== "string" || value === "") return "";
    return value.length <= 24 ? value : value.slice(0, 12) + "…" + value.slice(-6);
}

function statusLabel(value) {
    return STATUS_LABEL[value] || String(value || "");
}

function statusTone(value) {
    return STATUS_TONE[value] || "muted";
}

function auditStatusLabel(value) {
    return AUDIT_STATUS_LABEL[value] || String(value || "");
}

function auditStatusTone(value) {
    return AUDIT_STATUS_TONE[value] || "muted";
}

function severityLabel(value) {
    return SEVERITY_LABEL[value] || String(value || "");
}

function canAct(status) {
    return status === "proposed";
}

/** Limited preview for long before/after texts; full text stays in the model. */
function previewText(value, limit) {
    const text = typeof value === "string" ? value : "";
    const max = Number.isInteger(limit) && limit > 0 ? limit : 1600;
    if (text.length <= max) return { text, truncated: false };
    let cut = text.slice(0, max);
    if (/[\uD800-\uDBFF]$/.test(cut)) cut = cut.slice(0, -1);
    return { text: cut, truncated: true };
}

function readableVersion(agentId, path, hash) {
    return typeof agentId === "string" && /^bot-[a-z0-9][a-z0-9._-]*$/.test(agentId) &&
        agentId !== "bot-observer" && typeof hash === "string" && /^[a-f0-9]{64}$/.test(hash) &&
        (isEditablePath(path) || path === "archive.md");
}

module.exports = {
    readableVersion,
    badText,
    MAX_AGENTS,
    MAX_FILES,
    MAX_REVIEWS,
    MAX_HISTORY,
    MAX_AUDITS,
    MAX_FINDINGS,
    MAX_GROUPS,
    MAX_ADDITION,
    MAX_KEY,
    MAX_TEXT,
    STATUSES,
    parseOverview,
    isEditablePath,
    editableFilesFor,
    isRevertibleEntry,
    confidenceText,
    hashShort,
    shortId,
    statusLabel,
    statusTone,
    auditStatusLabel,
    auditStatusTone,
    severityLabel,
    canAct,
    previewText,
};

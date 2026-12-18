// Manifest and source-hygiene checks for the independent plugin. They do not start Rune.
"use strict";
const test = require("node:test");
const a = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const client = require("../plugin/activity-client");

const root = path.join(__dirname, "..");
const pluginDir = path.join(root, "plugin");

function walk(dir, out) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full, out);
        else out.push(full);
    }
    return out;
}

test("the manifest declares the independent id, entry and global token Store", () => {
    const toml = fs.readFileSync(path.join(pluginDir, "plugin.toml"), "utf8");
    a.match(toml, /^id = "rune-observer"$/m);
    a.match(toml, /^name = "Observador"$/m);
    a.match(toml, /^capabilities = \["network"\]$/m);
    a.match(toml, /^version = "0\.5\.0"$/m);
    a.match(toml, /^contract = "1\.15"$/m);
    a.match(toml, /^entry = "init\.js"$/m);
    a.match(toml, /^name = "observerSettings"$/m);
    a.equal(toml.includes("scope = \"session\""), false);
});

test("init.js is a window plugin that delegates to the panel module", () => {
    const init = fs.readFileSync(path.join(pluginDir, "init.js"), "utf8");
    a.match(init, /require\("@opencode\/plugin"\)/);
    a.match(init, /defineWindow/);
    a.match(init, /require\("\.\/observer-panel"\)/);
    a.match(init, /observer\(ctx\)/);
});

test("the default endpoint is private and the token travels as Bearer", () => {
    a.equal(client.DEFAULT_BASE_URL, "http://127.0.0.1:8790");
    const spec = client.requestSpec("secret-token");
    a.equal(spec.ok, true);
    a.equal(spec.value.url, "http://127.0.0.1:8790/v1/activity");
    a.equal(spec.value.headers.Authorization, "Bearer secret-token");
    a.equal(spec.value.url.includes("secret-token"), false);
});

test("production sources do not log, spawn processes or read environment credentials", () => {
    const files = walk(pluginDir, []).filter((file) => file.endsWith(".js"));
    a.ok(files.length >= 8);
    for (const file of files) {
        const source = fs.readFileSync(file, "utf8");
        a.equal(/console\./.test(source), false, file);
        a.equal(/child_process/.test(source), false, file);
        a.equal(/process\.env/.test(source), false, file);
        a.equal(/require\(["'](?:node:)?(?:http|https)["']\)/.test(source), false, file);
        a.equal(/\bnew URL\b|\bURLSearchParams\b/.test(source), false, file);
        a.equal(/Bearer\s+[A-Za-z0-9._~+/=-]{16,}/.test(source), false, file);
    }
});

test("the panel keeps one global Store name and the view uses a secure token field", () => {
    const panel = fs.readFileSync(path.join(pluginDir, "observer-panel.js"), "utf8");
    const view = fs.readFileSync(path.join(pluginDir, "observer-view.js"), "utf8");
    a.match(panel, /const PANEL = "observer";/);
    a.match(panel, /const STORE = "observerSettings";/);
    a.match(view, /secure: true/);
    a.match(view, /obs-token/);
    a.match(view, /No se envía|no se muestra|Bearer a/);
});

test("the dashboard uses Rune’s side panel, not an overlay or a settings route", () => {
    const panel = fs.readFileSync(path.join(pluginDir, "observer-panel.js"), "utf8");
    a.match(panel, /AddPanel/);
    a.match(panel, /AddSettingsPage/);
    a.doesNotMatch(panel, /AddSlot|OpenSettings|AddDialog/);
    a.equal(/Process\.RunAsync/.test(panel), false);
});

test("the parallel endpoints are present with the same Bearer isolation", () => {
    const client = fs.readFileSync(path.join(pluginDir, "overview-client.js"), "utf8");
    const model = fs.readFileSync(path.join(pluginDir, "overview-model.js"), "utf8");
    for (const path of ["/v1/overview", "/v1/review", "/v1/propose", "/v1/approve", "/v1/reject", "/v1/revert"]) {
        a.ok(client.includes(path), path);
    }
    a.match(client, /Authorization: "Bearer " \+ token\.trim\(\)/);
    a.match(model, /MEMORY\.md/);
});

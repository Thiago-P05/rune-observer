// Minimal light/dark palette for the Observador panel. The host Theme service is optional:
// every read is guarded and a host without it keeps the dark palette, as the other local
// plugins do.
"use strict";

const chrome = {
    dark: {
        paper: "#100c10", bar: "#161116", card: "#261e26", rowAlt: "#1b151b", rim: "#463645",
        ink: "#f6eff5", muted: "#bfb0bc", faint: "#8f7f8c", chip: "#2e252c",
        accent: "#efb4d6", accentBg: "#2e1a26",
        success: "#a4d58f", warning: "#edc47d", warningBg: "#332a1c",
        error: "#ffb4a4", errorBg: "#3a1f24",
    },
    light: {
        paper: "#ffffff", bar: "#ffffff", card: "#ffffff", rowAlt: "#f8f5f9", rim: "#d6ccd9",
        ink: "#16111a", muted: "#5d5363", faint: "#7a707f", chip: "#f3eff5",
        accent: "#a8286f", accentBg: "#fbe9f3",
        success: "#38721a", warning: "#8a5900", warningBg: "#fff4d6",
        error: "#b3261e", errorBg: "#fdecea",
    },
};

function pick(table, dark) {
    return dark ? table.dark : table.light;
}

function watch(ctx, onChange) {
    let service = null;
    try { service = ctx.GetService("Theme") || null; } catch (_) { service = null; }
    try {
        if (service && service.Changed && typeof service.Changed.Connect === "function" && onChange) {
            service.Changed.Connect(() => { try { onChange(); } catch (_) { /* the next render reads it */ } });
        }
    } catch (_) { /* the scheme is also re-read on every render */ }
    function dark(view) {
        try {
            if (service && typeof service.IsDark === "function") {
                const value = service.IsDark();
                if (typeof value === "boolean") return value;
            }
        } catch (_) { /* fall through */ }
        if (view && typeof view.dark === "boolean") return view.dark;
        return true;
    }
    return { dark };
}

module.exports = { chrome, pick, watch };

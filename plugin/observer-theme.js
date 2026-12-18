// Minimal light/dark palette for the Observador panel. The host Theme service is optional:
// every read is guarded and a host without it keeps the dark palette, as the other local
// plugins do.
"use strict";

const chrome = {
    dark: {
        paper: "#000000", bar: "#000000", card: "#1a1a1a", rowAlt: "#101010", rim: "#262626",
        ink: "#fafafa", muted: "#b3b3b3", faint: "#919191", chip: "#262626",
        accent: "#eeeeee", accentBg: "#222222",
        success: "#a4d58f", warning: "#edc47d", warningBg: "#332a1c",
        error: "#ffb4a4", errorBg: "#1a1a1a",
        hover: "#202020", avatarInk: "#0b0b0b",
    },
    light: {
        paper: "#ffffff", bar: "#ffffff", card: "#ffffff", rowAlt: "#f7f7f7", rim: "#dedede",
        ink: "#171717", muted: "#545454", faint: "#707070", chip: "#f1f1f1",
        accent: "#262626", accentBg: "#eeeeee",
        success: "#38721a", warning: "#8a5900", warningBg: "#fff4d6",
        error: "#b3261e", errorBg: "#fafafa",
        hover: "#f3f3f3", avatarInk: "#0b0b0b",
    },
};

// Agent avatars: a soft circle with the initial, the same color for the same name in both
// schemes (as Bots keeps one color per bot). Light enough for dark ink on either background.
const avatars = ["#f6b26b", "#8ec5ff", "#9fd8a4", "#f4a7a7", "#c7b5f0", "#86d1c7", "#f5a8cf", "#e6cf7a"];

function avatarColor(name) {
    const text = typeof name === "string" ? name : "";
    let hash = 0;
    for (let i = 0; i < text.length; i += 1) hash = (hash * 31 + text.charCodeAt(i)) >>> 0;
    return avatars[hash % avatars.length];
}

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

module.exports = { chrome, pick, watch, avatars, avatarColor };

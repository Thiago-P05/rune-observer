"use strict";
const test = require("node:test");
const a = require("node:assert/strict");
const { changes } = require("../plugin/observer-diff");

test("show removed and added words with their original line numbers", () => {
    a.deepEqual(changes("Inicio\nUsar rojo aquí\nFinal", "Inicio\nUsar verde aquí\nFinal"), {
        left: [{ line: 2, text: "rojo" }], right: [{ line: 2, text: "verde" }],
    });
});
test("insertions, deletions, long prefixes and no-op comparisons", () => {
    const p = "unchanged\n".repeat(5000);
    a.deepEqual(changes(p, p), { left: [], right: [] });
    a.deepEqual(changes(p, p + "🙂"), { left: [], right: [{ line: 5001, text: "🙂" }] });
    a.deepEqual(changes("a\nb\nc", "a\nc"), { left: [{ line: 2, text: "b\n" }], right: [] });
    a.equal(changes("a\n".repeat(5000), "b\n".repeat(5000)).left.length, 1);
});
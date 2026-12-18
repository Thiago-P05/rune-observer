"use strict";

// Only align the middle that actually changed. Bound the table even for
// generated documents; very large rewrites fall back to a single range.
function changes(before, after) {
    const left = [], right = [];
    function align(a, b, emit) {
        let i = 0, j = 0, m = a.length, n = b.length;
        while (i < m && j < n && a[i] === b[j]) { i++; j++; }
        while (m > i && n > j && a[m - 1] === b[n - 1]) { m--; n--; }
        if (i === m && j === n) return;
        if (i === m || j === n || (m - i + 1) * (n - j + 1) > 120000) {
            emit(i, m, j, n);
            return;
        }
        const width = n - j + 1;
        const table = new Array((m - i + 1) * width).fill(0);
        const offset = i * width + j;
        for (let x = m - 1; x >= i; x--) {
            for (let y = n - 1; y >= j; y--) {
                const k = x * width + y - offset;
                table[k] = a[x] === b[y] ? 1 + table[k + width + 1] :
                    Math.max(table[k + width], table[k + 1]);
            }
        }
        while (i < m || j < n) {
            const x = i, y = j;
            while ((i < m || j < n) && !(i < m && j < n && a[i] === b[j])) {
                const k = i * width + j - offset;
                if (j === n || (i < m && table[k + width] >= table[k + 1])) i++;
                else j++;
            }
            if (x !== i || y !== j) emit(x, i, y, j);
            if (i < m && j < n) { i++; j++; }
        }
    }
    const lines = s => s.match(/[^\n]*\n|[^\n]+$/g) || [];
    const words = s => s.match(/\s+|[A-Za-z0-9_À-ÿ]+|[^A-Za-z0-9_À-ÿ\s]+/g) || [];
    const a = lines(before), b = lines(after);
    function add(list, line, text) {
        if (text) list.push({ line: line + 1, text });
    }
    align(a, b, (i, m, j, n) => {
        if (m - i === n - j && m - i <= 50) {
            for (let k = 0; k < m - i; k++) {
                const old = words(a[i + k]), next = words(b[j + k]);
                align(old, next, (x, u, y, v) => {
                    add(left, i + k, old.slice(x, u).join(""));
                    add(right, j + k, next.slice(y, v).join(""));
                });
            }
        } else {
            add(left, i, a.slice(i, m).join(""));
            add(right, j, b.slice(j, n).join(""));
        }
    });
    return { left, right };
}

module.exports = { changes };
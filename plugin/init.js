const plugin = require("@opencode/plugin");
const observer = require("./observer-panel");

module.exports = plugin.defineWindow((ctx) => {
    observer(ctx);
});

const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");
const Debugging = require("../modules/debugging.module");

test("db.active gates both server logging paths and tracing", t => {
    const db = new Debugging();
    const log = t.mock.method(console, "log", () => {});
    const trace = t.mock.method(console, "trace", () => {});
    db.trace = true;
    db.log("silent");
    db.logl(1, "also silent");
    assert.equal(log.mock.callCount(), 0);
    assert.equal(trace.mock.callCount(), 0);
    db.active = true;
    db.log("enabled");
    assert.equal(log.mock.callCount(), 1);
    assert.equal(trace.mock.callCount(), 1);
});

for (const root of ["html", "html_new"]) {
    test(root + " browser debug output follows the server setting without affecting errors", () => {
        const db = new Debugging();
        const logs = [], errors = [];
        const context = vm.createContext({ console: {
            log: (...args) => logs.push(args), error: message => errors.push(message)
        } });
        const read = file => fs.readFileSync(require.resolve("../" + root + "/" + file), "utf8");
        for (const page of ["conductor", "jamalong", "aiselector", "phonedance"]) {
            assert.match(read(page + ".html"), /src="\.\/js\/debug.js"/);
            assert.doesNotMatch(read("js/" + page + ".js"), /^\s*console\.log\(/m);
        }
        vm.runInContext(read("js/classes/orchestra.js") +
            '\nconst orchestra = new Orchestra(); orchestra.ws = {wsready:true, send() {}};', context);
        for (const active of [false, true, false]) {
            db.active = active;
            vm.runInContext(db.browserScript(), context);
            vm.runInContext('orchestra.message("test", 1); console.error("error");', context);
        }
        assert.equal(logs.length, 1);
        assert.equal(errors.length, 3);
    });
}

test("configured filters apply to the full message, file output and traces", t => {
    const db = new Debugging({ "db.active": true, "db.trace": true, "db.filter": "note", "db.filterout": "skip" });
    const log = t.mock.method(console, "log", () => {});
    const trace = t.mock.method(console, "trace", () => {});
    const files = [];
    db.logs = { active: true, write: (...args) => files.push(args) };
    db.log("beat");
    db.log("sending", "note");
    db.logl(1, "note", "skip");
    db.logl(1, "note", 42);
    assert.deepEqual(files, [["sending", "note"], ["note", 42]]);
    assert.equal(log.mock.callCount(), 2);
    assert.equal(trace.mock.callCount(), 2);
});

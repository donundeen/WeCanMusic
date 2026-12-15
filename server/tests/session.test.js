const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const Persistence = require("../modules/persistence.module.js");
const Performance = require("../modules/performance.module.js");
const Score = require("../modules/scorereader.module.js");
const Transport = require("../modules/rttransport.module.js");
const Router = require("../modules/router.websocketrouter.module.js");
const OscRouter = require("../modules/router.oscrouter.module.js");
const restoreSession = require("../modules/session.module.js");

async function fixture(t) {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "wcm-session-"));
    t.after(() => fs.rm(dir, { recursive: true, force: true }));
    const scoreDir = path.join(dir, "scores");
    const performanceDir = path.join(dir, "performances");
    await fs.mkdir(scoreDir);
    await fs.mkdir(performanceDir);
    await fs.writeFile(path.join(scoreDir, "A"), "1:1 C M");
    await fs.writeFile(path.join(scoreDir, "B"), "1:1 G m");
    return async function restart() {
        const persistence = new Persistence({ persistenceDir: path.join(dir, "persistence") });
        const score = new Score({});
        score.scoreDir = scoreDir;
        const transport = new Transport({});
        const orchestra = {
            getPerformanceData() { return {}; },
            loadPerformanceData(data) { this.loaded = data; },
            allInstrumentSetValue(key, value) { this[key] = value; }
        };
        const performance = new Performance();
        Object.assign(performance, { score, transport, orchestra, performanceDir });
        await restoreSession({ persistence, performance, defaultScore: "A", defaultBpm: 120 });
        const router = new Router({ score, transport, performance, orchestra, socket: { sendMessage() {} } });
        async function send(address, data) {
            router._onMessage({ address, data });
            await score.pending;
        }
        return { persistence, score, transport, performance, orchestra, send };
    };
}

test("restart restores a standalone score and BPM even after a rename", async t => {
    const restart = await fixture(t);
    const first = await restart();
    assert.deepEqual(first.persistence.getJSON("session"), { scoreName: "A", performanceName: null, bpm: 120 });
    await first.send("loadScore", "B");
    await first.send("renameScore", { scoreName: "B", newName: "Bridge" });
    await first.send("setBpm", { bpm: 137 });
    const next = await restart();
    assert.equal(next.score.scoreFilename, "Bridge");
    assert.equal(next.score.scoreText, "1:1 G m");
    assert.equal(next.performance.performanceFile, null);
    assert.equal(next.transport.bpm, 137);
    assert.equal(next.orchestra.bpm, 137);
});

test("restart restores performance, score, tempo and settings for late instruments", async t => {
    const restart = await fixture(t);
    const first = await restart();
    const show = {
        score: { scoreFilename: "B" }, transport: { bpm: 93 },
        orchestra: { Keys: { midiVol: 0 } }
    };
    await fs.writeFile(first.performance.file("Show"), JSON.stringify(show));
    await first.send("loadPerformance", "Show");
    await first.send("duplicatePerformance", { performanceName: "Show" });
    await first.send("setBpm", { bpm: 101 });
    await first.send("loadScore", "A");
    const next = await restart();
    assert.equal(next.performance.performanceFile, "Show2");
    assert.equal(next.score.scoreFilename, "A");
    assert.equal(next.transport.bpm, 101);
    assert.deepEqual(next.orchestra.loaded, show.orchestra);
    const router = new OscRouter({ performance: next.performance });
    let settings;
    router.restoreInstrument("Keys", { loadPerformanceData(data) { settings = data; } });
    assert.deepEqual(settings, { midiVol: 0 });
    await next.send("deletePerformance", { performanceName: "Show2" });
    const original = await restart();
    assert.equal(original.performance.performanceFile, "Show");
    assert.equal(original.transport.bpm, 93);
    assert.equal(original.score.scoreFilename, "B");
    await original.send("deletePerformance", { performanceName: "Show" });
    const last = await restart();
    assert.equal(last.performance.performanceFile, null);
    assert.equal(last.score.scoreFilename, "B");
    assert.equal(last.transport.bpm, 93);
});

test("missing files and malformed session state fall back without losing valid tempo", async t => {
    const restart = await fixture(t);
    const first = await restart();
    first.persistence.saveJSON("session", { scoreName: "Gone", performanceName: "Gone", bpm: 87 });
    const next = await restart();
    assert.equal(next.score.scoreFilename, "A");
    assert.equal(next.performance.performanceFile, null);
    assert.equal(next.transport.bpm, 87);
    await fs.writeFile(next.persistence.generateFilename("session"), "{");
    const clean = await restart();
    assert.equal(clean.transport.bpm, 120);
    assert.equal(clean.score.scoreFilename, "A");
});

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
        const transport = new Transport({});
        const score = new Score({ transport });
        score.scoreDir = scoreDir;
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
    // Both performances originally referenced B, whose tempo was changed to 101.
    assert.equal(original.performance.saved.transport.bpm, 93);
    assert.equal(original.transport.bpm, 101);
    assert.equal(original.score.scoreFilename, "B");
    await original.send("deletePerformance", { performanceName: "Show" });
    const last = await restart();
    assert.equal(last.performance.performanceFile, null);
    assert.equal(last.score.scoreFilename, "B");
    assert.equal(last.transport.bpm, 101);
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

test("score tempo survives edits, duplication, switching, deletion and a conflicting session", async t => {
    const restart = await fixture(t);
    const { send, score, transport, orchestra, persistence } = await restart();
    await send("setBpm", { bpm: 88 });
    await send("saveScore", { scoreName: "A", text: "1:1 E m" });
    await send("duplicateScore", { scoreName: "A" });
    assert.equal(await fs.readFile(score.file("A2"), "utf8"), "# bpm: 88\n1:1 E m\n2:1 tostart");
    await send("setBpm", { bpm: 144 });
    await send("loadScore", "A");
    assert.equal(transport.bpm, 88);
    assert.equal(orchestra.bpm, 88);
    assert.equal(score.scoreText, "1:1 E m");
    await send("loadScore", "A2");
    assert.equal(transport.bpm, 144);
    await send("deleteScore", { scoreName: "A" }); // stale action
    assert.equal(score.scoreFilename, "A2");
    await send("loadScore", "A");
    await send("deleteScore", { scoreName: "A" });
    assert.equal(score.scoreFilename, "A2");
    assert.equal(transport.bpm, 144);
    persistence.saveJSON("session", { scoreName: "A2", performanceName: null, bpm: 75 });
    const next = await restart();
    assert.equal(next.transport.bpm, 144);
    assert.equal(next.score.scoreText, "1:1 E m");
});

test("legacy scores keep the live tempo until saved and new empty scores carry it", async t => {
    const restart = await fixture(t);
    const { send, score, transport } = await restart();
    await send("setBpm", { bpm: 95 });
    await send("loadScore", "B");
    assert.equal(transport.bpm, 95);
    assert.equal(await fs.readFile(score.file("B"), "utf8"), "1:1 G m");
    await send("saveScore", { scoreName: "B", text: "2:1 F M" });
    assert.equal(await fs.readFile(score.file("B"), "utf8"), "# bpm: 95\n2:1 F M\n3:1 tostart");
    await send("deleteScore", { scoreName: "B" });
    await send("deleteScore", { scoreName: "A" });
    await send("setBpm", { bpm: 110 });
    await send("createScore", { newName: "Fresh" });
    assert.equal(await fs.readFile(score.file("Fresh"), "utf8"), "# bpm: 110\n2:1 tostart");
    assert.equal(score.scoreText, "");
});

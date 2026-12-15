const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const Performance = require("../modules/performance.module.js");
const Score = require("../modules/scorereader.module.js");
const Transport = require("../modules/rttransport.module.js");
const Router = require("../modules/router.websocketrouter.module.js");

async function fixture(t) {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "wcm-performances-"));
    t.after(() => fs.rm(dir, { recursive: true, force: true }));
    const transport = new Transport({});
    const score = new Score({ transport });
    score.scoreDir = path.join(dir, "scores");
    await fs.mkdir(score.scoreDir);
    await fs.writeFile(score.file("A"), "1:1 C M");
    await fs.writeFile(score.file("B"), "1:1 D m");
    await score.run("loadScore", "A");
    transport.updateBpm(120);
    const orchestra = {
        configPropMap: {}, allInstrumentSetValue() {},
        volume: 64,
        udpInstrumentSetValue(id, prop, value) { this.volume = value; },
        getPerformanceData() { return { keyboard: { midiVol: this.volume } }; },
        loadPerformanceData(data) { this.volume = data.keyboard?.midiVol ?? 64; }
    };
    const performance = new Performance();
    Object.assign(performance, { score, transport, orchestra, performanceDir: dir });
    const errors = [];
    performance.onError = reason => errors.push(reason);
    const router = new Router({
        score, performance, transport, orchestra, socket: { sendMessage() {} },
        udpPort: { send() {} }, osc: { timeTag() {} }
    });
    const send = (address, data) => router._onMessage({ address, data });
    const read = async name => JSON.parse(await fs.readFile(performance.file(name), "utf8"));
    return { performance, score, transport, orchestra, send, read, errors };
}

test("BPM, UDP and score changes save in order before a performance switch", async t => {
    const { performance, score, transport, orchestra, send, read, errors } = await fixture(t);
    send("createPerformance", { newName: "Set.json" });
    send("setBpm", { bpm: 150 });
    send("loadScore", "B");
    send("duplicatePerformance", { performanceName: "Set.json" });
    send("setBpm", { bpm: 96 });
    send("instrVal", { instrType: "udp", id: "keyboard", var: "midiVol", val: 0 });
    send("renameScore", { scoreName: "B", newName: "Bridge" });
    await score.pending;
    assert.equal(performance.performanceFile, "Set2.json");
    assert.equal((await read("Set2.json")).score.scoreFilename, "Bridge");
    assert.equal((await read("Set2.json")).orchestra.keyboard.midiVol, 0);
    assert.equal((await read("Set.json")).transport.bpm, 150);
    send("loadScore", "A");
    send("loadPerformance", "Set.json");
    await score.pending;
    assert.equal(transport.bpm, 150);
    assert.equal(orchestra.volume, 64);
    assert.equal(performance.missingScore, "B");
    send("setBpm", { bpm: 127 });
    await score.pending;
    assert.equal((await read("Set.json")).score.scoreFilename, "B");
    send("loadScore", "Bridge");
    send("loadPerformance", "Set2.json");
    await score.pending;
    assert.equal((await read("Set.json")).score.scoreFilename, "Bridge");
    assert.equal(transport.bpm, 150); // Set2 now references A, which was saved at 150.
    assert.equal(orchestra.volume, 0);
    assert.equal(score.scoreFilename, "A");
    assert.equal(score.scoreText, "1:1 C M");
    assert.deepEqual(errors, []);
});

test("performance rename, duplicate and deletion use the current file and never overwrite", async t => {
    const { performance: p, score } = await fixture(t);
    const act = (action, newName) => p.run(action, { performanceName: p.performanceFile, newName });
    await act("createPerformance", "Show");
    await act("renamePerformance", "Show_2603011245");
    await act("duplicatePerformance");
    assert.equal(p.performanceFile, "Show2_2603011245");
    await assert.rejects(act("renamePerformance", "../outside"));
    await assert.rejects(act("renamePerformance", "Show_2603011245"), { code: "EEXIST" });
    await assert.rejects(p.run("deletePerformance", { performanceName: "Show_2603011245" }));
    await act("deletePerformance");
    assert.equal(p.performanceFile, "Show_2603011245");
    await act("deletePerformance");
    assert.equal(p.performanceFile, null);
    assert.equal(score.scoreFilename, "A");
    assert.deepEqual(await p.getPerformanceList(), []);
});

test("invalid loads preserve the active performance and autosaves retain disconnected devices", async t => {
    const { performance: p, score, transport, read, send } = await fixture(t);
    const data = p.snapshot();
    data.orchestra.offline = { midiVol: 10 };
    await fs.writeFile(p.file("Concert"), JSON.stringify(data));
    await p.run("loadPerformance", "Concert");
    await fs.writeFile(p.file("broken"), "{");
    await assert.rejects(p.run("loadPerformance", "broken"));
    await assert.rejects(p.run("loadPerformance", "../something"));
    assert.equal(p.performanceFile, "Concert");
    assert.equal(transport.bpm, 120);
    send("setBpm", { bpm: 180 });
    await score.pending;
    assert.equal((await read("Concert")).orchestra.offline.midiVol, 10);
});

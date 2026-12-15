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

test("SoundFont selection follows performances and survives unavailable banks", async t => {
    const { performance, orchestra, read } = await fixture(t);
    const Library = require("../modules/soundfont-library.module");
    const directory = path.join(performance.performanceDir, "fonts");
    await fs.mkdir(path.join(directory, "nested"), { recursive: true });
    // Minimal RIFF preset header with one program and a terminal record.
    const bank = Buffer.alloc(108);
    bank.write("RIFF");
    bank.writeUInt32LE(100, 4);
    bank.write("sfbkLIST", 8);
    bank.writeUInt32LE(88, 16);
    bank.write("pdtaphdr", 20);
    bank.writeUInt32LE(76, 28);
    bank.write("Piano", 32);
    const first = path.join(directory, "one.sf2");
    const second = "nested/Two Banks.SF3";
    await fs.writeFile(first, bank);
    await fs.writeFile(path.join(directory, second), bank);
    await fs.writeFile(first + ".voicelist.json", "[]");
    await fs.symlink(first, path.join(directory, "link.sf2"));
    const switched = [];
    const messages = {};
    const library = performance.soundfonts = new Library({
        directory, orchestra,
        synth: {
            resolveSoundfont: async () => path.join(directory, "old/one.sf2"),
            useSoundfont: async file => switched.push(file)
        },
        socket: { sendMessage(key, data) { messages[key] = data; } }
    });
    await library.initialize();
    await performance.run("createPerformance", { newName: "A.json" });
    assert.equal((await read("A.json")).soundfont, "one.sf2");
    await performance.run("duplicatePerformance", { performanceName: "A.json" });
    const performanceName = performance.performanceFile;
    await performance.selectSoundfont({ performanceName, id: second });
    assert.deepEqual(messages.soundfonts.files, [second, "one.sf2"]);
    assert.deepEqual(messages.voiceList, [[0, 0, "Piano"]]);
    assert.equal((await read(performanceName)).soundfont, second);
    await performance.run("loadPerformance", "A.json");
    await performance.selectSoundfont({ performanceName, id: second });
    assert.match(messages.soundfonts.error, /Performance changed/);
    await performance.selectSoundfont({ performanceName: "A.json", id: "../one.sf2" });
    assert.match(messages.soundfonts.error, /unavailable/);
    await performance.run("loadPerformance", performanceName);
    assert.deepEqual(switched, [path.join(directory, second), first, path.join(directory, second)]);
    await performance.run("loadPerformance", "A.json");
    await fs.unlink(path.join(directory, second));
    await performance.run("loadPerformance", performanceName);
    assert.match(messages.soundfonts.error, /Could not restore/);
    await performance.change(() => { orchestra.volume = 42; });
    assert.equal((await read(performanceName)).soundfont, second);
    assert.equal(library.selected, "one.sf2");
});

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const vm = require("node:vm");
const { performance: clock } = require("node:perf_hooks");
const Orchestra = require("../modules/orchestra.module");
const Theory = require("../modules/theory.theoryengine.module");
const Transport = require("../modules/rttransport.module");
const Drawboxes = require("../modules/drawboxes.module");
const Performance = require("../modules/performance.module");
const Score = require("../modules/scorereader.module");
const Router = require("../modules/router.websocketrouter.module");

function setup(t) {
    const orchestra = new Orchestra({});
    const transport = new Transport({});
    const messages = {};
    const socket = { sendMessage(key, value) { messages[key] = value; } };
    const boxes = new Drawboxes(orchestra, socket);
    transport.onPlaybackChange = (...args) => boxes.transport(...args);
    transport.updateBpm(120);
    t.after(() => transport.stop());
    return { transport, orchestra, boxes, socket, messages };
}

test("strokes interpolate in both directions and replace a vertical column", async () => {
    for (const dir of ["html", "html_new"]) {
        const source = await fs.readFile(path.join(__dirname, "..", dir, "js/classes/drawbox.js"), "utf8");
        const draw = vm.runInNewContext(source + "\ndrawStroke");
        const points = Array(1025).fill(null);
        draw(points, { x: 0, y: 0 }, { x: 1024, y: 1024 });
        assert.ok(points.every((y, x) => y === x));
        draw(points, { x: 1024, y: 0 }, { x: 512, y: 1024 });
        assert.equal(points[768], 512);
        draw(points, { x: 768, y: 512 }, { x: 768, y: 0 });
        assert.deepEqual(points.slice(767, 770), [514, 0, 510]);
    }
});

test("the server samples both endpoints, skips gaps and preserves phase across tempo and pause", t => {
    let now = 0;
    t.mock.method(clock, "now", () => now);
    const { transport, boxes, messages } = setup(t);
    const box = boxes.add();
    const values = [];
    box.noteTrigger = () => values.push(box.sensorValue);
    box.points[0] = 0;
    box.points[100] = 700;
    box.points[512] = 432;
    box.points[1024] = 1024;
    transport.start();
    now = 500;
    transport.updateBpm(60);
    assert.equal(messages.drawboxCursors.drawbox1, 256);
    now = 1500;
    boxes.tick(now);
    assert.equal(messages.drawboxCursors.drawbox1, 512);
    transport.pause();
    assert.equal(boxes.timer, null);
    now += 3000;
    transport.start();
    now += 1999;
    boxes.tick(now);
    assert.equal(messages.drawboxCursors.drawbox1, 1024);
    boxes.tick(++now, true);
    assert.deepEqual(values, [0, 700, 432, 1024, 0]);
    transport.stop();
    assert.equal(messages.drawboxCursors.drawbox1, 0);
    assert.equal(box.sensorValue, false);
});

test("a rising line plays the current harmony through the local MIDI path", t => {
    const { boxes, orchestra } = setup(t);
    const theory = orchestra.theoryEngine = new Theory({});
    theory.setMidiListCallback(() => {});
    theory.runSetter("C M");
    const notes = [];
    orchestra.midiHardwareEngine = { send() {}, makeNote(...args) { notes.push(args); } };
    const box = boxes.add();
    box.configure("points", Array.from({ length: 1025 }, (_, i) => i));
    box.configure("midiMin", 60);
    box.configure("midiMax", 72);
    box.configure("beats", 1);
    box.read(0);
    box.read(1);
    assert.deepEqual(notes.map(n => n[1]), [64, 67, 72, 60]);
    assert.ok(notes.every(([channel, , velocity, duration]) =>
        channel === 0 && velocity > 0 && velocity <= 127 && duration === 250));
    assert.throws(() => box.configure("points", Array(1025).fill(1025)));
    assert.throws(() => box.configure("beats", 0));
});

test("WebSocket edits save drawings and MIDI settings per performance and release removed boxes", async t => {
    const { transport, orchestra, boxes, socket } = setup(t);
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "wcm-draw-"));
    t.after(() => fs.rm(dir, { recursive: true, force: true }));
    const score = new Score({ transport });
    score.scoreFilename = null;
    const perf = new Performance();
    Object.assign(perf, { score, orchestra, transport, performanceDir: dir, drawboxes: boxes });
    const router = new Router({ score, performance: perf, orchestra, socket, transport });
    const send = (address, data) => router._onMessage({ address, data });
    const edit = (key, value) => send("instrVal", { id: "drawbox1", instrType: "drawbox", var: key, val: value });
    await perf.run("createPerformance", { newName: "A.json" });
    send("addDrawbox", 1);
    send("addDrawbox", 1);
    const points = Array(1025).fill(null);
    points[1024] = 0;
    edit("points", points);
    edit("beats", 9);
    edit("midiChannel", 5);
    edit("midiVoice", "1:42");
    edit("midiVol", 0);
    await score.pending;
    const saved = JSON.parse(await fs.readFile(perf.file("A.json"), "utf8"));
    assert.equal(saved.drawboxes.length, 2);
    assert.deepEqual(saved.drawboxes[0].points, points);
    assert.equal(saved.drawboxes[0].beats, 9);
    assert.equal(saved.drawboxes[0].midiVoice, "1:42");
    assert.equal(saved.drawboxes[0].midiChannel, 5);
    assert.equal(saved.drawboxes[0].midiVol, 0);
    const duplicate = await perf.run("duplicatePerformance", { performanceName: "A.json" });
    edit("remove", true);
    await score.pending;
    assert.equal(boxes.boxes.size, 1);
    assert.ok(orchestra.channelPool.includes(5));
    await perf.run("loadPerformance", "A.json");
    assert.deepEqual(boxes.snapshot(), saved.drawboxes);
    await perf.run("loadPerformance", duplicate);
    assert.deepEqual(Object.keys(orchestra.localInstruments), ["drawbox2"]);
    delete saved.drawboxes;
    await fs.writeFile(perf.file("Legacy.json"), JSON.stringify(saved));
    await perf.run("loadPerformance", "Legacy.json");
    assert.equal(boxes.boxes.size, 0);
    assert.equal(new Set(orchestra.channelPool).size, 11);
});

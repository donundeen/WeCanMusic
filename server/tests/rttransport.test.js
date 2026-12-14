const test = require("node:test");
const assert = require("node:assert/strict");
const { performance } = require("perf_hooks");
const Transport = require("../modules/rttransport.module");

test("fractional deadlines survive early timers, stalls and tempo changes", (t) => {
    let now = 0;
    t.mock.method(performance, "now", () => now);
    const transport = new Transport({});
    const beats = [];
    transport.setBeatCallback(count => beats.push(count));
    transport.updateBpm(60000 / 500.5);
    transport.start();
    t.after(() => transport.stop());

    function fire(time) {
        now = time;
        clearTimeout(transport.interval);
        transport.tick();
    }

    fire(500);
    assert.deepEqual(beats, []);
    fire(505);
    assert.equal(transport.nextBeatAt, 1001);
    fire(2200);
    assert.deepEqual(beats, [1, 2]);
    assert.equal(transport.nextBeatAt, 2502.5);

    now = 2252.25;
    transport.updateBpm(120);
    assert.equal(transport.nextBeatAt, now + 250);
    transport.pause();
    assert.equal(transport.interval, false);
    transport.start();
    assert.equal(transport.nextBeatAt, now + 500);
    transport.stop();
    assert.equal(transport.beatCount, 0);
});

test("quantization shares beat deadlines, skips stalls and tracks live BPM", t => {
    let now = 0;
    t.mock.method(performance, "now", () => now);
    const transport = new Transport({});
    t.after(() => transport.stop());
    transport.updateBpm(120);
    const events = [];
    transport.startCallback = () => {
        transport.quantizeTime = ["N16", "N83", "unknown"];
        now += 10;
    };
    transport.quantizeCallback = () => events.push("quantize");
    transport.setBeatCallback(() => events.push("beat"));
    transport.start();
    const deadlines = () => transport.quantizeIntervals.map(slot => slot.nextAt);
    assert.deepEqual(deadlines(), [125, 500 / 3]);

    function fire(time) {
        now = time;
        transport.tick();
        return events.splice(0);
    }

    assert.deepEqual(fire(124), []);
    assert.deepEqual(fire(128), ["quantize"]);
    assert.deepEqual(fire(166), []);
    assert.deepEqual(fire(167), ["quantize"]);
    assert.deepEqual(fire(500), ["beat", "quantize", "quantize"]);
    assert.deepEqual(fire(1510), ["beat", "quantize", "quantize"]);
    now = 1550;
    transport.updateBpm(60);
    assert.equal(deadlines()[0], 1700);
    assert.ok(Math.abs(deadlines()[1] - (1550 + 700 / 3)) < 1e-6);
    assert.deepEqual(fire(1700), ["quantize"]);
    transport.stopQuantize();
    assert.deepEqual(fire(1900), []);
    assert.deepEqual(fire(2450), ["beat"]);
    transport.startQuantize();
    transport.pause();
    assert.equal(transport.interval, false);
    assert.deepEqual(deadlines(), []);
    transport.start();
    transport.stop();
    assert.equal(transport.interval, false);
    assert.deepEqual(deadlines(), []);
});

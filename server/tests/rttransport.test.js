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

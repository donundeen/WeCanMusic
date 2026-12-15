const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

for (const root of ["html", "html_new"]) for (const page of ["conductor", "aiselector"]) test(root + "/" + page + " transport controls", () => {
    const html = fs.readFileSync(require.resolve("../" + root + "/" + page + ".html"), "utf8");
    const source = fs.readFileSync(require.resolve("../" + root + "/js/classes/transport.js"), "utf8");
    const elements = {};
    const container = {
        querySelector(selector) {
            assert.ok([...html.matchAll(/class="([^"]+)"/g)].some(match =>
                match[1].split(/\s+/).includes(selector.slice(1))));
            return elements[selector] ??= {};
        }
    };
    const id = source.match(/new Transport\("([^"]+)"\)/)[1];
    assert.ok(html.includes('id="' + id + '"'));
    const sent = [];
    const update = vm.runInNewContext(source + "\nconnectTransport(send)", {
        send: address => sent.push(address),
        id,
        document: {
            getElementById: key => key === id ? container : null,
            querySelector: selector => container.querySelector(selector.split(" ")[1])
        },
        $: (selector, parent) => ({ click(fn) { parent.querySelector(selector).click = fn; },
            on(event, fn) { parent.querySelector(selector)[event] = fn; } })
    });
    for (const action of ["stop", "play", "pause"]) {
        elements["." + action].click();
        assert.equal(sent.pop(), action);
    }
    update({ address: "currentChord", data: "Abm7" });
    assert.equal(elements[".chordValue"].textContent, "Abm7");
    assert.match(html, /Tap Tempo<\/button>\s*<button class="mno"[^>]*title="all midi notes off"[^>]*>MNO<\/button>/);
    assert.equal(elements[".mno"].click, undefined);
    elements[".mno"].dblclick();
    assert.deepEqual(sent, ["allNotesOff"]);
    if (root === "html") return;
    update({ address: "curBeat", data: [27, 7, 3] });
    assert.equal(elements[".measureValue"].textContent, "007");
    assert.equal(elements[".beatValue"].textContent, "03");
    update({ address: "curBeat", data: [0, 1234, 12] });
    assert.equal(elements[".measureValue"].textContent, "1234");
    assert.equal(elements[".beatValue"].textContent, "12");
});

test("tempo changes reach the transport, instruments and connected clients", () => {
    const Router = require("../modules/router.websocketrouter.module.js");
    const messages = [];
    const changes = [];
    const router = new Router({
        socket: { sendMessage: (...args) => messages.push(args) },
        transport: { bpm: 120, updateBpm(value) { this.bpm = value; } },
        orchestra: { allInstrumentSetValue: (...args) => changes.push(args) }
    });
    for (const bpm of [0, -1, NaN, 1000, 1.5, 144]) {
        router._onMessage({ address: "setBpm", data: { bpm } });
    }
    assert.equal(router.transport.bpm, 144);
    assert.deepEqual(changes, [["bpm", 144]]);
    assert.deepEqual(messages, [["bpm", 144]]);
});

for (const root of ["html", "html_new"]) {
    test(root + " uses only the latest interval across button and Space taps, ignoring repeats and long gaps", () => {
        const script = fs.readFileSync(require.resolve("../" + root + "/js/classes/transport.js"), "utf8");
        const field = {};
        const button = { classList: { add() {}, remove() {} } };
        const changes = [];
        let now = 0;
        vm.runInNewContext(script.slice(script.indexOf("const tempo ="), script.indexOf("transport.playClicked")), {
            document: { querySelector: selector => selector.endsWith(".bpm") ? field : button },
            performance: { now: () => now },
            setTimeout, clearTimeout,
            message: (address, data) => changes.push([address, data.bpm])
        });
        const space = { key: " ", preventDefault() {}, stopPropagation() {} };
        button.onclick();
        now = 250;
        field.onkeydown({ ...space, repeat: true });
        now = 500;
        field.onkeydown(space);
        now = 1200;
        button.onclick();
        now = 5000;
        field.onkeydown(space);
        now = 6000;
        field.onkeydown(space);
        assert.deepEqual(changes, [["setBpm", 120], ["setBpm", 86], ["setBpm", 60]]);
        assert.equal(field.value, 60);
    });
}

test("Reset sends MIDI reset to the orchestra's current output after replacement", () => {
    const Orchestra = require("../modules/orchestra.module.js");
    const Router = require("../modules/router.websocketrouter.module.js");
    const orchestra = new Orchestra({}, {});
    const messages = [];
    const initial = { send: command => messages.push(["initial", command]) };
    const router = new Router({ orchestra, midiHardwareEngine: initial });
    const reset = () => router._onMessage({ address: "reset", data: 1 });

    reset(); // No output configured yet.
    orchestra.midiHardwareEngine = initial;
    reset();
    orchestra.midiHardwareEngine = { send: command => messages.push(["current", command]) };
    reset();
    assert.deepEqual(messages, [["initial", "reset"], ["current", "reset"]]);
});

test("MNO clears queued notes and silences every MIDI channel without resetting", () => {
    const MidiOuts = require("../modules/midi.midiouts.module.js");
    const Router = require("../modules/router.websocketrouter.module.js");
    const messages = [];
    const engine = Object.create(MidiOuts.prototype);
    engine.makeNoteQueue = [{ note: 60 }];
    engine.midiHardwareEngines = [{ send: (...args) => messages.push(args) }];
    const router = new Router({ orchestra: { midiHardwareEngine: engine } });
    router._onMessage({ address: "allNotesOff", data: 1 });
    assert.deepEqual(engine.makeNoteQueue, []);
    assert.equal(messages.length, 32);
    for (let channel = 0; channel < 16; channel++) {
        assert.deepEqual(messages[2 * channel], ["cc", { channel, controller: 123, value: 0 }]);
        assert.deepEqual(messages[2 * channel + 1], ["cc", { channel, controller: 120, value: 0 }]);
    }
});

test("live and score chords resolve to the same names sent to newly opened pages", () => {
    const Theory = require("../modules/theory.theoryengine.module.js");
    const Router = require("../modules/router.websocketrouter.module.js");
    const theory = new Theory({ db: {} });
    const changes = [];
    const messages = [];
    theory.setMidiListCallback(() => {});
    theory.chordChanged = name => changes.push(name);
    const router = new Router({
        db: {}, score: {}, theory, transport: { bpm: 120 },
        orchestra: { allLocalInstruments() {}, allUDPInstruments() {} },
        socket: { sendMessage: (...args) => messages.push(args) }
    });
    router._onMessage({ address: "chord", data: "Ab m7" });
    assert.equal(changes.at(-1), "Abm7");
    theory.runSetter("F 7", "fromScore");
    assert.equal(changes.at(-1), "F7");
    theory.runSetter("D minorpentatonic");
    router._onMessage({ address: "chord", data: "C majorpentatonic" });
    theory.runSetter("Bb blues");
    assert.deepEqual(changes, ["Abm7", "F7", "DmP", "CMP", "BbB"]);
    router._onMessage({ address: "ready", data: "READY NOW" });
    assert.deepEqual(messages.find(([address]) => address === "currentChord"), ["currentChord", "BbB"]);
    theory.runSetter("G m");
    assert.equal(changes.at(-1), "Gm");
});

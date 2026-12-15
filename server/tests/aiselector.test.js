const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

function touchDocument() {
    const listeners = {};
    return {
        addEventListener(name, handler) { listeners[name] = handler; },
        pair(first, second) {
            const touches = [first, second].map((target, identifier) => ({ target, identifier }));
            let prevented = 0;
            const preventDefault = () => prevented++;
            listeners.touchstart({ touches: [touches[0]], preventDefault });
            assert.equal(prevented, 0);
            listeners.touchstart({ touches, preventDefault });
            for (const touch of touches) {
                listeners.touchend({ changedTouches: [touch], cancelable: true, preventDefault });
            }
            assert.equal(prevented, 3);
        }
    };
}

test("chord slots save silently and restore wheel position with one send", () => {
    const slots = Array.from({ length: 5 }, () => ({
        classList: { toggle() {} },
        getAttribute(name) { return this[name]; },
        setAttribute(name, value) { this[name] = value; },
        addEventListener(name, handler) { this[name] = handler; }
    }));
    const labels = {};
    const svg = {
        addEventListener() {},
        getElementById(id) {
            return labels[id] ??= { childNodes: [{}], children: [{}] };
        }
    };
    const sent = [];
    let socket;
    const page = {
        connectTransport: () => () => {},
        window: { addEventListener() {}, location: new URL("http://localhost/aiselector.html") },
        document: {
            querySelectorAll: selector => selector === ".prevChord" ? slots : [svg],
            getElementById: () => svg,
            ...touchDocument()
        },
        WebSocket: class {
            constructor() { socket = this; }
            send(raw) {
                const msg = JSON.parse(raw);
                if (msg.address === "chord") sent.push(msg.data);
            }
        }
    };
    vm.runInNewContext(fs.readFileSync(require.resolve("../html_new/js/chordslots.js"), "utf8"), page);
    vm.runInNewContext(fs.readFileSync(require.resolve("../html_new/js/aiselector.js"), "utf8"), page);
    socket.onopen();
    const tap = (index, shiftKey = false) => slots[index].click({ shiftKey });
    const chord = () => ({ style: {}, classList: { add() {}, remove() {} } });
    const first = chord(), second = chord();
    tap(0, true);
    page.setChord("5", "7#9", first);
    tap(0);
    assert.equal(slots[0].textContent, "");
    tap(0, true);
    assert.equal(slots[0].textContent, "G 7#9");
    assert.deepEqual(sent, ["G 7#9"]);
    page.setMajRoot("b7");
    page.setChord("1", "M", second);
    tap(4, true);
    assert.equal(slots[4].textContent, "B♭ M");
    sent.length = 0;
    tap(0);
    assert.equal(labels.maj1.children[0].textContent, "C");
    assert.equal(first.style.fill, "red");
    assert.equal(slots[0]["aria-pressed"], "true");
    tap(4);
    assert.equal(labels.maj1.children[0].textContent, "B♭");
    assert.equal(second.style.fill, "red");
    assert.equal(slots[0]["aria-pressed"], "false");
    assert.deepEqual(sent, ["G 7#9", "Bb M"]);

    sent.length = 0;
    tap(0, true);
    assert.equal(slots[0].textContent, "B♭ M");
    assert.equal(slots[0]["aria-pressed"], "true");
    assert.deepEqual(sent, []);
    tap(0);
    assert.deepEqual(sent, ["Bb M"]);
    const source = { ...chord(), dataset: { root: "5", chord: "7" }, closest() { return this; } };
    page.document.pair(source, slots[0]);
    assert.equal(slots[0].textContent, "F 7");
    page.document.pair(slots[1], source);
    assert.equal(slots[1].textContent, "F 7");
    assert.deepEqual(sent, ["Bb M"]);
});

test("score slots insert on the selected beat and Shift-click saves without editing", () => {
    const storage = new Map([["wecanmusic.chord.0", JSON.stringify({ label: "B♭ M" })]]);
    const page = {
        window: {
            localStorage: { getItem: key => storage.get(key) ?? null, setItem: (key, data) => storage.set(key, data) },
            addEventListener() {}
        },
        document: touchDocument()
    };
    for (const file of ["chordslots", "classes/scoreeditor"]) {
        vm.runInNewContext(fs.readFileSync(require.resolve("../html_new/js/" + file + ".js"), "utf8"), page);
    }
    const score = vm.runInNewContext("Object.create(NewScore.prototype)", page);
    const button = { setAttribute() {}, addEventListener(name, fn) { this[name] = fn; } };
    const beats = ["G M", "D m", "", "", "C M", "E m", "", "F M"].map(innerText => ({ innerText }));
    let selected = null;
    score.barsContainer = {
        querySelector: selector => {
            assert.equal(selector, ".bar.selected .beat.selected-beat");
            return selected;
        },
        querySelectorAll: () => beats,
        contains: beat => beats.includes(beat)
    };
    let changes = 0;
    score.changeCallback = () => changes++;
    score.bindChordButtons([button]);
    assert.equal(button.textContent, "B♭ M");
    button.click({});
    selected = beats[5];
    button.click({});
    assert.equal(selected.innerText, "Bb M");
    assert.deepEqual(beats.slice(4).map(b => b.innerText), ["C M", "Bb M", "", "F M"]);
    assert.equal(changes, 1);
    selected = beats[2];
    button.click({ shiftKey: true });
    assert.equal(button.textContent, "D m");
    assert.equal(selected.innerText, "");
    selected = beats[6];
    button.click({ shiftKey: true });
    assert.equal(button.textContent, "Bb M");
    assert.equal(selected.innerText, "");
    selected = beats[0];
    button.click({ shiftKey: true });
    assert.equal(JSON.parse(storage.get("wecanmusic.chord.0")).label, "G M");
    beats[6].closest = () => beats[6];
    page.document.pair(button, beats[6]);
    assert.equal(button.textContent, "Bb M");
    beats[7].closest = () => beats[7];
    page.document.pair(beats[7], button);
    assert.equal(button.textContent, "F M");
    assert.equal(selected.innerText, "G M");
    assert.equal(changes, 1);
});

test("leaving a loaded beat to click a slot does not save unchanged text", () => {
    const source = fs.readFileSync(require.resolve("../html_new/js/classes/scoreeditor.js"), "utf8");
    const score = vm.runInNewContext(source + "\nObject.create(NewScore.prototype)");
    const beat = {
        innerText: "",
        classList: { remove() {} },
        addEventListener(name, fn) { this[name] = fn; }
    };
    let changes = 0;
    score.changeCallback = () => changes++;
    score.attachBarEvents({ addEventListener() {}, querySelectorAll: () => [beat] });
    beat.innerText = "G M";
    beat.focus();
    beat.blur();
    assert.equal(changes, 0);
    beat.focus();
    beat.innerText = "";
    beat.blur();
    assert.equal(changes, 1);
});

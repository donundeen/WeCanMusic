const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

test("Shift+arrows swap the selected measure when no beat is selected", () => {
    const document = { addEventListener(name, fn) { this[name] = fn; } };
    const source = fs.readFileSync(require.resolve("../html_new/js/classes/scoreeditor.js"), "utf8");
    const score = vm.runInNewContext(source + "\nObject.create(NewScore.prototype)", { document });
    const beat = { ...document };
    const bars = ["A", "B", "C"].map(name => ({
        ...document, name, number: {},
        querySelector() { return this.number; },
        querySelectorAll() { return [beat]; },
        get previousElementSibling() { return bars[bars.indexOf(this) - 1] || null; },
        get nextElementSibling() { return bars[bars.indexOf(this) + 1] || null; }
    }));
    const selected = bars[1];
    score.barsContainer = {
        ...document, children: bars,
        querySelector() { return null; },
        querySelectorAll(selector) { return selector === ".bar.selected" ? [selected] : bars; },
        insertBefore(node, ref) {
            bars.splice(bars.indexOf(node), 1);
            bars.splice(ref ? bars.indexOf(ref) : bars.length, 0, node);
        }
    };
    const saves = [];
    score.changeCallback = () => saves.push(bars.map(bar => bar.name).join(""));
    score.setupEventListeners();
    score.attachBarEvents(selected);
    score.barsContainer.focusin();
    function press(key, shiftKey = true) {
        let stopped = false, prevented = false;
        const event = { key, shiftKey, stopPropagation() { stopped = true; }, preventDefault() { prevented = true; } };
        beat.keydown(event);
        if (!stopped) document.keydown(event);
        assert.equal(prevented, shiftKey);
    }
    press("ArrowRight", false);
    press("ArrowRight");
    assert.equal(bars[2], selected);
    assert.equal(score.lastSelectedIndex, 2);
    press("ArrowRight");
    press("ArrowLeft");
    press("ArrowLeft");
    press("ArrowLeft");
    assert.equal(bars[0], selected);
    assert.equal(score.lastSelectedIndex, 0);
    assert.equal(selected.number.innerText, 1);
    assert.deepEqual(saves, ["ACB", "ABC", "BAC"]);
});

test("Shift+arrows swap only the selected beat and follow it across measures", () => {
    const document = { addEventListener(name, fn) { this[name] = fn; } };
    const source = fs.readFileSync(require.resolve("../html_new/js/classes/scoreeditor.js"), "utf8");
    const score = vm.runInNewContext(source + "\nObject.create(NewScore.prototype)", { document });
    function classes(...names) {
        const set = new Set(names);
        set.remove = (...items) => items.forEach(item => set.delete(item));
        return set;
    }
    const bars = [0, 1].map(() => ({ ...document, classList: classes() }));
    const beats = ["A", "B", "", "C"].map((innerText, i) => ({
        ...document, innerText, classList: classes(),
        closest(selector) { return selector === ".beat" ? this : bars[Math.floor(i / 2)]; }
    }));
    bars.forEach((bar, i) => {
        bar.querySelectorAll = () => beats.slice(i * 2, i * 2 + 2);
        score.attachBarEvents(bar);
    });
    const click = (index, shiftKey = false) => bars[Math.floor(index / 2)].click({ target: beats[index], shiftKey });
    const selected = () => beats.find(b => b.classList.has("selected-beat"));
    score.barsContainer = {
        ...document, children: bars, focus() {},
        querySelector: selected,
        querySelectorAll(selector) {
            if (selector === ".beat") return beats;
            if (selector === ".selected-beat") return beats.filter(b => b.classList.has("selected-beat"));
            return bars.filter(b => b.classList.has("selected"));
        }
    };
    const saves = [];
    score.changeCallback = () => saves.push(beats.map(b => b.innerText).join("|"));
    score.setupEventListeners();
    score.barsContainer.focusin();
    click(1);
    const press = key => document.keydown({ key, shiftKey: true, preventDefault() {} });
    press("ArrowRight");
    assert.equal(selected(), beats[2]);
    assert.equal(score.lastSelectedIndex, 1);
    assert.equal(bars[0].classList.has("selected"), false);
    assert.equal(bars[1].classList.has("selected"), true);
    press("ArrowRight");
    press("ArrowRight");
    press("ArrowLeft");
    press("ArrowLeft");
    assert.equal(selected(), beats[1]);
    assert.equal(score.lastSelectedIndex, 0);
    assert.deepEqual(saves, ["A||B|C", "A||C|B", "A||B|C", "A|B||C"]);

    const selection = () => beats.map(b => b.classList.has("selected-beat"));
    click(0);
    click(2, true);
    assert.deepEqual(selection(), [true, true, true, false]);
    press("ArrowRight");
    assert.equal(saves.at(-1), "C|A|B|");
    assert.deepEqual(selection(), [false, true, true, true]);
    press("ArrowRight");
    assert.equal(saves.length, 5);
    click(3);
    click(1, true);
    press("ArrowLeft");
    assert.equal(saves.at(-1), "A|B||C");
    assert.deepEqual(selection(), [true, true, true, false]);
    click(1, true);
    assert.deepEqual(selection(), [false, true, true, false]);
    click(3);
    assert.deepEqual(selection(), [false, false, false, true]);
    beats[3].click({});
    document.keydown({ key: "Escape", preventDefault() {} });
    assert.equal(selected(), undefined);
    assert.equal(score.beatAnchor, null);
    assert.equal(score.beatEnd, null);
    assert.equal(score.editingBeat, null);
    assert.equal(beats[3].contentEditable, false);
    assert.equal(bars[1].classList.has("selected"), true);
    assert.equal(bars[0].classList.has("selected"), false);
    assert.equal(saves.length, 6);
});

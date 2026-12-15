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

for (const root of ["html", "html_new"]) {
    test(root + " score shortcuts undo and redo typing, empty measures and deletion", () => {
        const container = {
            children: [],
            set innerHTML(value) { this.children = []; },
            get lastElementChild() { return this.children.at(-1); },
            addEventListener(event, handler) { this[event] = handler; },
            appendChild(child) { this.children.push(child); },
            insertBefore(child, ref) {
                this.children.splice(ref ? this.children.indexOf(ref) : this.children.length, 0, child);
            },
            focus() { this.focusin(); },
            querySelectorAll(selector) {
                const bars = this.children.filter(child => child.beats);
                if (selector === ".bar") return bars;
                if (selector === ".beat") return bars.flatMap(bar => bar.beats);
                return [];
            }
        };
        const document = {
            getElementById: () => container, addEventListener() {},
            createElement: () => ({ dataset: {} })
        };
        const source = fs.readFileSync(require.resolve("../" + root + "/js/classes/scoreeditor.js"), "utf8");
        const score = vm.runInNewContext(source + "\nnew NewScore('score')", { document });
        score.createBar = () => ({
            beats: Array.from({ length: 4 }, () => ({ innerText: "" })),
            querySelectorAll() { return this.beats; },
            querySelector() { return {}; }
        });
        const saves = [];
        score.changeCallback = () => saves.push(score.scoreToText());
        function commandZ(shiftKey = false) {
            let prevented = false;
            container.keydown({
                key: shiftKey ? "Z" : "z", metaKey: true, shiftKey,
                preventDefault() { prevented = true; }, stopPropagation() {}
            });
            assert.ok(prevented);
        }
        score.loadScore("a", "1:1 C M");
        container.children[0].beats[0].innerText = "D m";
        commandZ();
        commandZ(true);
        assert.deepEqual(saves, ["1:1 C M", "1:1 D m"]);
        assert.equal(container.lastElementChild.textContent, "tostart");
        assert.equal(container.lastElementChild.dataset.measure, 2);
        container.insertBefore(score.createBar(), score.loopBar);
        score.updateNumbers();
        assert.equal(container.lastElementChild.dataset.measure, 3);
        score.scoreChanged();
        assert.equal(score.scoreToText(true), "1:1 D m\n2:1");
        score.loadScore("a", "1:1 D m");
        commandZ();
        assert.equal(container.querySelectorAll(".bar").length, 1);
        assert.equal(container.lastElementChild.dataset.measure, 2);
        commandZ(true);
        assert.equal(container.querySelectorAll(".bar").length, 2);
        assert.equal(container.lastElementChild.dataset.measure, 3);
        container.children = [];
        score.updateNumbers();
        score.scoreChanged();
        commandZ();
        assert.equal(container.querySelectorAll(".bar").length, 2);
        assert.equal(container.lastElementChild.dataset.measure, 3);
        commandZ(true);
        assert.equal(container.querySelectorAll(".bar").length, 1);
        assert.equal(container.lastElementChild.dataset.measure, 2);
        commandZ();
        container.children[0].beats[0].innerText = "F 7";
        score.scoreChanged();
        commandZ(true);
        assert.equal(score.scoreToText(), "1:1 F 7");
        score.loadScore("b", "1:1 F 7");
        const count = saves.length;
        commandZ();
        assert.equal(saves.length, count);
    });
}

for (const root of ["html", "html_new"]) {
    test(root + " clipboard preserves empty beats and leaves text editing to the browser", () => {
        const source = fs.readFileSync(require.resolve("../" + root + "/js/classes/scoreeditor.js"), "utf8");
        const selection = { isCollapsed: true };
        const score = vm.runInNewContext(source + "\nObject.create(NewScore.prototype)", {
            window: { getSelection: () => selection }
        });
        const beats = ["C M", "", "G m", "", "D", "E", "F", ""].map(innerText => ({ innerText }));
        let selected = beats.slice(0, 3);
        score.barsContainer = {
            querySelectorAll(selector) {
                if (selector === ".beat") return beats;
                if (selector === ".selected-beat") return selected;
                return [];
            },
            querySelector() { return selected[0]; },
            focus() {}
        };
        const clipboard = new Map();
        const event = {
            clipboardData: { setData: (key, value) => clipboard.set(key, value), getData: key => clipboard.get(key) },
            preventDefault() { this.handled = true; }
        };
        score.copySelection(event);
        assert.equal(clipboard.get("text/plain"), "C M\t\tG m");
        selected = [beats[4]];
        let saves = 0;
        score.clearBeatSelection = score.updateNumbers = () => {};
        score.selectBeatRange = (start, end) => {
            assert.equal(start, beats[4]);
            assert.equal(end, beats[6]);
        };
        score.scoreChanged = () => saves++;
        score.pasteSelection(event);
        assert.deepEqual(beats.slice(4, 7).map(b => b.innerText), ["C M", "", "G m"]);
        assert.equal(saves, 1);
        selection.isCollapsed = false;
        selection.anchorNode = selection.focusNode = {};
        score.editingBeat = { contains: () => true };
        event.handled = false;
        score.copySelection(event);
        score.pasteSelection(event);
        assert.equal(event.handled, false);
        assert.equal(saves, 1);
    });
}

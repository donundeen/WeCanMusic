const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

for (const root of ["html", "html_new"]) {
    test(root + " keeps playback controls above the resizable panes", () => {
        const read = name => fs.readFileSync(require.resolve("../" + root + "/" + name), "utf8");
        const header = read("conductor.html").split("</header>")[0];
        assert.match(header, /id="transportDiv"/);
        assert.match(header, /id="synthPanel"/);
        assert.equal(header.match(/class="prevChord"/g).length, 5);
        assert.doesNotMatch(header, /id="scoreDivID"|id="orchestraDiv"/);
        const stored = new Map();
        const divider = {
            clientWidth: 16, clientHeight: 16,
            setAttribute(key, value) { this[key] = value; },
            setPointerCapture() {}, hasPointerCapture: () => true,
            getBoundingClientRect: () => ({ left: 550, top: 0 })
        };
        const workspace = {
            clientWidth: 1016, clientHeight: 516,
            getBoundingClientRect: () => ({ left: 0, top: 0 }),
            firstElementChild: {},
            style: { setProperty(key, value) { workspace.firstElementChild.offsetWidth = parseInt(value); } }
        };
        const media = { matches: false, addEventListener(key, fn) { this.change = fn; } };
        vm.runInNewContext(read("js/workspace.js"), {
            document: { querySelector: () => workspace, getElementById: () => divider },
            localStorage: { getItem: key => stored.get(key), setItem: (key, value) => stored.set(key, value) },
            matchMedia: () => media, ResizeObserver: class { observe() {} }
        });
        assert.equal(divider["aria-valuenow"], 55);
        divider.onpointerdown({ isPrimary: true, button: 0, clientX: 557 });
        divider.onpointermove({ clientX: 407 });
        divider.onlostpointercapture();
        assert.equal(divider["aria-valuenow"], 40);
        media.matches = true;
        media.change();
        assert.equal(divider["aria-orientation"], "horizontal");
        assert.equal(divider["aria-valuenow"], 55);
        media.matches = false;
        media.change();
        assert.equal(divider["aria-valuenow"], 40);
        divider.onkeydown({ key: "ArrowRight", preventDefault() {} });
        assert.equal(workspace.firstElementChild.offsetWidth, 424);
        divider.ondblclick();
        assert.equal(divider["aria-valuenow"], 55);
    });
}

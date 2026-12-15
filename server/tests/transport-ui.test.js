const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

test("conductor transport controls and position display", () => {
    const html = fs.readFileSync(require.resolve("../html_new/conductor.html"), "utf8");
    const script = fs.readFileSync(require.resolve("../html_new/js/conductor.js"), "utf8");
    const source = fs.readFileSync(require.resolve("../html_new/js/classes/transport.js"), "utf8");
    const elements = {};
    const container = {
        querySelector(selector) {
            assert.ok(html.includes('class="' + selector.slice(1) + '"'));
            return elements[selector] ??= {};
        }
    };
    const id = script.match(/new Transport\("([^"]+)"\)/)[1];
    assert.ok(html.includes('id="' + id + '"'));
    const transport = vm.runInNewContext(source + "\nnew Transport(id)", {
        id,
        document: { getElementById: key => key === id ? container : null },
        $: (selector, parent) => ({ click(fn) { parent.querySelector(selector).click = fn; } })
    });
    for (const action of ["stop", "play", "pause", "reset"]) {
        let count = 0;
        transport[action + "Clicked"] = () => count++;
        elements["." + action].click();
        assert.equal(count, 1);
    }
    transport.updateBeat(7, 3);
    assert.equal(elements[".measureValue"].textContent, "007");
    assert.equal(elements[".beatValue"].textContent, "03");
    transport.updateBeat(1234, 12);
    assert.equal(elements[".measureValue"].textContent, "1234");
    assert.equal(elements[".beatValue"].textContent, "12");
});

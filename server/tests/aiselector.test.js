const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

test("chord slots save silently and restore wheel position with one send", () => {
    const slots = Array.from({ length: 5 }, () => ({
        classList: { toggle() {} },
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
        window: { location: new URL("http://localhost/aiselector.html") },
        document: {
            querySelectorAll: selector => selector === ".prevChord" ? slots : [svg],
            getElementById: () => svg,
            addEventListener() {}
        },
        WebSocket: class {
            constructor() { socket = this; }
            send(raw) {
                const msg = JSON.parse(raw);
                if (msg.address === "chord") sent.push(msg.data);
            }
        }
    };
    vm.runInNewContext(fs.readFileSync(require.resolve("../html_new/js/aiselector.js"), "utf8"), page);
    socket.onopen();
    const tap = (index, timeStamp) => slots[index].click({ timeStamp });
    const chord = () => ({ style: {}, classList: { add() {}, remove() {} } });
    const first = chord(), second = chord();
    tap(0, 10);
    page.setChord("5", "7#9", first);
    tap(0, 100);
    tap(0, 700);
    assert.equal(slots[0].textContent, undefined);
    tap(0, 850);
    assert.equal(slots[0].textContent, "G 7#9");
    assert.deepEqual(sent, ["G 7#9"]);
    page.setMajRoot("b7");
    page.setChord("1", "M", second);
    tap(4, 1000);
    tap(4, 1100);
    assert.equal(slots[4].textContent, "B♭ M");
    sent.length = 0;
    tap(0, 1200);
    assert.equal(labels.maj1.children[0].textContent, "C");
    assert.equal(first.style.fill, "red");
    assert.equal(slots[0]["aria-pressed"], "true");
    tap(4, 1300);
    assert.equal(labels.maj1.children[0].textContent, "B♭");
    assert.equal(second.style.fill, "red");
    assert.equal(slots[0]["aria-pressed"], "false");
    assert.deepEqual(sent, ["G 7#9", "Bb M"]);
});

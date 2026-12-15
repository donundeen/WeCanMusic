const { format } = require("node:util");

class Debugging {
    constructor(config = {}) {
        this.active = config["db.active"] ?? false;
        this.show_levels = [1]; // debug levels to show. hide the others.
        this.trace = config["db.trace"] ?? false;
        this.filter = config["db.filter"] || "";
        this.filterout = config["db.filterout"] || "";
    }

    // Expose only the logging switch to the browser. Leave warnings and errors alone.
    browserScript() {
        return this.active
            ? "globalThis.wcmDebug = console.log.bind(console);"
            : "globalThis.wcmDebug = undefined;";
    }

    show(levels) {
        const merge = (a, b, predicate = (a, b) => a === b) => {
            const c = [...a]; // copy to avoid side effects
            // add all items from B to copy C if they're not already present
            b.forEach((bItem) => (c.some((cItem) => predicate(bItem, cItem)) ? null : c.push(bItem)))
            return c;
        }
        this.show_levels = merge(this.show_levels, levels);
    }

    hide(level) {
        this.show_levels = this.show_levels.filter(function (el) {
            return !level.includes(el);
        });
    }

    log(...args) {
        this.logl(1, ...args);
    }

    logl(level, ...args) {
        if (!this.active && !this.logs?.active) return;
        if (!this.show_levels.includes(level)) return;
        if (this.filter || this.filterout) {
            const message = format(...args);
            if (this.filter && !message.includes(this.filter)) return;
            if (this.filterout && message.includes(this.filterout)) return;
        }
        if (this.active) console.log(...args);
        this.logs?.write(...args);
        if (this.active && this.trace) console.trace();
    }

    testSynth(synth, bluetooth) {
        if (!this.active) { return; }

        this.log("speakerTest");
        let channel = 1;
        let note = 65;
        let velocity = 127;
        let duration = 500;
        let repeat = 750;

        let self = this;

        setInterval(function () {
            self.log("test note");
            synth
                .noteOn(channel, note, velocity)
                .wait(duration)
                .noteOff(channel, note);
        }, repeat);
    }

    bluetoothTest(bluetooth) {
        bluetooth.test();
    }
}

// Exporting the Debugging class
module.exports =  Debugging ;
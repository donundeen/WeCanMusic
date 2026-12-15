class Debugging {
    constructor() {
        this.active = false;
        this.show_levels = [1]; // debug levels to show. hide the others.
        this.trace = false; // if you should do a console.trace with the log statement
        this.filter = false; // if you should filter the message if it matches the filter
        this.filterout = false; // if you should filter out the message if it matches the filter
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

    log(text) {
        if (!this.active && !this.logs?.active) { return; }
        // if there is no filter, or the filter is in the text, log the message   
        // text is a string, or maybe an array of strings or ints and objects
        // or it might be a function , in which case it should fail the filter, 
        // but print if there is no filter
        if(typeof text == "function"){
            !this.filter ? this.logl(1, text) : null;
            return;
        }
        if(Array.isArray(text)){
            text = text.join(" ");
        }   else if(typeof text == "object"){
            text = JSON.stringify(text);
        } else if(typeof text == "number"){
            !this.filter ? this.logl(1, text) : null;
            return;
        }
        if(this.filterout && (text && text.includes(this.filterout))){
            return;
        }        
        if(!this.filter || (text && text.includes(this.filter))){
            this.logl(1, ...arguments);
        }
    }

    // log w category or level information, so we can conditionally display certain log info and not other
    logl(level, text) {
        if (!this.active && !this.logs?.active) { return; }
        var [level, ...rest] = arguments;

        if (this.show_levels.includes(level)) {
            if (this.active) console.log(...rest);
            this.logs?.write(...rest);
        }
        if (this.active && this.trace) {
            console.trace();
        }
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
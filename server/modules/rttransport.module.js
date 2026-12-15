const { performance } = require("perf_hooks");

// Advance from the original deadline, skipping elapsed slots after a stall.
function advanceDeadline(deadline, period, now) {
    return deadline + (Math.floor((now - deadline) / period) + 1) * period;
}

class Transport {
    constructor(options) {
        this.db = false;
        if(options.db){
            this.db = options.db;
        }
        this.play = false;
        this.bpm = false;
        this.beatCount = 0;
        this.bar = false;
        this.beat = false;
        this.interval = false;
        this.nextBeatAt = Infinity;
        this.tick = this.tick.bind(this);
        this.noteLengths = {};
        this.noteLengthValues = [];
        this.beatCallback = false;

        this.startCallback = false;
        this.stopCallback = false;
        this.pauseCallback = false;
        this.resetCallback = false;

        this.performanceProps = [
            {name: "bpm", type: "i"}
        ];
        this.performanceUpdateCallback = false; // callback that gets called when a performance data is updated
        this.performancePropUpdateCallback = false;

        this.quantizeTime = false; // or array of note length names ("QN, N16, N83, etc")
        this.quantizeCallback = false; // callback that gets called when a quantize time is reached
        this.quantizeIntervals = [];
    }

    getPerformanceData() {
        // gather the data in performanceProps and return it
        let perfData = {};
        for (let i = 0; i < this.performanceProps.length; i++) {
            perfData[this.performanceProps[i].name] = this[this.performanceProps[i].name];
        }
        return perfData;
    }

    loadPerformanceData(perfData) {
        // extract performanceProps data, 
        // set internally, 
        // and do any announcing you need to do
        for (let i = 0; i < this.performanceProps.length; i++) {
            this[this.performanceProps[i].name] = perfData[this.performanceProps[i].name];
            if (this.performancePropUpdateCallback) {
                this.performancePropUpdateCallback(this, this.performanceProps[i].name, this.performanceProps[i].type, this[this.performanceProps[i].name]);
            }
        }
        this.updateBpm(this.bpm);
        if (this.performanceUpdateCallback) {
            this.performanceUpdateCallback();
        }
    }

    bpmToMS(bpm) {
        return 60000 / bpm;
    }

    updateBpm(bpm) {
        this.db?.log?.("set bpm " + bpm);
        const period = this.bpmToMS(bpm);
        if (!Number.isFinite(period) || period <= 0) return;

        if (this.interval && period !== this.noteLengths.QN) {
            // Scale all remaining durations around the same instant.
            const now = performance.now();
            const ratio = period / this.noteLengths.QN;
            const rescale = deadline => now + Math.max(0, deadline - now) * ratio;
            this.nextBeatAt = rescale(this.nextBeatAt);
            for (const slot of this.quantizeIntervals) {
                slot.nextAt = rescale(slot.nextAt);
            }
            this.scheduleTick();
        }
        this.bpm = bpm;
        this.setNoteLengths();
        this.onPlaybackChange?.("tempo", bpm, performance.now());
        this.onBpmChanged?.();
    }

    setNoteLengths(){
        // set note constant lengths, depending on bpms
        this.noteLengthValues = [];
        this.noteLengths.QN = this.bpmToMS(this.bpm);
        this.noteLengths.WN = this.noteLengths.QN * 4;
        this.noteLengths.HN = this.noteLengths.QN * 2;
        this.noteLengths.N8 = this.noteLengths.QN / 2;
        this.noteLengths.N16 = this.noteLengths.QN / 4;
        this.noteLengths.QN3 = this.noteLengths.HN / 3;
        this.noteLengths.HN3 = this.noteLengths.WN / 3;
        this.noteLengths.N83 = this.noteLengths.QN / 3;
        this.noteLengthValues.push(this.noteLengths.QN);
        this.noteLengthValues.push(this.noteLengths.WN);
        this.noteLengthValues.push(this.noteLengths.HN);
        this.noteLengthValues.push(this.noteLengths.N8);
        this.noteLengthValues.push(this.noteLengths.N16);
        this.noteLengthValues.push(this.noteLengths.QN3);
        this.noteLengthValues.push(this.noteLengths.HN3);
        this.noteLengthValues.push(this.noteLengths.N83);
        this.noteLengthValues.sort(function(a, b){return a - b});        
    }  

    onBeat() {
        this.bar = Math.floor(this.beatCount / 4) + 1;
        this.beat = (this.beatCount % 4) + 1;
        this.beatCount++;
        if (this.beatCallback) {
            this.beatCallback(this.beatCount, this.bar, this.beat, this);
        } else {
//            this.db?.log?.("no callback");
        }
    }

    onQuantize(){
        if (this.quantizeCallback) {
            this.quantizeCallback(this);
        } else {
        }        
    }

    scheduleTick() {
        clearTimeout(this.interval);
        let deadline = this.nextBeatAt;
        for (const slot of this.quantizeIntervals) {
            deadline = Math.min(deadline, slot.nextAt);
        }
        const delay = deadline - performance.now();
        this.interval = Number.isFinite(delay)
            ? setTimeout(this.tick, Math.min(2147483647, Math.max(1, delay)))
            : false;
    }

    tick() {
        // Allow one nanosecond of rounding error where triplets meet beats.
        const now = performance.now() + 1e-6;
        const beatDue = now >= this.nextBeatAt;
        if (beatDue) {
            this.nextBeatAt = advanceDeadline(this.nextBeatAt, this.noteLengths.QN, now);
        }

        const slots = this.quantizeIntervals;
        let due = 0;
        for (const slot of slots) {
            if (now >= slot.nextAt) {
                slot.nextAt = advanceDeadline(slot.nextAt, this.noteLengths[slot.name], now);
                due++;
            }
        }

        // Early timer wakeups simply reschedule. Arm before callbacks so they
        // can pause, stop or change tempo without leaving an extra timer.
        this.scheduleTick();
        if (beatDue) this.onBeat();
        for (let i = 0; i < due && slots === this.quantizeIntervals; i++) {
            this.onQuantize();
        }
    }

    start() {
        const startedAt = performance.now();
        if (!Number.isFinite(this.nextBeatAt) && this.noteLengths.QN) {
            this.nextBeatAt = startedAt + this.noteLengths.QN;
        }
        if (this.startCallback) this.startCallback(this);
        this.startQuantize(startedAt);
        this.onPlaybackChange?.("start", this.bpm, startedAt);
    }

    startQuantize(startedAt = performance.now()) {
        const origin = Number.isFinite(this.nextBeatAt)
            ? this.nextBeatAt - this.noteLengths.QN
            : startedAt;
        this.quantizeIntervals = [];
        const names = typeof this.quantizeTime === "string"
            ? [this.quantizeTime] : this.quantizeTime || [];
        for (const name of names) {
            const period = this.noteLengths[name];
            if (Number.isFinite(period) && period > 0) {
                const nextAt = advanceDeadline(origin, period, Math.max(origin, startedAt));
                this.quantizeIntervals.push({ name, nextAt });
            }
        }
        this.scheduleTick();
    }

    stopQuantize() {
        this.quantizeIntervals = [];
        this.scheduleTick();
    }

    stop() {
        this.onPlaybackChange?.("stop", this.bpm, performance.now());
        this.nextBeatAt = Infinity;
        this.stopQuantize();
        this.reset();
        if (this.stopCallback) {
            this.stopCallback(this);
        }
    }

    pause() {
        this.onPlaybackChange?.("pause", this.bpm, performance.now());
        this.nextBeatAt = Infinity;
        this.stopQuantize();
        if (this.pauseCallback) {
            this.pauseCallback(this);
        }
    }

    reset() {
        this.beatCount = 0;
        if (this.resetCallback) {
            this.resetCallback(this);
        }
    }

    setBeatCallback(callback) {
        this.beatCallback = callback;
    }
}

// Export the Transport class
module.exports = Transport;
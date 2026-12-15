const LocalInstrument = require("./instrument.localinstrument.module");

const columns = 1025;
const limits = { midiMin: 127, midiMax: 127, midiNlen: 8, midiVol: 254, midiChannel: 15 };

class DrawboxInstrument extends LocalInstrument {
    constructor(options, config) {
        super({ ...options, inputMax: 1024 }, config);
        this.type = this._type = "drawbox";
        this.midiChannel = options.midiChannel;
        this.points = Array(columns).fill(null);
        this.beats = 4;
        this.startBeat = 0;
        this.lastColumn = null;
        this.configProps.push({ name: "midiChannel", type: "i" });
    }

    static valid(key, value) {
        if (key === "running") return typeof value === "boolean";
        if (key === "points") return Array.isArray(value) && value.length === columns &&
            value.every(y => y === null || (Number.isInteger(y) && y >= 0 && y <= 1024));
        if (key === "beats") return Number.isInteger(value) && value >= 1 && value <= 4096;
        if (key === "midiVoice") return typeof value === "string" && /^\d{1,5}:\d{1,3}$/.test(value)
            && Number(value.split(":")[1]) <= 127;
        return Object.hasOwn(limits, key) && Number.isInteger(value) && value >= 0 && value <= limits[key];
    }

    configure(key, value) {
        if (key === "reset") return this.resetInstrument();
        if (!DrawboxInstrument.valid(key, value)) throw new Error("Invalid drawbox setting.");
        this[key] = value;
        if (key === "beats") this.lastColumn = null;
        if (key === "midiChannel") {
            this.midiSetBankProgram();
            this.midiSetVolume();
        }
    }

    midiSetVolume() {
        // The conductor uses 0–254, but a MIDI controller is seven bits.
        if (this.midiHardwareEngine) this.midiHardwareEngine.send("cc", {
            controller: 7, value: Math.round(this.midiVol / 2), channel: this.midiChannel
        });
    }

    getPerformanceData() {
        return { ...super.getPerformanceData(), running: this.running, beats: this.beats, points: this.points };
    }

    setPlayback(running, position) {
        if (this.running === running) return;
        this.lastColumn = null;
        if (running) {
            this.startBeat = position;
            this.start();
        } else {
            this.stop();
            this.resetInstrument();
            this._previousPitch = null;
        }
    }

    read(position) {
        if (!this.running) return;
        // Process every crossed column, even when a timer tick spans several pixels.
        const end = Math.floor((position - this.startBeat) * columns / this.beats);
        const start = this.lastColumn === null ? end : Math.max(this.lastColumn + 1, end - columns + 1);
        for (let i = start; i <= end; i++) {
            const y = this.points[i % columns];
            if (y !== null) this.sensorValue = y;
        }
        this.lastColumn = end;
        return end % columns;
    }
}

module.exports = DrawboxInstrument;

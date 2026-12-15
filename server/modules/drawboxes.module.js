const { performance } = require("node:perf_hooks");
const DrawboxInstrument = require("./instrument.drawboxinstrument.module");

class Drawboxes {
    constructor(orchestra, socket) {
        this.orchestra = orchestra;
        this.socket = socket;
        this.boxes = new Map();
        this.anchor = null;
        this.elapsed = 0;
        this.bpm = 120;
        this.timer = null;
        this.lastFrame = -Infinity;
    }

    snapshot() {
        return Array.from(this.boxes.values(), box => box.getPerformanceData());
    }

    publish(now) {
        this.socket.sendMessage("drawboxes", this.snapshot());
        this.schedule(now);
    }

    add(data = {}) {
        const o = this.orchestra;
        let index = 1;
        while (o.localInstruments["drawbox" + index] || o.udpInstruments["drawbox" + index]) index++;
        const name = data.deviceName || "drawbox" + index;
        if (!/^drawbox[1-9]\d*$/.test(name) || o.localInstruments[name] || o.udpInstruments[name]) {
            throw new Error("Drawbox name is already in use or invalid.");
        }
        const channel = data.midiChannel ?? o.getChannel();
        if (data.midiChannel != null) this.reserve(channel);
        const box = new DrawboxInstrument({
            deviceName: name, midiChannel: channel, midiHardwareEngine: o.midiHardwareEngine,
            theoryEngine: o.theoryEngine, noteList: o.noteList, bpm: o.bpm,
            makeNoteCallback: o.makeNoteCallback
        }, o.config);
        for (const [key, value] of Object.entries(data)) {
            if (DrawboxInstrument.valid(key, value)) box.configure(key, value);
        }
        box.midiSetBankProgram();
        box.midiSetVolume();
        if (data.running !== false) box.start();
        o.localInstruments[name] = box;
        this.boxes.set(name, box);
        return box;
    }

    reserve(channel) {
        const pool = this.orchestra.channelPool;
        const index = pool.indexOf(channel);
        if (index >= 0) pool.splice(index, 1);
    }

    release(channel) {
        const o = this.orchestra;
        const used = [...Object.values(o.localInstruments), ...Object.values(o.udpInstruments)];
        if (o.allChannels.includes(channel) && !o.channelPool.includes(channel) &&
            !used.some(instrument => instrument.midiChannel === channel)) o.releaseChannel(channel);
    }

    setAllRunning(running) {
        const now = performance.now();
        const position = this.position(now);
        for (const box of this.boxes.values()) {
            // Rewind even the active loops so Start All synchronizes mixed states.
            box.setPlayback(false, position);
            if (running) box.setPlayback(true, position);
        }
        this.publish(now);
    }

    edit(id, key, value) {
        const box = this.boxes.get(id);
        if (!box) throw new Error("Drawbox no longer exists.");
        const channel = box.midiChannel;
        if (key === "running" && DrawboxInstrument.valid(key, value)) {
            box.setPlayback(value, this.position(performance.now()));
        } else if (key === "remove") {
            box.stop();
            this.boxes.delete(id);
            delete this.orchestra.localInstruments[id];
            this.release(channel);
        } else {
            box.configure(key, value);
            if (channel !== box.midiChannel) {
                this.reserve(box.midiChannel);
                this.release(channel);
            }
        }
        this.publish();
    }

    validate(data) {
        const names = new Set();
        if (!Array.isArray(data)) throw new Error("Invalid drawboxes.");
        for (const box of data) {
            const id = box?.deviceName;
            if (typeof id !== "string" || !/^drawbox[1-9]\d*$/.test(id) || names.has(id) ||
                (this.orchestra.localInstruments[id] && !this.boxes.has(id)) || this.orchestra.udpInstruments[id] ||
                (Object.hasOwn(box, "running") && typeof box.running !== "boolean") ||
                !["points", "beats", "midiChannel", "midiVoice", "midiMin", "midiMax", "midiVol", "midiNlen"]
                    .every(key => DrawboxInstrument.valid(key, box[key]))) throw new Error("Invalid drawbox data.");
            names.add(id);
        }
    }

    restore(data) {
        for (const [id, box] of this.boxes) {
            box.stop();
            delete this.orchestra.localInstruments[id];
            this.release(box.midiChannel);
        }
        this.boxes.clear();
        for (const settings of data) this.add(settings);
        this.publish();
    }

    // Anchor the playing time in beats so a tempo change preserves fractional progress.
    position(now) {
        return this.elapsed + (this.anchor === null ? 0 : (now - this.anchor) * this.bpm / 60000);
    }

    transport(action, bpm, now = performance.now()) {
        this.elapsed = this.position(now);
        this.bpm = bpm;
        if (action === "start" || this.anchor !== null) this.anchor = now;
        this.schedule(now);
    }

    schedule(now = performance.now()) {
        clearInterval(this.timer);
        this.timer = null;
        if (!this.boxes.size) return;
        this.tick(now, true);
        if (this.anchor !== null && [...this.boxes.values()].some(box => box.running)) {
            this.timer = setInterval(() => this.tick(performance.now()), 5);
        }
    }

    tick(now, force = false) {
        const position = this.position(now);
        const frame = force || now - this.lastFrame >= 32;
        const cursors = frame ? {} : null;
        for (const [id, box] of this.boxes) {
            if (this.anchor !== null) box.read(position);
            if (frame) cursors[id] = (box.lastColumn ?? 0) % box.points.length;
        }
        if (frame) {
            this.lastFrame = now;
            this.socket.sendMessage("drawboxCursors", cursors);
        }
    }
}

module.exports = Drawboxes;

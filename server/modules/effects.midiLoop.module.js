class MidiLoop{
    constructor(){
        this.name = "Loop Pedal";
        this.description = "A pedal that loops audio";
        this.type = "effect";
        this.mode = "waiting"; // waiting, recording, playing
        this.notelist = [];
        this.loopStartPos = null;
        this.loopEndPos = null;
        this.loopLengthBeats = null;
        this.playOriginPos = null;
        this.lastScheduleEnd = 0;
        this.playNoteCallback = null;
        this.timeoutTimers = [];
        this.transport = null;
        this._onBeat = this._onTransportBeat.bind(this);
    }

    setTransport(transport){
        if (this.transport) {
            this.transport.removeBeatListener(this._onBeat);
        }
        this.transport = transport;
    }

    _qnMs(){
        if (this.transport && this.transport.noteLengths && this.transport.noteLengths.QN) {
            return this.transport.noteLengths.QN;
        }
        return 500;
    }

    _position(){
        if (this.transport && typeof this.transport.getPosition === "function") {
            return this.transport.getPosition();
        }
        return performance.now() / this._qnMs();
    }

    pedalRecord(){
        if(this.mode == "waiting"){
            this.startRecording();
        }
        else if(this.mode == "recording"){
            this.stopRecording();
        }
        else if(this.mode == "playing"){
            this.stopPlaying();
            this.startRecording();
        }
    }

    pedalPlay(){
        if(this.mode == "waiting"){
            this.startPlaying();
        }
        else if(this.mode == "recording"){
            this.stopRecording();
            this.startPlaying();
        }else if(this.mode == "playing"){
            this.stopPlaying();
        }
    }

    stopPlaying(){
        this.mode = "waiting";
        if (this.transport) {
            this.transport.removeBeatListener(this._onBeat);
        }
        this._clearNoteTimeouts();
        this.playOriginPos = null;
        this.lastScheduleEnd = 0;
    }

    startRecording(){
        this.mode = "recording";
        this.notelist = [];
        this.loopStartPos = this._position();
        this.loopEndPos = null;
        this.loopLengthBeats = null;
    }

    stopRecording(){
        this.mode = "waiting";
        this.loopEndPos = this._position();
        this.loopLengthBeats = Math.max(this.loopEndPos - this.loopStartPos, 1e-3);
        for (let i = 0; i < this.notelist.length; i++) {
            if (this.notelist[i].offsetBeats >= this.loopLengthBeats) {
                this.notelist[i].offsetBeats = this.notelist[i].offsetBeats % this.loopLengthBeats;
            }
        }
    }

    startPlaying(){
        if (!this.loopLengthBeats || this.notelist.length === 0) {
            return;
        }
        this.mode = "playing";
        this._clearNoteTimeouts();
        this.playOriginPos = this._position();
        this.lastScheduleEnd = 0;
        if (this.transport) {
            this.transport.addBeatListener(this._onBeat);
        }
        // Fill from now until the next transport beat so playback starts immediately
        // without waiting, and without overlapping the upcoming beat window.
        const pos = this._position();
        const toNextBeat = Math.ceil(pos + 1e-9) - pos;
        this._scheduleUpTo(toNextBeat);
    }

    _onTransportBeat(){
        if (this.mode !== "playing") {
            return;
        }
        const elapsed = this._position() - this.playOriginPos;
        // Re-anchor every beat: schedule the next quarter-note of loop time.
        this._scheduleUpTo(elapsed + 1);
    }

    /**
     * Schedule notes whose loop offsets fall in [lastScheduleEnd, endElapsed),
     * measured in beats since play started. Windows may span more than one
     * loop cycle. Offsets are fractional — not snapped to the beat.
     */
    _scheduleUpTo(endElapsed){
        const loopLen = this.loopLengthBeats;
        const from = this.lastScheduleEnd;
        const to = endElapsed;
        if (!loopLen || to <= from) {
            return;
        }
        const qn = this._qnMs();
        for (let i = 0; i < this.notelist.length; i++) {
            const note = this.notelist[i];
            const off = note.offsetBeats;
            let k = Math.ceil((from - off) / loopLen - 1e-9);
            if (!isFinite(k)) {
                continue;
            }
            for (let abs = k * loopLen + off; abs < to; k++, abs = k * loopLen + off) {
                if (abs < from) {
                    continue;
                }
                const delayMs = (abs - (this._position() - this.playOriginPos)) * qn;
                const t = setTimeout(() => {
                    if (this.mode === "playing") {
                        this.playNote(note.channel, note.pitch, note.velocity, note.duration);
                    }
                }, Math.max(0, delayMs));
                this.timeoutTimers.push(t);
            }
        }
        this.lastScheduleEnd = to;
    }

    _clearNoteTimeouts(){
        for (let i = 0; i < this.timeoutTimers.length; i++) {
            clearTimeout(this.timeoutTimers[i]);
        }
        this.timeoutTimers = [];
    }

    playNote(channel,pitch, velocity, duration){
        if(this.playNoteCallback){
            this.playNoteCallback(channel, pitch, velocity, duration);
        }
    }

    noteIn(channel, pitch, velocity, duration){
        if (this.mode !== "recording") {
            return;
        }
        const offsetBeats = this._position() - this.loopStartPos;
        this.notelist.push({
            channel: channel,
            pitch: pitch,
            velocity: velocity,
            duration: duration,
            offsetBeats: offsetBeats
        });
    }
}

module.exports = MidiLoop;

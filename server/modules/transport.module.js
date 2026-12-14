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

        this.lastBeatWallTime = null;
        this.beatListeners = [];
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
        this.bpm = bpm;
        this.setNoteLengths();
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
        this.noteLengthValues.N83 = this.noteLengthValues.QN / 3;
        this.noteLengthValues.push(this.noteLengths.QN);
        this.noteLengthValues.push(this.noteLengths.WN);
        this.noteLengthValues.push(this.noteLengths.HN);
        this.noteLengthValues.push(this.noteLengths.N8);
        this.noteLengthValues.push(this.noteLengths.N16);
        this.noteLengthValues.push(this.noteLengths.QN3);
        this.noteLengthValues.push(this.noteLengths.HN3);
        this.noteLengthValues.push(this.noteLengthValues.N83);
        this.noteLengthValues.sort(function(a, b){return a - b});        
    }  

    onBeat() {
        this.bar = Math.floor(this.beatCount / 4) + 1;
        this.beat = (this.beatCount % 4) + 1;
        this.beatCount++;
        this.lastBeatWallTime = performance.now();
        if (this.beatCallback) {
            this.beatCallback(this.beatCount, this.bar, this.beat, this);
        } else {
//            this.db?.log?.("no callback");
        }
        for (let i = 0; i < this.beatListeners.length; i++) {
            this.beatListeners[i](this.beatCount, this.bar, this.beat, this);
        }
    }

    addBeatListener(fn) {
        if (fn && this.beatListeners.indexOf(fn) === -1) {
            this.beatListeners.push(fn);
        }
    }

    removeBeatListener(fn) {
        this.beatListeners = this.beatListeners.filter(function (f) { return f !== fn; });
    }

    /**
     * Musical position in quarter-note beats (can be fractional).
     * Beat 0 is transport start; each onBeat increments the integer part.
     * Fraction is time since the last beat / current QN length.
     * Notes do not have to land on the beat — the fraction keeps off-grid timing.
     */
    getPosition() {
        const qn = this.noteLengths && this.noteLengths.QN;
        if (!qn || this.lastBeatWallTime == null) {
            return Math.max(0, this.beatCount);
        }
        const frac = (performance.now() - this.lastBeatWallTime) / qn;
        return Math.max(0, (this.beatCount - 1) + Math.max(0, frac));
    }

    onQuantize(){
        if (this.quantizeCallback) {
            this.quantizeCallback(this);
        } else {
        }        
    }

    start() {
        if (!this.interval) {
            if (this.noteLengths.QN) {
                this.db?.log?.("Starting " + this.noteLengths.QN);
                this.interval = setInterval((function () { this.onBeat(); }).bind(this), this.noteLengths.QN);
            } else {
                this.db?.log?.("no BPM set");
                this.db?.log?.(this);
            }
        }
        if (this.startCallback) {
            this.startCallback(this);
        }
        this.startQuantize();
    }

    startQuantize(){
        if(this.quantizeTime){
            this.stopQuantize();
            for(let quantizeTime of this.quantizeTime){
                this.quantizeIntervals.push(setInterval((function () { this.onQuantize(); }).bind(this), this.noteLengths[quantizeTime]));
            }
        }
    }

    stopQuantize(){
        // Clear all intervals in the quantize_intervals array
        for (let interval of this.quantizeIntervals) {
            clearInterval(interval);
        }
        this.quantizeIntervals = [];
    }

    stop() {
        clearInterval(this.interval);
        this.interval = false;
        this.reset();
        if (this.stopCallback) {
            this.stopCallback(this);
        }
    }

    pause() {
        clearInterval(this.interval);
        this.interval = false;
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
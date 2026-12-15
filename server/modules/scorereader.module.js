const fs = require('node:fs/promises');
const documents = require('./documentfiles.module.js');

// The editor owns the music. A single generated measure follows it on disk
// and during playback, even for scores written before automatic looping.
function scoreMeasures(source) {
    let last = 0;
    let marker = 0;
    const lines = [];
    for (const line of source.split(/\r?\n/)) {
        const position = line.match(/^(\d+):(\d+)(?:\s+(.*))?$/);
        if (!position) {
            if (line.trim()) lines.push(line);
            continue;
        }
        const bar = Number(position[1]);
        const commands = (position[3] || "").trim().split(/\s+/);
        if (commands.includes("tostart")) {
            const music = commands.filter(command => command !== "tostart");
            if (!music.length) {
                marker = Math.max(marker, bar);
                continue;
            }
            lines.push(position[1] + ":" + position[2] + " " + music.join(" "));
        } else {
            lines.push(line);
        }
        last = Math.max(last, bar);
    }
    // Older scores can use the marker position alone to indicate empty bars.
    if (marker > last + 1 && marker > 2) {
        last = marker - 1;
        lines.push(last + ":1");
    }
    return { text: lines.join("\n"), loopBar: Math.max(1, last) + 1 };
}

function encodeScore(text, bpm) {
    const score = scoreMeasures(text);
    return (bpm ? "# bpm: " + bpm + "\n" : "") +
        (score.text ? score.text + "\n" : "") + score.loopBar + ":1 tostart";
}

class ScoreReader  {

    constructor(options){
        this.scoreFilename = false;
        this.scoreDir = false;
        this.parsedScore = false;
        this.scoreText = '';
        this.bpm = null;
        this.transport = options.transport;
        this.pending = Promise.resolve();
        this.messageCallback = false;
        this.db = false;
        if(options.db){
            this.db = options.db;
        }
    
        this.performanceProps = [
            {name:"scoreFilename", type:"s"}
        ];

        this.performanceUpdateCallback = false; // callback that gets called when a performance data is updated
        this.performancePropUpdateCallback = false;
}

    set scoreText(source) {
        const { text, loopBar } = scoreMeasures(source);
        this._scoreText = text;
        this.loopBar = loopBar;
    }

    get scoreText() {
        return this._scoreText;
    }

    getPerformanceData(){
        // gather the data in performanceProps and return it
        let perfData = {};
        for(let i = 0; i < this.performanceProps.length; i++){
            perfData[this.performanceProps[i].name] = this[this.performanceProps[i].name];
        }
        return perfData;
    }

    loadPerformanceData(perfData){
        return this.run("loadScore", perfData?.scoreFilename)
            .then(() => this.announcePerformanceScore()).catch(error => this.reportError(error));
    }

    announcePerformanceScore() {
        if (this.performancePropUpdateCallback) {
            this.performancePropUpdateCallback(this, "scoreFilename", "s", this.scoreFilename);
        }
        if (this.performanceUpdateCallback) this.performanceUpdateCallback(this);
    }

    reportError(error) {
        if (this.onError) this.onError(error.message);
        else console.error(error);
    }

    setMessageCallback(callback){
        this.messageCallback = callback;
    }

    setScoreDir(dir){
        this.scoreDir = dir;
    }

    listScores() {
        return documents.list(this.scoreDir);
    }

    getScoreList(callback) {
        return this.listScores().then(callback).catch(error => this.reportError(error));
    }

    file(name) {
        return documents.file(this.scoreDir, name);
    }

    openScore(callback) {
        return this.run("startup", this.scoreFilename).then(() => callback?.(this.scoreText))
            .catch(error => this.reportError(error));
    }

    // Keep edits, switches and file operations in the order they were requested.
    run(action, data, onSelectionChange) {
        return this.enqueue(async () => {
            const previous = this.scoreFilename;
            const result = await this.applyAction(action, data);
            if (previous !== result.scoreName || action === "loadScore") {
                this.onSelectionChanged?.();
                await onSelectionChange?.();
            }
            return result;
        });
    }

    enqueue(operation) {
        const result = this.pending.then(operation);
        this.pending = result.catch(() => {});
        return result;
    }

    async read(name) {
        if (!(await fs.lstat(this.file(name))).isFile()) throw new Error("Invalid score file.");
        const source = await fs.readFile(this.file(name), "utf8");
        const header = source.match(/^# bpm: (\d{1,3})(?:\r?\n|$)/);
        return {
            text: header ? source.slice(header[0].length) : source,
            bpm: Number(header?.[1]) || null
        };
    }

    // Called inside the same queue as edits and score switches.
    async saveBpm(bpm) {
        if (!this.scoreFilename || this.bpm === bpm) return;
        const file = this.file(this.scoreFilename);
        if (!(await fs.lstat(file)).isFile()) throw new Error("Invalid score file.");
        await documents.replace(file, encodeScore(this.scoreText, bpm));
        this.bpm = bpm;
    }

    async applyAction(action, data) {
        let name = this.scoreFilename;
        let text = this.scoreText;
        let bpm = this.bpm;
        if (action === "startup" || action === "loadScore") {
            const files = await this.listScores();
            name = action === "startup" && !files.includes(data) ? files[0] || null : data;
            if (action === "loadScore" && !files.includes(name)) throw new Error("Score not found.");
            ({ text, bpm } = name ? await this.read(name) : { text: "", bpm: null });
        } else if (action === "createScore" && !name) {
            name = data.newName;
            text = "";
            bpm = this.transport?.bpm || null;
            await fs.writeFile(this.file(name), encodeScore(text, bpm), { flag: "wx" });
        } else {
            if (!name || data?.scoreName !== name) throw new Error("The active score changed. Select it again.");
            const file = this.file(name);
            if (!(await fs.lstat(file)).isFile()) throw new Error("Invalid score file.");
            switch (action) {
                case "saveScore":
                    if (typeof data.text !== "string") throw new Error("Invalid score text.");
                    text = data.text;
                    bpm = this.transport?.bpm || bpm;
                    await documents.replace(file, encodeScore(text, bpm));
                    break;
                case "duplicateScore":
                    bpm = this.transport?.bpm || bpm;
                    name = await documents.duplicate(this.scoreDir, name, encodeScore(text, bpm));
                    break;
                case "renameScore":
                    name = await documents.rename(this.scoreDir, name, data.newName);
                    break;
                case "deleteScore": {
                    const files = await this.listScores();
                    const index = files.indexOf(name);
                    name = files[index + 1] || files[index - 1] || null;
                    ({ text, bpm } = name ? await this.read(name) : { text: "", bpm: null });
                    await fs.unlink(file);
                    break;
                }
                default:
                    throw new Error("Invalid score operation.");
            }
        }
        this.scoreFilename = name;
        this.scoreText = text;
        this.bpm = bpm;
        return { scoreName: name, text: this.scoreText };
    }

    onBeat(beatCount, bar, beat, transport){
        // Also rewind if an edit shortened the score past the playhead.
        if (this.scoreFilename && bar >= this.loopBar) {
            this.processMessage("tostart", transport);
            return true;
        }
//        db?.log?.( "score beat");
        this.db?.log?.(beatCount + ": " + bar + ":" + beat);
//        db?.log?.(this.scoreText);
        let rstring = "(^|\r|\n|\r\n)"+bar+":"+beat+" (.*)($|\r|\n|\r\n)";
//        db?.log?.(rstring);
        let regex = new RegExp(rstring, "g");
        let matches =  [...this.scoreText.matchAll(regex)];
//        db?.log?.(matches);
        for(let match of matches){
            let msg = match[2];
            this.db?.log?.(match[2]);
            let splits = msg.split(" ");
            for (let split of splits){
                this.processMessage(split, transport);
            }
        }
    }

    processMessage(msg, transport){
        if(msg == "tostart"){
            transport.reset();
        }else if(this.messageCallback){
            this.messageCallback(msg, transport);
        }

    }

}

module.exports = ScoreReader;
const fs = require('node:fs/promises');
const documents = require('./documentfiles.module.js');

class ScoreReader  {

    constructor(options){
        this.scoreFilename = false;
        this.scoreDir = false;
        this.parsedScore = false;
        this.scoreText = '';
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
            if (previous !== result.scoreName) {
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
        return fs.readFile(this.file(name), "utf8");
    }

    async applyAction(action, data) {
        let name = this.scoreFilename;
        let text = this.scoreText;
        if (action === "startup" || action === "loadScore") {
            const files = await this.listScores();
            name = action === "startup" && !files.includes(data) ? files[0] || null : data;
            if (action === "loadScore" && !files.includes(name)) throw new Error("Score not found.");
            text = name ? await this.read(name) : "";
        } else if (action === "createScore" && !name) {
            name = data.newName;
            text = "";
            await fs.writeFile(this.file(name), text, { flag: "wx" });
        } else {
            if (!name || data?.scoreName !== name) throw new Error("The active score changed. Select it again.");
            const file = this.file(name);
            if (!(await fs.lstat(file)).isFile()) throw new Error("Invalid score file.");
            switch (action) {
                case "saveScore":
                    if (typeof data.text !== "string") throw new Error("Invalid score text.");
                    text = data.text;
                    await fs.writeFile(file, text);
                    break;
                case "duplicateScore":
                    name = await documents.duplicate(this.scoreDir, name, text);
                    break;
                case "renameScore":
                    name = await documents.rename(this.scoreDir, name, data.newName);
                    break;
                case "deleteScore": {
                    const files = await this.listScores();
                    const index = files.indexOf(name);
                    name = files[index + 1] || files[index - 1] || null;
                    text = name ? await this.read(name) : "";
                    await fs.unlink(file);
                    break;
                }
                default:
                    throw new Error("Invalid score operation.");
            }
        }
        this.scoreFilename = name;
        this.scoreText = text;
        return { scoreName: name, text };
    }

    onBeat(beatCount, bar, beat, transport){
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
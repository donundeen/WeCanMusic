const fs = require("node:fs/promises");
const { randomUUID } = require("node:crypto");
const documents = require("./documentfiles.module.js");

class Performance {
    constructor(options = {}) {
        this.db = options.db;
        this.performanceFile = null;
        this.performanceList = [];
        this.currentPerformanceIndex = 0;
        this.saved = null;
        this.missingScore = null;
    }

    file(name) {
        return documents.file(this.performanceDir, name);
    }

    async getPerformanceList(callback) {
        try {
            const names = await documents.list(this.performanceDir);
            this.performanceList = names.map(filename => ({ filename, sayname: filename }));
            callback?.(names);
            return names;
        } catch (error) {
            this.reportError(error);
        }
    }

    reportError(error) {
        const reason = error.code === "EEXIST" ? "That performance name is already in use." :
            error.code ? "Performance operation failed (" + error.code + ")." : error.message;
        this.onError?.(reason);
        this.db?.log?.(reason);
    }

    snapshot() {
        // Preserve devices that aren't connected when a different setting changes.
        return {
            ...this.saved,
            score: this.missingScore ? this.saved.score : this.score.getPerformanceData(),
            transport: this.transport.getPerformanceData(),
            orchestra: { ...this.saved?.orchestra, ...this.orchestra.getPerformanceData() }
        };
    }

    async autosave() {
        if (!this.performanceFile) return;
        if (this.score.scoreFilename) this.missingScore = null;
        const data = this.snapshot();
        const text = JSON.stringify(data, null, 2);
        if (text === JSON.stringify(this.saved, null, 2)) return;
        const file = this.file(this.performanceFile);
        if (!(await fs.lstat(file)).isFile()) throw new Error("Invalid performance file.");
        const temp = this.performanceDir + "/." + randomUUID();
        await fs.writeFile(temp, text, { flag: "wx" });
        try {
            await fs.rename(temp, file);
        } finally {
            await fs.rm(temp, { force: true });
        }
        this.saved = data;
        this.onSaved?.(this.performanceFile);
    }

    // Score and performance operations share a queue so a switch cannot overtake a save.
    change(update) {
        return this.score.enqueue(async () => {
            update();
            await this.autosave();
        }).catch(error => this.reportError(error));
    }

    async prepare(name) {
        const file = this.file(name);
        if (!(await fs.lstat(file)).isFile()) throw new Error("Invalid performance file.");
        let data;
        try {
            data = JSON.parse(await fs.readFile(file, "utf8"));
        } catch (error) {
            if (error instanceof SyntaxError) throw new Error("Invalid performance file.");
            throw error;
        }
        const record = value => value && typeof value === "object" && !Array.isArray(value);
        if (!record(data?.score) || !record(data.orchestra) ||
            !Object.values(data.orchestra).every(instrument => record(instrument) &&
                (!Object.hasOwn(instrument, "midiVoice") || typeof instrument.midiVoice === "string")) ||
            !Number.isFinite(data.transport?.bpm) || data.transport.bpm <= 0) {
            throw new Error("Invalid performance settings.");
        }
        const scoreName = data.score.scoreFilename;
        try {
            const text = scoreName === null ? "" : await this.score.read(scoreName);
            return { data, text };
        } catch (error) {
            if (error.code !== "ENOENT") throw error;
            return { data, text: "", missingScore: scoreName };
        }
    }

    activate(name, loaded) {
        this.performanceFile = name;
        this.saved = loaded?.data || null;
        this.missingScore = loaded?.missingScore || null;
        if (!loaded) return;
        this.score.scoreFilename = this.missingScore ? null : loaded.data.score.scoreFilename;
        this.score.scoreText = loaded.text;
        this.transport.loadPerformanceData(loaded.data.transport);
        this.orchestra.loadPerformanceData(loaded.data.orchestra);
        this.score.announcePerformanceScore();
    }

    run(action, request, callback) {
        return this.score.enqueue(async () => {
            const current = this.performanceFile;
            if (action === "loadPerformance") {
                this.activate(request, await this.prepare(request));
            } else if (action === "createPerformance" && !current) {
                const data = this.snapshot();
                await fs.writeFile(this.file(request.newName), JSON.stringify(data, null, 2), { flag: "wx" });
                this.performanceFile = request.newName;
                this.saved = data;
            } else {
                if (!current || request?.performanceName !== current) {
                    throw new Error("The active performance changed. Select it again.");
                }
                const file = this.file(current);
                if (!(await fs.lstat(file)).isFile()) throw new Error("Invalid performance file.");
                switch (action) {
                    case "duplicatePerformance":
                        this.performanceFile = await documents.duplicate(this.performanceDir, current, await fs.readFile(file));
                        break;
                    case "renamePerformance":
                        this.performanceFile = await documents.rename(this.performanceDir, current, request.newName);
                        break;
                    case "deletePerformance": {
                        const names = await documents.list(this.performanceDir);
                        const index = names.indexOf(current);
                        const next = names[index + 1] || names[index - 1] || null;
                        const loaded = next ? await this.prepare(next) : null;
                        await fs.unlink(file);
                        this.activate(next, loaded);
                        break;
                    }
                    default:
                        throw new Error("Invalid performance operation.");
                }
            }
            this.onSelectionChanged?.();
            this.onSelected?.(this.performanceFile);
            callback?.(this.saved);
            return this.performanceFile;
        });
    }

    loadPerformance(name, callback) {
        return this.run("loadPerformance", name, callback).catch(error => this.reportError(error));
    }

    selectNextPerformance(callback) {
        if (!this.performanceList.length) return;
        this.currentPerformanceIndex = (this.currentPerformanceIndex + 1) % this.performanceList.length;
        callback(this.currentPerformanceIndex, this.performanceList[this.currentPerformanceIndex]);
    }

    getSelectedPerformanceData() {
        return this.performanceList[this.currentPerformanceIndex];
    }
}

module.exports = Performance;

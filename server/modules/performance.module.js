const fs = require("node:fs/promises");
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
            // OSC selection uses configured order and spoken names. Keep all files available in the browser.
            const configured = (this.configuredList || []).filter(entry => names.includes(entry.fileName));
            this.performanceList = configured.length
                ? configured.map(({ fileName, sayName }) => ({ filename: fileName, sayname: sayName }))
                : names.map(filename => ({ filename, sayname: filename }));
            if (this.currentPerformanceIndex >= this.performanceList.length) this.currentPerformanceIndex = 0;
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
            ...(this.drawboxes && { drawboxes: this.drawboxes.snapshot() }),
            ...(this.soundfonts && { soundfont: this.soundfonts.error && this.saved?.soundfont
                ? this.saved.soundfont : this.soundfonts.selected }),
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
        await documents.replace(file, text);
        this.saved = data;
        this.onSaved?.(this.performanceFile);
    }

    // Score and performance operations share a queue so a switch cannot overtake a save.
    change(update) {
        return this.score.enqueue(async () => {
            await update();
            await this.autosave();
        }).catch(error => this.reportError(error));
    }

    selectSoundfont({ id, performanceName } = {}) {
        return this.score.enqueue(async () => {
            if (performanceName !== this.performanceFile) throw new Error("Performance changed. Select the SoundFont again.");
            await this.soundfonts.select(id);
            await this.autosave();
            await this.soundfonts.publish();
        }).catch(error => this.soundfonts.publish(error.message));
    }

    parsePerformance(source) {
        let data;
        try {
            data = JSON.parse(source);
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
        this.drawboxes?.validate(data.drawboxes ?? []);
        return data;
    }

    async prepare(name) {
        const file = this.file(name);
        if (!(await fs.lstat(file)).isFile()) throw new Error("Invalid performance file.");
        const data = this.parsePerformance(await fs.readFile(file, "utf8"));
        const scoreName = data.score.scoreFilename;
        try {
            const score = scoreName === null ? { text: "", bpm: null } : await this.score.read(scoreName);
            return { data, ...score };
        } catch (error) {
            if (error.code !== "ENOENT") throw error;
            return { data, text: "", missingScore: scoreName };
        }
    }

    async activate(name, loaded) {
        if (this.soundfonts) {
            await this.soundfonts.restore(loaded?.data.soundfont);
            // Bind older performances without rewriting their instrument or score settings.
            if (loaded && !loaded.data.soundfont && this.soundfonts.selected) {
                const data = { ...loaded.data, soundfont: this.soundfonts.selected };
                try {
                    await documents.replace(this.file(name), JSON.stringify(data, null, 2));
                    loaded.data = data;
                } catch (error) {
                    this.reportError(error);
                }
            }
        }
        this.performanceFile = name;
        this.saved = loaded?.data || null;
        this.missingScore = loaded?.missingScore || null;
        this.drawboxes?.restore(loaded?.data.drawboxes ?? []);
        if (!loaded) return;
        this.score.scoreFilename = this.missingScore ? null : loaded.data.score.scoreFilename;
        this.score.scoreText = loaded.text;
        this.score.bpm = loaded.bpm ?? null;
        this.transport.loadPerformanceData({
            ...loaded.data.transport,
            bpm: this.score.bpm ?? loaded.data.transport.bpm
        });
        this.orchestra.loadPerformanceData(loaded.data.orchestra);
        this.score.announcePerformanceScore();
    }

    run(action, request, callback) {
        return this.score.enqueue(async () => {
            const current = this.performanceFile;
            if (action === "loadPerformance") {
                await this.activate(request, await this.prepare(request));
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
                        await this.autosave();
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
                        await this.activate(next, loaded);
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

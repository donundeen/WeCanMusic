const fs = require("node:fs/promises");
const path = require("node:path");
const { readVoiceList } = require("./soundfont.module");

class SoundfontLibrary {
    constructor({ directory, synth, orchestra, socket }) {
        this.directory = path.resolve(directory);
        this.synth = synth;
        this.orchestra = orchestra;
        this.socket = socket;
        this.error = "";
        this.override = null;
    }

    id(file) {
        const relative = path.relative(this.directory, file);
        return relative.startsWith("../") ? file : relative;
    }

    async startup(restoreSession) {
        await this.initialize();
        // Resolve the performance bank before starting a stopped synth, even
        // when automatic startup is disabled and the user will start it later.
        this.restoringSession = true;
        try {
            await restoreSession();
        } finally {
            this.restoringSession = false;
        }
        await this.synth.ensureStarted(this.orchestra.soundfontFile);
    }

    async initialize() {
        this.defaultFile = await this.synth.resolveSoundfont();
        const files = await this.files().catch(() => new Map());
        const match = this.lookup(files, this.id(this.defaultFile));
        if (match && match !== this.defaultFile) {
            this.defaultFile = match;
            this.override = match;
        }
        this.orchestra.soundfontFile = this.defaultFile;
        this.selected = files.has(this.id(this.defaultFile)) ? this.id(this.defaultFile) : null;
    }

    lookup(files, id) {
        if (files.has(id)) return files.get(id);
        // Old performance or machine settings can refer to a moved bank.
        if (typeof id !== "string" || id.split("/").includes("..")) return;
        const matches = [...files.values()].filter(file => path.basename(file) === path.basename(id));
        if (matches.length === 1) return matches[0];
    }

    async files() {
        const files = new Map();
        const visit = async dir => {
            const entries = await fs.readdir(dir, { withFileTypes: true });
            for (const entry of entries) {
                const file = path.join(dir, entry.name);
                if (entry.isDirectory()) await visit(file);
                if (entry.isFile() && /\.sf[23]$/i.test(entry.name)) files.set(this.id(file), file);
            }
        };
        try {
            await visit(this.directory);
        } catch (error) {
            if (error.code !== "ENOENT") throw error;
        }
        // A locally configured bank may be outside the library.
        if (this.defaultFile && (await fs.stat(this.defaultFile).catch(() => null))?.isFile()) {
            files.set(this.id(this.defaultFile), this.defaultFile);
        }
        return files;
    }

    async publish(error = this.error) {
        const files = await this.files().catch(() => new Map());
        this.socket.sendMessage("soundfonts", {
            files: [...files.keys()].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })),
            selected: this.selected, error
        });
    }

    async select(id, restoring = false) {
        const files = await this.files();
        const file = restoring ? this.lookup(files, id) : files.get(id);
        if (!file) throw new Error("SoundFont unavailable. Select a file from the soundfonts folder.");
        const voices = await readVoiceList(file).catch(() => null);
        if (!voices?.length) throw new Error("Cannot read any presets from this SoundFont.");
        if (file !== this.orchestra.soundfontFile) {
            await this.synth.useSoundfont(file, { deferStart: this.restoringSession });
        }
        this.override = file;
        this.selected = this.id(file);
        this.error = "";
        this.orchestra.soundfontFile = file;
        this.orchestra.soundfontVoiceList = voices;
        this.socket.sendMessage("voiceList", voices);
    }

    async restore(id) {
        this.error = "";
        if (id) {
            try {
                await this.select(id, true);
            } catch (error) {
                this.error = "Could not restore " + id + ". " + error.message;
            }
        }
        await this.publish();
    }

    async restart() {
        const file = await this.synth.restart(this.override);
        if (!file) return;
        if (!this.override) this.defaultFile = file;
        this.orchestra.soundfontFile = file;
        this.selected = this.id(file);
        await this.orchestra.getVoiceList(voices => this.socket.sendMessage("voiceList", voices));
        await this.publish();
    }
}

module.exports = SoundfontLibrary;

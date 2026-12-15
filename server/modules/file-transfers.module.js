const express = require("express");
const fs = require("node:fs/promises");
const path = require("node:path");
const documents = require("./documentfiles.module");
const uploadSoundfont = require("./soundfont-upload.module");

function validateScore(source) {
    const lines = source.split(/\r?\n/);
    if (/^# bpm: [1-9]\d{0,2}$/.test(lines[0])) lines.shift();
    let last = 0;
    for (const line of lines) {
        if (!line.trim()) continue;
        const match = /^([1-9]\d{0,4}):[1-4](?: .*)?$/.exec(line);
        if (!match || Number(match[1]) < last) {
            throw new Error("Choose a score with numbered beats, such as 1:1 C M.");
        }
        last = Number(match[1]);
    }
    if (!last) throw new Error("The score contains no measures.");
}

function validatePerformance(source, performance, score) {
    const data = performance.parsePerformance(source);
    if (data.score.scoreFilename !== null) score.file(data.score.scoreFilename);
    if (data.soundfont != null && typeof data.soundfont !== "string") throw new Error("Invalid SoundFont reference.");
    if (Object.keys(data.orchestra).some(name => name in Object.prototype)) {
        throw new Error("Invalid instrument name.");
    }
}

module.exports = function registerTransfers(app, { score, performance, soundfonts, socket }) {
    app.put("/soundfonts", uploadSoundfont(soundfonts));
    // Resolve downloads from the active selection only. Never serve a client-supplied path.
    const current = {
        soundfont: () => soundfonts.selected,
        score: () => score.scoreFilename,
        performance: () => performance.performanceFile
    };
    for (const kind of Object.keys(current)) {
        app.get("/download/" + kind, async (req, res) => {
            try {
                const file = await score.enqueue(async () => {
                    const name = current[kind]();
                    if (!name || name !== req.query.name) return;
                    if (kind === "soundfont") return (await soundfonts.files()).get(name);
                    return (kind === "score" ? score : performance).file(name);
                });
                if (!file || !(await fs.lstat(file)).isFile()) {
                    return res.status(404).send("Selection unavailable. Refresh the conductor and try again.");
                }
                res.set("Cache-Control", "no-store");
                res.download(path.resolve(file), path.basename(file));
            } catch {
                res.status(404).send("The selected file is unavailable.");
            }
        });
    }

    const readBody = express.raw({ type: () => true, limit: "10mb" });
    for (const kind of ["score", "performance"]) {
        app.put("/upload/" + kind, readBody, async (req, res) => {
            const name = req.query.name;
            const dir = kind === "score" ? score.scoreDir : performance.performanceDir;
            let file, source;
            try {
                file = documents.file(dir, name);
                source = new TextDecoder("utf-8", { fatal: true }).decode(req.body);
                if (source.includes("\0")) throw new Error("Choose a text file.");
                if (kind === "score") validateScore(source);
                else validatePerformance(source, performance, score);
            } catch (error) {
                return res.status(400).json({ error: error.message });
            }
            try {
                const names = await score.enqueue(async () => {
                    await fs.writeFile(file, source, { flag: "wx" });
                    return documents.list(dir);
                });
                socket.sendMessage(kind + "List", names);
                res.status(201).json({ name });
            } catch (error) {
                if (error.code === "EEXIST") {
                    return res.status(409).json({ error: "That filename already exists. Rename the file and try again." });
                }
                res.status(500).json({ error: "Could not save the " + kind + " file." });
            }
        }, (error, req, res, next) => {
            if (error.status !== 413) return next(error);
            res.status(413).json({ error: "Choose a file up to 10 MB." });
        });
    }
};

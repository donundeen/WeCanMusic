const fs = require("node:fs");
const path = require("node:path");
const { format } = require("node:util");

class LogFiles {
    constructor(root) {
        this.directory = path.join(root, "logs");
    }

    static validate(name) {
        if (typeof name !== "string" || !name.trim() || name.startsWith(".") ||
            /[\/\\\x00-\x1f]/.test(name) || Buffer.byteLength(name) > 255) {
            throw Error("Use a filename without a path, such as conductor.log.");
        }
    }

    file(name) {
        LogFiles.validate(name);
        if (!fs.lstatSync(this.directory).isDirectory()) throw Error("Invalid logs directory.");
        return path.join(this.directory, name);
    }

    start(name) {
        try {
            fs.mkdirSync(this.directory, { recursive: true });
            const file = this.file(name);
            const stat = fs.lstatSync(file, { throwIfNoEntry: false });
            if (stat && !stat.isFile()) throw Error("Expected a regular log file.");
            const { O_WRONLY, O_APPEND, O_CREAT, O_NOFOLLOW } = fs.constants;
            const stream = fs.createWriteStream(file, {
                flags: O_WRONLY | O_APPEND | O_CREAT | O_NOFOLLOW, mode: 0o600
            });
            this.stream = stream;
            this.active = name;
            stream.on("error", error => {
                if (this.stream === stream) this.active = null;
                console.error("Log write failed.", error.message);
            });
        } catch (error) {
            console.error("Cannot enable file logging.", error.message);
        }
    }

    write(...args) {
        if (this.active) this.stream.write(new Date().toISOString() + " " + format(...args) + "\n");
    }

    async list() {
        try {
            const dir = await fs.promises.lstat(this.directory);
            if (!dir.isDirectory()) throw Error("Invalid logs directory.");
            const entries = await fs.promises.readdir(this.directory, { withFileTypes: true });
            const files = entries.filter(entry => entry.isFile() && !entry.name.startsWith("."))
                .map(entry => entry.name).sort();
            return { files, active: this.active };
        } catch (error) {
            if (error.code === "ENOENT") return { files: [] };
            throw error;
        }
    }

    async read(name, before) {
        const file = this.file(name);
        const handle = await fs.promises.open(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
        try {
            const stat = await handle.stat();
            if (!stat.isFile()) throw Error("Expected a regular log file.");
            const end = before ?? stat.size;
            if (!Number.isSafeInteger(end) || end < 0 || end > stat.size) throw Error("Reload the log.");
            const buffer = Buffer.alloc(Math.min(end, 65536));
            const { bytesRead } = await handle.read(buffer, 0, buffer.length, end - buffer.length);
            // Keep UTF-8 characters intact across page boundaries.
            let skip = 0;
            while (end > buffer.length && skip < 3 && (buffer[skip] & 0xc0) === 0x80) skip++;
            return { text: buffer.toString("utf8", skip, bytesRead), before: end - buffer.length + skip };
        } finally {
            await handle.close();
        }
    }

    async remove(name) {
        const file = this.file(name);
        if (!(await fs.promises.lstat(file)).isFile()) throw Error("Expected a regular log file.");
        await fs.promises.unlink(file);
        if (this.active === name) {
            this.stream.end();
            this.active = null;
            this.start(name);
        }
    }
}

module.exports = LogFiles;

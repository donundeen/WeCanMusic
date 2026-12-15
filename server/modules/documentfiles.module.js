const fs = require("node:fs/promises");
const path = require("node:path");
const { randomUUID } = require("node:crypto");

function file(dir, name) {
    if (typeof name !== "string" || !name.trim() || name.startsWith(".") ||
        name !== name.trim() || /[\\/\x00-\x1f]/.test(name)) {
        throw new Error("Enter a valid filename without folders.");
    }
    return path.join(dir, name);
}

async function list(dir) {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    return entries.filter(entry => entry.isFile() && !entry.name.startsWith("."))
        .map(entry => entry.name).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
}

async function duplicate(dir, name, text) {
    const { name: stem, ext } = path.parse(name);
    // Increment the version before a timestamp, keeping the timestamp replaceable.
    const stamp = stem.match(/_\d{10}$/)?.[0] || "";
    const title = stem.slice(0, stem.length - stamp.length);
    const digits = title.match(/\d+$/)?.[0] || "";
    const base = title.slice(0, title.length - digits.length);
    let version = BigInt(digits || "1");
    while (true) {
        const next = base + String(++version).padStart(digits.length, "0") + stamp + ext;
        try {
            await fs.writeFile(file(dir, next), text, { flag: "wx" });
            return next;
        } catch (error) {
            if (error.code !== "EEXIST") throw error;
        }
    }
}

async function rename(dir, name, newName) {
    const source = file(dir, name);
    const destination = file(dir, newName);
    // A link fails if the destination exists, unlike rename on macOS.
    await fs.link(source, destination);
    try {
        await fs.unlink(source);
    } catch (error) {
        await fs.unlink(destination);
        throw error;
    }
    return newName;
}

async function replace(destination, text) {
    const temp = path.join(path.dirname(destination), "." + randomUUID());
    try {
        await fs.writeFile(temp, text, { flag: "wx" });
        await fs.rename(temp, destination);
    } finally {
        await fs.rm(temp, { force: true });
    }
}

module.exports = { file, list, duplicate, rename, replace };

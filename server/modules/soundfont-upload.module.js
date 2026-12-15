const fs = require("node:fs/promises");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { pipeline } = require("node:stream/promises");
const { readVoiceList } = require("./soundfont.module");

module.exports = function soundfontUpload(library) {
    return async (req, res) => {
        const name = req.query.name;
        if (typeof name !== "string" || !/^[^.\\/\x00-\x1f][^\\/\x00-\x1f]*\.sf[23]$/i.test(name)
            || Buffer.byteLength(name) > 255) {
            return res.status(400).json({ error: "Choose an .sf2 or .sf3 file with a valid filename." });
        }
        const size = Number(req.headers["content-length"]);
        if (!Number.isSafeInteger(size) || size < 12 || size > 2 ** 32) {
            return res.status(400).json({ error: "Choose a nonempty SoundFont up to 4 GiB." });
        }

        const temporary = path.join(library.directory, "." + randomUUID() + ".part");
        let handle;
        try {
            await fs.mkdir(library.directory, { recursive: true });
            handle = await fs.open(temporary, "wx");
            await pipeline(req, handle.createWriteStream());
            const voices = await readVoiceList(temporary).catch(() => null);
            if (!voices?.length) {
                return res.status(422).json({ error: "This file has no readable SoundFont presets." });
            }
            // Publish the complete file atomically without replacing an existing bank.
            await fs.link(temporary, path.join(library.directory, name));
            res.status(201).json({ name });
        } catch (error) {
            if (error.code === "EEXIST") {
                return res.status(409).json({ error: "That filename already exists. Rename the file and try again." });
            }
            return res.status(500).json({ error: "Could not save the SoundFont. Check free space and folder permissions." });
        } finally {
            if (handle) await fs.unlink(temporary).catch(() => {});
        }
        await library.publish();
    };
};

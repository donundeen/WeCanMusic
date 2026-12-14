const { open } = require("node:fs/promises");

async function readAt(file, position, length) {
    const data = Buffer.alloc(length);
    let offset = 0;
    while (offset < length) {
        const { bytesRead } = await file.read(data, offset, length - offset, position + offset);
        if (!bytesRead) throw new Error("Truncated SoundFont");
        offset += bytesRead;
    }
    return data;
}

// RIFF sizes exclude the header and the padding byte after odd-sized chunks.
async function findChunk(file, start, end, id, listType) {
    for (let pos = start; pos + 8 <= end;) {
        const header = await readAt(file, pos, 8);
        const size = header.readUInt32LE(4);
        const data = pos + 8;
        const next = data + size + (size % 2);
        if (next > end) throw new Error("Invalid SoundFont chunk size");
        if (header.toString("latin1", 0, 4) === id) {
            if (!listType) return { start: data, end: data + size };
            if (size >= 4 && (await readAt(file, data, 4)).toString("latin1") === listType) {
                return { start: data + 4, end: data + size };
            }
        }
        pos = next;
    }
    throw new Error("Missing SoundFont chunk " + (listType || id));
}

/**
 * Read an SF2 file without loading its audio samples.
 * Returns [bank, program, name] rows in file order for the conductor voice list.
 * Bank and program retain their original MIDI numbering.
 */
async function readVoiceList(path) {
    const file = await open(path, "r");
    try {
        const header = await readAt(file, 0, 12);
        if (header.toString("latin1", 0, 4) !== "RIFF" ||
            header.toString("latin1", 8) !== "sfbk") {
            throw new Error("Expected a RIFF SoundFont (sfbk)");
        }
        const end = 8 + header.readUInt32LE(4);
        if (end > (await file.stat()).size) throw new Error("Truncated SoundFont");
        const pdta = await findChunk(file, 12, end, "LIST", "pdta");
        const phdr = await findChunk(file, pdta.start, pdta.end, "phdr");
        const recordSize = 38;
        const count = (phdr.end - phdr.start) / recordSize;
        if (!Number.isInteger(count) || count < 1 || count > 65536) {
            throw new Error("Invalid SoundFont preset header count");
        }

        // The last record is the terminal header, not a playable preset.
        const records = await readAt(file, phdr.start, (count - 1) * recordSize);
        const voices = [];
        for (let pos = 0; pos < records.length; pos += recordSize) {
            const name = records.toString("latin1", pos, pos + 20).split("\0", 1)[0].trim();
            const program = records.readUInt16LE(pos + 20);
            const bank = records.readUInt16LE(pos + 22);
            voices.push([bank, program, name]);
        }
        return voices;
    } finally {
        await file.close();
    }
}

module.exports = { readVoiceList };

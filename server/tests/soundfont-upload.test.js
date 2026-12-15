const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const { Readable } = require("node:stream");
const upload = require("../modules/soundfont-upload.module");
const Library = require("../modules/soundfont-library.module");

test("uploads publish only complete, new banks and preserve the selection", async t => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), "wcm-upload-"));
    t.after(() => fs.rm(directory, { recursive: true, force: true }));
    const updates = [];
    const library = new Library({ directory, socket: { sendMessage(_, data) { updates.push(data); } } });
    library.selected = "active.sf2";
    const handler = upload(library);
    async function put(name, bytes) {
        const req = Object.assign(Readable.from([bytes]), {
            headers: { "content-length": String(bytes.length) }, query: { name }
        });
        const res = { status(code) { this.code = code; return this; }, json() {} };
        await handler(req, res);
        return res.code;
    }
    const bank = Buffer.alloc(108);
    bank.write("RIFF");
    bank.writeUInt32LE(100, 4);
    bank.write("sfbkLIST", 8);
    bank.writeUInt32LE(88, 16);
    bank.write("pdtaphdr", 20);
    bank.writeUInt32LE(76, 28);
    bank.write("Piano", 32);
    const name = "New sounds.SF3";
    assert.equal(await put("../escape.sf2", bank), 400);
    assert.equal(await put("bad.json", bank), 400);
    assert.equal(await put("broken.sf2", bank.subarray(0, 50)), 422);
    assert.equal(await put(name, bank), 201);
    const replacement = Buffer.from(bank);
    replacement.write("Other", 32);
    assert.equal(await put(name, replacement), 409);
    assert.deepEqual(await fs.readFile(path.join(directory, name)), bank);
    assert.deepEqual(await fs.readdir(directory), [name]);
    assert.deepEqual(updates, [{ files: [name], selected: "active.sf2", error: "" }]);
});

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const Score = require("../modules/scorereader.module");
const Performance = require("../modules/performance.module");
const register = require("../modules/file-transfers.module");

test("transfers keep the active files, reject collisions and round-trip scores and performances", async t => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "wcm-transfer-"));
    t.after(() => fs.rm(dir, { recursive: true, force: true }));
    const score = new Score({});
    const performance = new Performance();
    performance.score = score;
    score.scoreDir = path.join(dir, "scores");
    performance.performanceDir = path.join(dir, "performances");
    await fs.mkdir(score.scoreDir);
    await fs.mkdir(performance.performanceDir);
    const routes = {};
    const updates = {};
    const bank = path.join(dir, "test.sf2");
    await fs.writeFile(bank, "bank data");
    register({
        put(url, middleware, handler) { routes[url] = handler; },
        get(url, handler) { routes[url] = handler; }
    }, {
        score, performance,
        soundfonts: { selected: "test.sf2", files: async () => new Map([["test.sf2", bank]]) },
        socket: { sendMessage(key, data) { updates[key] = data; } }
    });
    async function request(url, name, text = "") {
        const res = {
            status(code) { this.code = code; return this; },
            send() {}, json() {}, set() {},
            download(file, filename) { this.file = file; this.name = filename; }
        };
        await routes[url]({ query: { name }, body: Buffer.from(text) }, res);
        return res;
    }
    const song = "Test & song";
    const music = "# bpm: 133\n1:1 C M\n3:1 tostart";
    const show = JSON.stringify({ score: { scoreFilename: song }, orchestra: {}, transport: { bpm: 133 }, soundfont: "test.sf2" });
    for (const [kind, name, text] of [["score", song, music], ["performance", "Show.json", show]]) {
        const url = "/upload/" + kind;
        assert.equal((await request(url, "../bad", text)).code, 400);
        assert.equal((await request(url, "bad", "invalid")).code, 400);
        assert.equal((await request(url, name, text)).code, 201);
        assert.deepEqual(updates[kind + "List"], [name]);
        assert.equal((await request(url, name, text)).code, 409);
        assert.equal((await request("/download/" + kind, name)).code, 404);
    }
    const loaded = await performance.prepare("Show.json");
    assert.equal(loaded.bpm, 133);
    assert.equal(loaded.data.soundfont, "test.sf2");
    score.scoreFilename = song;
    performance.performanceFile = "Show.json";
    for (const [kind, name, text] of [["score", song, music], ["performance", "Show.json", show], ["soundfont", "test.sf2", "bank data"]]) {
        const url = "/download/" + kind;
        const res = await request(url, name);
        assert.equal(res.name, name);
        assert.equal(await fs.readFile(res.file, "utf8"), text);
        assert.equal((await request(url, "../bad")).code, 404);
    }
});

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const ScoreReader = require("../modules/scorereader.module.js");
const Router = require("../modules/router.websocketrouter.module.js");

async function fixture(t) {
    const score = new ScoreReader({});
    score.scoreDir = await fs.mkdtemp(path.join(os.tmpdir(), "wcm-scores-"));
    t.after(() => fs.rm(score.scoreDir, { recursive: true, force: true }));
    await fs.writeFile(score.file("Song.txt"), "1:1 C M");
    await fs.writeFile(score.file("Song2.txt"), "1:1 G M");
    score.scoreFilename = "Song.txt";
    await score.openScore();
    return score;
}

test("rapid autosaves precede duplication, which skips existing versions and becomes active", async t => {
    const score = await fixture(t);
    const messages = [];
    const router = new Router({ score, socket: { sendMessage: (address, data) => messages.push({address, data}) } });
    const scoreName = "Song.txt";
    for (const text of ["1:1 F M", "1:1 F m"]) {
        router._onMessage({ address: "saveScore", data: { scoreName, text, editorId: "mine" } });
    }
    router._onMessage({ address: "duplicateScore", data: { scoreName } });
    await score.pending;
    assert.equal(score.scoreFilename, "Song3.txt");
    assert.equal(await fs.readFile(score.file(scoreName), "utf8"), "1:1 F m\n2:1 tostart");
    assert.equal(await fs.readFile(score.file("Song2.txt"), "utf8"), "1:1 G M");
    assert.equal(await fs.readFile(score.file("Song3.txt"), "utf8"), "1:1 F m\n2:1 tostart");
    assert.equal(messages[0].data.editorId, "mine");
    assert.equal(messages[2].data.scoreName, "Song3.txt");
    await score.run("duplicateScore", { scoreName: "Song3.txt" });
    assert.equal(score.scoreFilename, "Song4.txt");
});

test("load, rename and delete keep the active filename and content together", async t => {
    const score = await fixture(t);
    await score.run("loadScore", "Song2.txt");
    assert.equal(score.scoreText, "1:1 G M");
    await assert.rejects(score.run("saveScore", { scoreName: "Song.txt", text: "stale" }));
    await assert.rejects(score.run("loadScore", "missing"));
    for (const newName of ["Song.txt", "../outside", "", "/tmp/oops", ".hidden"]) {
        await assert.rejects(score.run("renameScore", { scoreName: "Song2.txt", newName }));
    }
    assert.equal(score.scoreFilename, "Song2.txt");
    await score.run("renameScore", { scoreName: "Song2.txt", newName: "New song 09.txt" });
    assert.deepEqual(score.getPerformanceData(), { scoreFilename: "New song 09.txt" });
    await score.run("duplicateScore", { scoreName: "New song 09.txt" });
    assert.equal(score.scoreFilename, "New song 10.txt");
    for (const scoreName of ["New song 10.txt", "Song.txt", "New song 09.txt"]) {
        assert.equal(score.scoreFilename, scoreName);
        await score.run("deleteScore", { scoreName });
    }
    assert.deepEqual(await score.listScores(), []);
    assert.equal(score.scoreFilename, null);
    assert.equal(score.scoreText, "");
    await score.run("createScore", { newName: "Fresh.txt" });
    await score.run("saveScore", { scoreName: "Fresh.txt", text: "1:1 A m" });
    assert.equal(await fs.readFile(score.file("Fresh.txt"), "utf8"), "1:1 A m\n2:1 tostart");
});

test("performance loads use the score queue and missing references leave the current score intact", async t => {
    const score = await fixture(t);
    let error;
    score.onError = reason => error = reason;
    await score.loadPerformanceData({ scoreFilename: "Song2.txt" });
    await score.loadPerformanceData({ scoreFilename: "missing.txt" });
    assert.match(error, /not found/);
    assert.equal(score.scoreFilename, "Song2.txt");
    assert.equal(score.scoreText, "1:1 G M");
});

for (const root of ["html", "html_new"]) {
    test(root + " score controls load on selection and target only the confirmed current score", async () => {
        const read = file => fs.readFile(path.join(__dirname, "..", root, file), "utf8");
        const html = await read("conductor.html");
        assert.doesNotMatch(html, /Get Score|Send Score|scoreNameText|Get Performance|Send Performance|performanceNameText/);
        const buttons = ["Score", "Performance"].flatMap(type =>
            ["duplicate", "rename", "delete", "timestamp", "create", "upload", "download"].map(action => action + type));
        const elements = {};
        for (const name of [...buttons, "scoreFile", "performanceFile", "scoreSelect", "scoreStatus", "performanceSelect", "performanceStatus"]) {
            assert.ok(html.includes('class="' + name + '"'));
            elements["." + name] = { classList: { contains: value => name === value } };
        }
        const controls = {
            querySelector: key => elements[key],
            querySelectorAll: () => buttons.map(name => elements["." + name])
        };
        const window = { prompt: () => "New.txt", confirm: () => false };
        const manager = vm.runInNewContext(await read("js/classes/performancemanager.js") +
            '\nnew PerformanceManager("performanceManager")', {
            Option: class { constructor(text, value) { this.text = text; this.value = value; } },
            Date: class extends Date { constructor() { super(2026, 2, 4, 17, 6, 59); } },
            window, document: { getElementById: () => ({ querySelector: () => controls }) },
            $: () => ({ click() {}, change() {} })
        });
        for (const type of ["Score", "Performance"]) {
            const kind = type.toLowerCase();
            const select = manager[kind + "Select"];
            select.replaceChildren = () => { select.options = []; };
            select.add = option => select.options.push(option);
            manager[kind + "List"] = ["My file.txt"];
            manager.refresh(type);
            assert.equal(select.options[1].text, kind + ": My file.txt");
            assert.equal(select.options[1].value, "My file.txt");
        }
        const rows = [...html.matchAll(/<div class="fileActions">([\s\S]*?)<\/div>/g)];
        assert.equal(rows.length, 2);
        for (const row of rows) {
            assert.deepEqual([...row[1].matchAll(/>([^<>]+)<\/button>/g)].map(match => match[1]),
                ["Duplicate", "Rename", "Delete", "Timestamp", "New"]);
        }
        const requests = [];
        manager.scoreAction = (action, data) => requests.push([action, data]);
        manager.currentScoreName = "First.txt";
        manager.scoreSelect.value = "Second.txt";
        manager.scoreSelect.onchange();
        assert.equal(manager.currentScoreName, "First.txt");
        manager.currentScoreName = "Second.txt";
        elements[".duplicateScore"].onclick();
        elements[".renameScore"].onclick();
        elements[".deleteScore"].onclick();
        assert.equal(requests.length, 3);
        elements[".timestampScore"].onclick();
        manager.currentScoreName = "No extension";
        elements[".timestampScore"].onclick();
        for (const name of ["Song_2601011200.txt", "Song_2601011200_2601021200.txt", "Song_2603041706.txt"]) {
            manager.currentScoreName = name;
            elements[".timestampScore"].onclick();
        }
        manager.currentScoreName = "Second.txt";
        window.confirm = () => true;
        elements[".deleteScore"].onclick();
        assert.deepEqual(JSON.parse(JSON.stringify(requests)), [
            ["loadScore", "Second.txt"],
            ["duplicateScore", { scoreName: "Second.txt" }],
            ["renameScore", { scoreName: "Second.txt", newName: "New.txt" }],
            ["renameScore", { scoreName: "Second.txt", newName: "Second_2603041706.txt" }],
            ["renameScore", { scoreName: "No extension", newName: "No extension_2603041706" }],
            ["renameScore", { scoreName: "Song_2601011200.txt", newName: "Song_2603041706.txt" }],
            ["renameScore", { scoreName: "Song_2601011200_2601021200.txt", newName: "Song_2603041706.txt" }],
            ["deleteScore", { scoreName: "Second.txt" }]
        ]);

        requests.length = 0;
        manager.performanceAction = manager.scoreAction;
        elements[".createPerformance"].onclick();
        manager.performanceSelect.value = "Show_2601011200.json";
        manager.performanceSelect.onchange();
        assert.equal(manager.currentPerformanceName, null);
        manager.currentPerformanceName = manager.performanceSelect.value;
        elements[".duplicatePerformance"].onclick();
        elements[".renamePerformance"].onclick();
        elements[".timestampPerformance"].onclick();
        window.confirm = () => false;
        elements[".deletePerformance"].onclick();
        window.confirm = () => true;
        elements[".deletePerformance"].onclick();
        const performanceName = "Show_2601011200.json";
        assert.deepEqual(JSON.parse(JSON.stringify(requests)), [
            ["createPerformance", { newName: "New.txt" }],
            ["loadPerformance", performanceName],
            ["duplicatePerformance", { performanceName }],
            ["renamePerformance", { performanceName, newName: "New.txt" }],
            ["renamePerformance", { performanceName, newName: "Show_2603041706.json" }],
            ["deletePerformance", { performanceName }]
        ]);
    });
}

for (const root of ["html", "html_new"]) {
    test(root + " conductor flushes edits before loading and ignores delayed save echoes", async () => {
        const source = await fs.readFile(path.join(__dirname, "..", root, "js/conductor.js"), "utf8");
        const sent = [];
        let ws, score, manager;
        const editor = { addEventListener(name, handler) { this[name] = handler; } };
        vm.runInNewContext(source, {
            window: { location: { host: "localhost" } },
            document: { querySelectorAll: () => [] },
            $: fn => typeof fn === "function" ? fn() : { hide() {} },
            setTimeout, clearTimeout,
            connectTransport: () => () => {},
            connectSynth: () => () => {},
            connectDrawboxes: () => () => {},
            Orchestra: class {},
            WebSocket: class {
                constructor() { ws = this; }
                send(raw) { sent.push(JSON.parse(raw)); }
            },
            NewScore: class {
                constructor() { score = this; this.barsContainer = editor; }
                bindChordButtons() {}
                loadScore(name, text) { this.text = text; }
                scoreToText() { return this.text; }
            },
            PerformanceManager: class {
                constructor() { manager = this; }
                setScoreStatus() {}
                setScoreBusy(value) { this.busy = value; }
                updateCurrentScoreName(name) { this.currentScoreName = name; this.busy = false; }
            }
        });
        const receive = data => ws.onmessage({ data: JSON.stringify({ address: "score", data }) });
        ws.onopen();
        sent.length = 0;
        receive({ scoreName: "A.txt", text: "1:1 C M" });
        score.text = "1:1 D m";
        editor.input();
        manager.scoreAction("loadScore", "B.txt");
        assert.deepEqual(sent.map(msg => msg.address), ["saveScore", "loadScore"]);
        assert.equal(sent[0].data.text, "1:1 D m");
        assert.equal(sent[0].data.scoreName, "A.txt");
        assert.equal(editor.inert, true);
        receive({ scoreName: "B.txt", text: "1:1 G M" });
        receive(sent[0].data);
        assert.equal(score.text, "1:1 G M");
        score.text = "1:1 D M";
        score.changeCallback();
        assert.equal(sent[2].data.scoreName, "B.txt");
        let downloaded = false;
        manager.afterScoreSave(() => { downloaded = true; });
        assert.equal(downloaded, false);
        receive(sent[2].data);
        assert.equal(downloaded, true);
    });
}

test("automatic tostart follows the music and preserves empty measures across saves", async t => {
    const score = await fixture(t);
    const scoreName = score.scoreFilename;
    assert.equal(score.loopBar, 2);
    await score.run("saveScore", { scoreName, text: "1:1 C M\n2:1 tostart\n3:4 G m tostart\n5:1 tostart" });
    assert.equal(score.scoreText, "1:1 C M\n3:4 G m\n4:1");
    assert.equal(score.loopBar, 5);
    await score.run("loadScore", scoreName);
    await score.saveBpm(130);
    await score.run("duplicateScore", { scoreName });
    const saved = await fs.readFile(score.file(score.scoreFilename), "utf8");
    assert.equal(saved, "# bpm: 130\n1:1 C M\n3:4 G m\n4:1\n5:1 tostart");
    await score.run("loadScore", score.scoreFilename);
    assert.equal(score.loopBar, 5);
});

test("the final measure loops on the same tick without skipping the first or last chord", async t => {
    const score = await fixture(t);
    const Transport = require("../modules/rttransport.module.js");
    const transport = new Transport({});
    const chords = [];
    const positions = [];
    score.setMessageCallback(command => chords.push(command));
    transport.setBeatCallback((count, bar, beat) => {
        if (score.onBeat(count, bar, beat, transport)) return transport.onBeat();
        positions.push([bar, beat]);
    });
    await score.run("saveScore", { scoreName: score.scoreFilename, text: "1:1 C\n2:4 G" });
    for (let i = 0; i < 9; i++) transport.onBeat();
    assert.deepEqual(positions.slice(-2), [[2, 4], [1, 1]]);
    assert.deepEqual(chords, ["C", "G", "C"]);
    assert.equal(transport.beatCount, 1);
    transport.onBeat();
    assert.equal(transport.beat, 2);
});

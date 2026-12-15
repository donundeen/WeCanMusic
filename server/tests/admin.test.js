const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { AdminConfig, loadDefaults, ports } = require("../modules/admin-config.module");
const { registerAdmin } = require("../modules/admin-server.module");

async function fixture(t) {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "wcm-admin-"));
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    const dir = path.join(root, "configs");
    await fs.mkdir(dir);
    await fs.mkdir(path.join(root, "html"));
    await fs.writeFile(path.join(root, "html/jamalong.html"), "");
    await fs.copyFile(path.join(__dirname, "../configs/conductor.config.js"), path.join(dir, "conductor.config.js"));
    await fs.writeFile(path.join(dir, "env.config.js"), 'module.exports = {env:"test", UDPListenPort: 6001}');
    await fs.writeFile(path.join(dir, "test.conductor.config.js"), 'module.exports = {UDPSendIP:"192.168.4.255",UDPListenPort:6000}');
    const defaults = loadDefaults(root, ["--webserverPort", "8080", "--useMidiOut", "false"]);
    return new AdminConfig(root, defaults);
}

test("admin overrides follow machine, environment and typed launch arguments, and restore by removal", async t => {
    const admin = await fixture(t);
    const { defaults } = admin;
    assert.equal(Object.keys(defaults).length, 24);
    assert.equal(defaults.UDPSendIP, "192.168.4.255");
    assert.equal(defaults.UDPListenPort, 6001);
    assert.equal(defaults.webserverPort, 8080);
    assert.equal(defaults.useMidiOut, false);
    assert.equal(defaults["db.active"], true);
    const changes = { startFluidSynth: false, "db.active": false, webserverPort: 9012, quantizeTime: [], useMidiOut: true,
        performanceList: [{fileName: "Set 1", sayName: "First set"}] };
    const state = await admin.save({ ...defaults, ...changes }, 0);
    assert.equal(state.pending, true);
    assert.deepEqual(JSON.parse(await fs.readFile(admin.file)), changes);
    const fresh = new AdminConfig(admin.root, admin.config);
    assert.equal(defaults.startFluidSynth, true);
    assert.equal(fresh.config.startFluidSynth, false);
    assert.equal(fresh.config["db.active"], false);
    assert.equal(fresh.config.webserverPort, 9012);
    assert.deepEqual(ports(fresh.config), [9012, 80]);
    assert.deepEqual(fresh.config.quantizeTime, []);
    assert.equal(fresh.state().pending, false);
    await fresh.save({ ...fresh.active, webserverPort: defaults.webserverPort }, 0);
    assert.equal(Object.hasOwn(JSON.parse(await fs.readFile(admin.file)), "webserverPort"), false);
    assert.equal(fresh.state().saved.webserverPort, 8080);
});

test("admin rejects unsafe or invalid values and stale changes without touching the saved file", async t => {
    const admin = await fixture(t);
    await admin.save({ UDPListenPort: 7000 }, 0);
    for (const values of [
        { webInterface: "new" }, { UDPSendIP: "300.0.1.1" }, { websocketPort: 0 },
        { httpsWebserverPort: 65536 }, { useHttps: true }, { useMidiOut: "false" }, { "db.active": "false" },
        { performanceList: [{ fileName: "../oops", sayName: "test" }] },
        { defaultWebpage: "../conductor.html" }, { quantizeTime: ["missing"] }
    ]) await assert.rejects(admin.save(values, 1));
    await assert.rejects(admin.save({}, 0), /Reload/);
    assert.deepEqual(JSON.parse(await fs.readFile(admin.file)), { UDPListenPort: 7000 });
});

test("admin checks origin and remote access before handling settings or restart", async t => {
    const admin = await fixture(t);
    let authorize;
    registerAdmin({ use(url, middleware) { authorize = middleware; }, get() {}, post() {} }, admin, () => {});
    const token = process.env.WCM_ADMIN_TOKEN || (await fs.readFile(path.join(admin.root, "configs/admin.token"), "utf8")).trim();
    function check(address, host, origin, auth) {
        const headers = { "X-Conductor-Admin": "1", host, Origin: origin, Authorization: auth };
        const req = { get: name => headers[name], protocol: "http", hostname: host, socket: { remoteAddress: address } };
        const res = { set() {}, status(code) { this.code = code; return this; }, json() {} };
        authorize(req, res, () => { res.code = 200; });
        return res.code;
    }
    assert.equal(check("127.0.0.1", "localhost", "http://localhost"), 200);
    assert.equal(check("127.0.0.1", "localhost", "http://other"), 403);
    assert.equal(check("10.0.0.2", "pi.local", "http://pi.local"), 401);
    assert.equal(check("10.0.0.2", "pi.local", "http://pi.local", "Bearer " + token), 200);
});

test("OSC selection uses configured performance names while the web list includes all files", async t => {
    const admin = await fixture(t);
    const Performance = require("../modules/performance.module");
    const performance = new Performance();
    performance.performanceDir = admin.root;
    await fs.writeFile(path.join(admin.root, "One"), "");
    await fs.writeFile(path.join(admin.root, "Two"), "");
    performance.configuredList = [{fileName: "Two", sayName: "Second set"}];
    assert.deepEqual(await performance.getPerformanceList(), ["One", "Two"]);
    assert.deepEqual(performance.getSelectedPerformanceData(), {filename: "Two", sayname: "Second set"});
});

test("disabling hardware MIDI lets the conductor start without polling for ports", () => {
    const MidiOuts = require("../modules/midi.midiouts.module");
    const midi = Object.create(MidiOuts.prototype);
    midi.active = false;
    midi.getMidiPortnames = () => assert.fail("MIDI ports should not be opened");
    let ready = false;
    midi.init(() => { ready = true; });
    midi.scanAndAddMidiPorts();
    assert.equal(ready, true);
    assert.equal(midi.scanTimer, undefined);
});

test("MIDI output and wait patterns support both Mac and Pi defaults", async t => {
    const admin = await fixture(t);
    const mac = new AdminConfig(admin.root, { ...admin.config, midiWaitForPortnames: false });
    const values = { midiOutPortname: ["FLUID", "^USB"], midiWaitForPortnames: ["FLUID"] };
    await mac.save(values, 0);
    const fresh = new AdminConfig(admin.root, mac.config);
    assert.deepEqual(fresh.config.midiOutPortname, values.midiOutPortname);
    assert.deepEqual(fresh.config.midiWaitForPortnames, values.midiWaitForPortnames);
    assert.deepEqual(fresh.validate({ midiOutPortname: "all", midiWaitForPortnames: false }), {});
    assert.deepEqual(admin.validate({ midiWaitForPortnames: false }), { midiWaitForPortnames: false });
    for (const invalid of [["["], [1], [" "], true]) {
        assert.throws(() => mac.validate({ midiOutPortname: invalid }));
        assert.throws(() => mac.validate({ midiWaitForPortnames: invalid }));
    }
    const MidiOuts = require("../modules/midi.midiouts.module");
    const midi = Object.create(MidiOuts.prototype);
    midi.portNames = ["FluidSynth", "USB Piano", "Other"];
    midi.portNames = midi.filterPortnames(values.midiOutPortname);
    assert.deepEqual(midi.portNames, ["FluidSynth", "USB Piano"]);
    midi.waitFor = values.midiWaitForPortnames;
    midi.midiHardwareEngines = [{ name: "USB Piano" }];
    assert.equal(midi._requiredPortsReady(), false);
    midi.midiHardwareEngines.push({ name: "FluidSynth" });
    assert.equal(midi._requiredPortsReady(), true);
});

test("admin network lists external addresses and reports Mac and Linux default gateways", async () => {
    const info = require("../modules/admin-network.module");
    const interfaces = () => ({
        lo: [{ address: "127.0.0.1", internal: true }],
        en0: [{ address: "192.168.51.37" }, { address: "fe80::12" }],
        eth0: [{ address: "10.0.0.10" }]
    });
    const mac = await info("darwin", interfaces, async () => ({ stdout: "    gateway: 192.168.50.1\n  interface: en0\n" }));
    assert.deepEqual(mac.routers, [{ name: "en0", address: "192.168.50.1" }]);
    assert.deepEqual(mac.addresses.map(a => a.version), [4, 6, 4]);
    const linux = await info("linux", interfaces, async () => ({
        stdout: "default via 10.0.0.1 dev eth0 metric 10\ndefault via 192.168.1.1 dev wlan0 metric 50\n"
    }));
    assert.deepEqual(linux.routers, [{ name: "eth0", address: "10.0.0.1" }, { name: "wlan0", address: "192.168.1.1" }]);
    const offline = await info("linux", interfaces, async () => { throw Error("No route"); });
    assert.deepEqual(offline.routers, []);
    assert.deepEqual(offline.addresses, mac.addresses);
});

test("file logging works independently of console output and resumes after deletion", async t => {
    const admin = await fixture(t);
    const values = { "db.logToFile": true, "db.logFileName": "session 1.log", "db.active": false };
    await admin.save(values, 0);
    const { config, logs } = new AdminConfig(admin.root, admin.config);
    assert.equal(config["db.logToFile"], true);
    assert.deepEqual((await logs.list()).files, []);
    const name = config["db.logFileName"];
    const Debugging = require("../modules/debugging.module");
    const db = new Debugging();
    db.logs = logs;
    db.active = config["db.active"];
    const consoleLog = t.mock.method(console, "log", () => {});
    logs.start(name);
    t.after(() => logs.stream.end());
    const flush = () => new Promise(resolve => logs.stream.write("", resolve));
    db.log("first", { bpm: 120 });
    db.logl(2, "hidden");
    await flush();
    assert.deepEqual(await logs.list(), { files: [name], active: name });
    assert.match((await logs.read(name)).text, /first .*bpm: 120.*\n$/);
    await logs.remove(name);
    db.logl(1, "second");
    await flush();
    const { text } = await logs.read(name);
    assert.match(text, /second/);
    assert.doesNotMatch(text, /first/);
    assert.equal(consoleLog.mock.callCount(), 0);
});

test("log browsing pages through UTF-8 and rejects paths and symlinks", async t => {
    const { root, logs } = await fixture(t);
    const dir = path.join(root, "logs");
    await fs.mkdir(dir);
    const text = "🎹".repeat(20000) + "x";
    await fs.writeFile(path.join(dir, "test.log"), text);
    await fs.symlink(path.join(root, "configs/env.config.js"), path.join(dir, "link.log"));
    assert.deepEqual((await logs.list()).files, ["test.log"]);
    for (const name of ["../configs/env.config.js", "link.log", "/etc/passwd", ""]) {
        await assert.rejects(logs.read(name));
        await assert.rejects(logs.remove(name));
    }
    const page = await logs.read("test.log");
    assert.ok(page.before > 0);
    assert.equal((await logs.read("test.log", page.before)).text + page.text, text);
    await logs.remove("test.log");
    assert.deepEqual((await logs.list()).files, []);
});

test("admin log action lists, reads and deletes files without changing settings", async t => {
    const admin = await fixture(t);
    let get, post;
    registerAdmin({
        use() {},
        get(url, handler) { get = handler; },
        post(url, json, handler) { post = handler; }
    }, admin, () => {});
    const dir = path.join(admin.root, "logs");
    await fs.mkdir(dir);
    await fs.writeFile(path.join(dir, "old.log"), "history");
    let data;
    const res = { json(value) { data = value; } };
    await get({}, res);
    const { instance, revision } = data;
    async function request(values) {
        await post({ params: { action: "logs" }, body: { instance, revision, values } }, res);
        return data;
    }
    assert.deepEqual((await request({})).files, ["old.log"]);
    assert.equal((await request({ name: "old.log" })).text, "history");
    assert.deepEqual((await request({ name: "old.log", remove: true })).files, []);
    assert.equal(admin.revision, revision);
});

test("diagnostics settings override startup filters and can be restored", async t => {
    const { root } = await fixture(t);
    const defaults = loadDefaults(root, ["--filter", "midi", "--db.filterout", "false"]);
    const admin = new AdminConfig(root, defaults);
    assert.equal(admin.defaults["db.filter"], "midi");
    assert.equal(admin.defaults["db.filterout"], "false");
    await admin.save({ "db.trace": true, "db.filter": "", "db.filterout": "beat" }, 0);
    const fresh = new AdminConfig(root, defaults);
    assert.equal(fresh.config["db.trace"], true);
    assert.equal(fresh.config["db.filter"], "");
    assert.equal(fresh.config["db.filterout"], "beat");
    await fresh.save(fresh.defaults, 0);
    assert.deepEqual(fresh.state().saved, fresh.defaults);
});

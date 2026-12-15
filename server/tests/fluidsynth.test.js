const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const FluidSynth = require("../modules/fluidsynth.module.js");
const MidiOuts = require("../modules/midi.midiouts.module.js");
const Router = require("../modules/router.websocketrouter.module.js");

function fixture(platform) {
    const events = [];
    const synth = new FluidSynth({ soundfont: __filename }, {
        readConfig: async () => "",
        platform, publish: state => events.push(state), reconnect: () => events.push("reconnected")
    });
    synth.wait = async () => {};
    synth.binary = async () => "/usr/bin/fluidsynth";
    synth.terminate = () => assert.fail("unexpected process signal");
    synth.launch = () => assert.fail("unexpected process launch");
    synth.command = async () => { throw Object.assign(new Error("absent"), { code: 1 }); };
    return { synth, events };
}

test("missing FluidSynth is reported without starting a process", async () => {
    const { synth, events } = fixture("darwin");
    synth.binary = async () => null;
    await synth.refresh();
    assert.deepEqual(events.pop(), { installed: false, running: false, error: "" });
    await synth.restart();
    assert.equal(events.at(-1).installed, false);
    assert.match(events.at(-1).error, /not found/);
});

for (const scope of ["--user", "--system"]) {
    test("Linux restarts the " + scope + " unit, checks it and reconnects only once", async () => {
        const { synth, events } = fixture("linux");
        let running = false;
        const restarts = [];
        synth.command = async (program, args) => {
            if (program === "pgrep") return "";
            assert.equal(program, "systemctl");
            if (args[0] !== scope) return "LoadState=not-found";
            if (args.includes("restart")) {
                restarts.push(args);
                running = true;
                return "";
            }
            return "LoadState=loaded\nActiveState=" + (running ? "active" : "inactive");
        };
        await synth.refresh();
        assert.equal(events[0].running, false);
        await Promise.all([synth.restart(), synth.restart()]);
        assert.deepEqual(restarts, [[scope, "--no-ask-password", "restart", "fluidsynth.service"]]);
        assert.equal(events[1].restarting, true);
        assert.equal(events[2], "reconnected");
        assert.equal(events[3].running, true);
    });
}

test("a failing service restart is visible and does not spawn a second synth", async () => {
    const { synth, events } = fixture("linux");
    synth.command = async (program, args) => {
        if (args.includes("restart")) throw new Error("permission denied");
        return "LoadState=loaded\nActiveState=active";
    };
    await synth.restart();
    assert.match(events.at(-1).error, /permissions/);
    assert.ok(!events.includes("reconnected"));
});

test("macOS restarts a loaded launchd job using its GUI domain", async () => {
    const { synth, events } = fixture("darwin");
    const commands = [];
    synth.command = async (program, args) => {
        assert.equal(program, "/bin/launchctl");
        commands.push(args);
        return "    state = running\n";
    };
    await synth.restart();
    const target = "gui/" + process.getuid() + "/homebrew.mxcl.fluidsynth";
    assert.deepEqual(commands, [["print", target], ["kickstart", "-k", target], ["print", target]]);
    assert.equal(events.at(-1).running, true);
});

for (const platform of ["darwin", "linux"]) {
    test(platform + " standalone restart checks the owner, stops one instance and uses the configured font", async () => {
        const { synth, events } = fixture(platform);
        let pid = 321;
        synth.command = async (program, args) => {
            if (program !== "pgrep") return "";
            assert.deepEqual(args, ["-x", "-u", String(process.getuid()), "fluidsynth"]);
            return String(pid);
        };
        synth.terminate = id => { assert.equal(id, 321); pid = 0; };
        synth.launch = async (binary, args) => {
            assert.equal(pid, 0);
            assert.equal(binary, "/usr/bin/fluidsynth");
            const drivers = platform === "darwin" ? ["coreaudio", "coremidi"] : ["pulseaudio", "alsa_seq"];
            const expected = ["-a", drivers[0], "-m", drivers[1], __filename];
            if (platform === "linux") expected.unshift("-i");
            assert.deepEqual(args, expected);
            pid = 322;
        };
        await synth.restart();
        assert.equal(pid, 322);
        assert.equal(events.at(-1).running, true);
        assert.ok(events.includes("reconnected"));
    });
}

test("standalone restart refuses ambiguous processes and missing fonts before stopping anything", async () => {
    const { synth, events } = fixture("darwin");
    synth.processes = async () => [1, 2];
    await synth.restart();
    assert.match(events.at(-1).error, /Multiple/);
    synth.processes = async () => [3];
    synth.config.soundfont = __filename + ".missing";
    await synth.restart();
    assert.match(events.at(-1).error, /SoundFont/);
});

test("WebSocket operations accept no client-selected paths, commands or process IDs", () => {
    const calls = [];
    const router = new Router({ fluidSynth: {
        refresh: (...args) => calls.push(["status", ...args]),
        stop: (...args) => calls.push(["stop", ...args]),
        restart: (...args) => calls.push(["restart", ...args])
    } });
    for (const address of ["getFluidSynthStatus", "restartFluidSynth", "stopFluidSynth"]) {
        router._onMessage({ address, data: { path: "ignored", pid: 100 } });
    }
    assert.deepEqual(calls, [["status"], ["restart"], ["stop"]]);
});

test("waiting for a MIDI port is nonblocking and reconnect replaces only FluidSynth", t => {
    const midi = Object.create(MidiOuts.prototype);
    const ports = ["USB"];
    let ready = 0;
    let restored = 0;
    let poll;
    t.mock.method(global, "setTimeout", fn => { poll = fn; });
    Object.assign(midi, {
        midiHardwareEngines: [], waitFor: ["FLUID"], matches: "all",
        onSynthConnected() { restored++; },
        easyMidi: {
            getOutputs: () => [...ports],
            Output: class {
                constructor(name) { this.name = name; }
                send() {}
                close() { this.closed = true; }
            }
        }
    });
    midi.init(() => ready++);
    assert.equal(ready, 0);
    ports.push("FluidSynth virtual port");
    poll();
    assert.equal(ready, 1);
    const [usb, old] = midi.midiHardwareEngines;
    midi.reconnectFluidSynth();
    poll();
    assert.equal(ready, 1);
    assert.equal(restored, 1);
    assert.equal(old.closed, true);
    assert.equal(midi.midiHardwareEngines[0], usb);
    assert.notEqual(midi.midiHardwareEngines[1], old);
    assert.equal(midi.midiHardwareEngines.length, 2);
});

for (const root of ["html", "html_new"]) {
    test(root + " collapsible synth panel handles installed, absent and busy states", () => {
        const read = name => fs.readFileSync(require.resolve("../" + root + "/" + name), "utf8");
        const html = read("conductor.html");
        assert.match(html, /<details class="synthPanel"[^>]*>\s*<summary>[\s\S]*?class="synthStatus"[\s\S]*?<\/summary>/);
        const elements = {};
        const panel = { dataset: {}, querySelector: key => elements[key] ??= {} };
        const sent = [];
        const render = vm.runInNewContext(read("js/classes/synth.js") + "\nconnectSynth(send)", {
            document: { getElementById: () => panel }, send: (...args) => sent.push(args)
        });
        const button = elements[".restartSynth"];
        render({ installed: false, running: false });
        assert.ok(button.hidden);
        const guide = elements[".installSynth"];
        assert.match(html, /class="installSynth" href="install-fluidsynth.html"/);
        assert.match(read("install-fluidsynth.html"), /brew install fluid-synth[\s\S]*apt install fluidsynth/);
        assert.equal(guide.hidden, false);
        render({ running: null, error: "Check failed" });
        assert.equal(guide.hidden, true);
        render({ installed: true, running: false });
        assert.equal(guide.hidden, true);
        assert.equal(button.hidden, false);
        button.onclick();
        button.onclick();
        assert.deepEqual(sent, [["restartFluidSynth", 1]]);
        assert.ok(button.disabled);
        render({ installed: true, running: true });
        assert.match(elements[".synthStatus"].textContent, /Running/);
        assert.equal(button.disabled, false);
        const stop = elements[".stopSynth"];
        assert.match(html, /class="stopSynth"[^>]*>Stop FluidSynth/);
        assert.equal(stop.disabled, false);
        stop.onclick();
        stop.onclick();
        assert.deepEqual(sent.slice(1), [["stopFluidSynth", 1]]);
        assert.ok(button.disabled);
        render({ installed: true, running: false });
        assert.ok(stop.disabled);
        assert.equal(button.disabled, false);
        render({ disconnected: true });
        assert.ok(button.disabled);
    });
}

const path = require("node:path");
const os = require("node:os");
const { findSoundfont } = require("../modules/fluidsynth-config.module.js");
const font = ["GeneralUserGS/GeneralUserGS.sf2", "GeneralUserGS.sf2"]
    .map(file => path.resolve(__dirname, "../soundfonts", file)).find(file => fs.existsSync(file));

test("Pi service environment file overrides defaults, skips comments and accepts spaces", async t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wcm-font-"));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const custom = path.join(dir, "Custom Piano.sf2");
    fs.symlinkSync(font, custom);
    const { synth } = fixture("linux");
    synth.command = async (program, args) => {
        if (args.includes("show")) return "LoadState=loaded\nActiveState=active";
        assert.deepEqual(args, ["--user", "cat", "fluidsynth.service"]);
        return 'EnvironmentFile=-/etc/default/fluidsynth\nExecStart=/usr/bin/fluidsynth -i $SOUND_FONT';
    };
    synth.readConfig = async filename => filename === "/etc/default/fluidsynth"
        ? "SOUND_FONT='" + custom + "' # piano\n#SOUND_FONT=/missing.sf2" : "";
    assert.equal(await synth.resolveSoundfont(), custom);
});

test("service CLI paths, environment settings and explicit command files are honored", async () => {
    for (const serviceText of [
        'ExecStart=/usr/bin/fluidsynth -i "' + font + '"',
        'Environment="SOUND_FONT=' + font + '"\nExecStart=/usr/bin/fluidsynth $SOUND_FONT',
        'ExecStart=/usr/bin/fluidsynth -f /etc/custom.conf'
    ]) {
        const actual = await findSoundfont({ platform: "linux", serviceText,
            read: async file => file === "/etc/custom.conf" ? 'load "' + font + '" 1 0' : "" });
        assert.equal(actual, font);
    }
});

test("macOS launchd arguments, user files and package prefixes supply the SoundFont", async () => {
    const { synth } = fixture("darwin");
    synth.command = async () => "arguments = {\n /opt/homebrew/bin/fluidsynth\n " + font + "\n }";
    assert.equal(await synth.resolveSoundfont(), font);
    synth.service = async () => null;
    for (const location of [path.join(os.homedir(), ".fluidsynth"), "/opt/homebrew/etc/fluidsynth.conf",
        "/usr/local/etc/fluidsynth.conf", "/etc/fluidsynth.conf"]) {
        synth.readConfig = async file => file === location ? 'load "' + font + '"' : "";
        assert.equal(await synth.resolveSoundfont(), font);
    }
});

test("no installation or unreadable SoundFont leaves the conductor fallback intact", async () => {
    const { synth } = fixture("darwin");
    synth.readConfig = async () => 'load "/missing/font.sf2"';
    assert.equal(await synth.resolveSoundfont(), __filename);
    synth.binary = async () => null;
    synth.readConfig = async () => { throw new Error("no config should be checked"); };
    assert.equal(await synth.resolveSoundfont(), __filename);
});

test("restart discovers a changed SoundFont for both the synth and the voice list", async () => {
    const { synth } = fixture("linux");
    let running = false;
    synth.processes = async () => running ? [123] : [];
    synth.readConfig = async name => name === "/etc/default/fluidsynth" ? 'SOUND_FONT=' + font : "";
    let launched, selected;
    synth.launch = async (file, args) => { launched = args.at(-1); running = true; };
    synth.onSoundfont = file => { selected = file; };
    await synth.restart();
    assert.equal(launched, font);
    assert.equal(selected, font);
});

test("managed SoundFont changes wait for a successful load before unloading", async () => {
    const switchFont = require("../modules/fluidsynth-shell.module");
    const { EventEmitter } = require("node:events");
    for (const accepted of [false, true]) {
        const commands = [];
        const socket = new EventEmitter();
        socket.setEncoding = socket.setTimeout = socket.destroy = () => {};
        socket.write = request => {
            const [command, echo] = request.split("\n");
            commands.push(command);
            const reply = command === "fonts" ?
                "ID  Name\n " + (commands.length === 1 ? "1  Old.sf2" : "2  New Bank.sf2") :
                accepted ? "loaded SoundFont has ID 2 and bankofs=0" : "load failed";
            socket.emit("data", reply + "\n" + echo.slice(5, 12));
            socket.emit("data", echo.slice(12) + "\n");
        };
        const change = switchFont("/New Bank.sf2", 9800, () => socket);
        if (accepted) await change;
        else await assert.rejects(change, /could not load/);
        assert.deepEqual(commands, ["fonts", 'load "/New Bank.sf2" 1',
            ...(accepted ? ["unload 1 1", "fonts"] : [])]);
    }
});

test("standalone FluidSynth launches with the performance's bank", async () => {
    const { synth, events } = fixture("darwin");
    let args;
    synth.launch = async (_, options) => { args = options; };
    synth.processes = async () => args ? [42] : [];
    await synth.useSoundfont(font);
    assert.equal(args.at(-1), font);
    assert.ok(events.includes("reconnected"));
});

test("Stop checks the standalone process and refuses ambiguous instances", async () => {
    const { synth, events } = fixture("darwin");
    let pids = [23, 24];
    synth.processes = async () => pids;
    await synth.stop();
    assert.match(events.at(-1).error, /Multiple/);
    pids = [23];
    synth.terminate = pid => { assert.equal(pid, 23); pids = []; };
    await synth.stop();
    assert.deepEqual(events.at(-1), { installed: true, running: false, error: "" });
    await synth.stop();
    assert.equal(events.at(-1).running, false);
});

for (const platform of ["darwin", "linux"]) {
    test(platform + " stops the active service and verifies its state", async () => {
        const { synth, events } = fixture(platform);
        let active = true;
        synth.command = async (program, args) => {
            if (program === "pgrep") return "";
            if (args[0] === "print") return active ? "state = running" : "state = exited";
            if (args[1] === "show") return "LoadState=loaded\nActiveState=" + (active ? "active" : "inactive");
            assert.deepEqual(args, platform === "darwin"
                ? ["kill", "SIGTERM", "gui/" + process.getuid() + "/homebrew.mxcl.fluidsynth"]
                : ["--user", "--no-ask-password", "stop", "fluidsynth.service"]);
            active = false;
        };
        await synth.stop();
        assert.equal(events[0].stopping, true);
        assert.deepEqual(events.at(-1), { installed: true, running: false, error: "" });
    });
}

test("startup restores the performance bank before optional FluidSynth launch", async () => {
    const Library = require("../modules/soundfont-library.module");
    for (const enabled of [false, true]) {
        const { synth } = fixture("darwin");
        synth.config.startFluidSynth = enabled;
        const launches = [];
        synth.processes = async () => launches.length ? [123] : [];
        synth.launch = async (binary, args) => launches.push(args.at(-1));
        const orchestra = {};
        const library = new Library({ directory: path.dirname(font), synth, orchestra, socket: { sendMessage() {} } });
        await library.startup(async () => {
            await library.restore(path.basename(font));
            assert.equal(launches.length, 0);
        });
        assert.equal(library.error, "");
        assert.equal(orchestra.soundfontFile, font);
        assert.deepEqual(launches, enabled ? [font] : []);
        await synth.ensureStarted(font);
        assert.equal(synth.error, "");
        assert.deepEqual(launches, enabled ? [font] : []);
    }
});

test("automatic startup starts a stopped Linux service only once", async () => {
    const { synth } = fixture("linux");
    synth.config.startFluidSynth = true;
    let starts = 0;
    synth.service = async () => ({ running: starts > 0, restart: async () => { starts++; } });
    synth.resolveSoundfont = async () => font;
    await synth.ensureStarted(font);
    await synth.ensureStarted(font);
    assert.equal(synth.error, "");
    assert.equal(starts, 1);
});

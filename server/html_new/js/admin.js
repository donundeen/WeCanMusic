"use strict";
const byId = id => document.getElementById(id);
const form = byId("settings");
const save = byId("save");
const restart = byId("restart");
const login = byId("login");
let state;
let token = "";
let dirty = false;
const groups = {
    "Diagnostics": ["db.active", "db.trace", "db.filter", "db.filterout", "db.logToFile", "db.logFileName"],
    "UDP network": ["UDPSendIP", "UDPSendPort", "UDPListenPort"],
    "Web server": ["defaultWebpage", "webserverPort", "websocketPort", "useHttps", "httpsWebserverPort", "httpsWebsocketPort"],
    "MIDI and playback": ["startFluidSynth", "useMidiOut", "midiOutPortname", "midiWaitForPortnames", "UDPSendMidiMakenote", "UDPSendMidiNote", "UDPSendNoteList", "quantizeTime", "performanceList"]
};

function statusMessage(message, error = false) {
    byId("status").textContent = message;
    byId("status").classList.toggle("error", error);
}

async function request(action = "", values) {
    const headers = { "X-Conductor-Admin": "1" };
    if (token) headers.Authorization = "Bearer " + token;
    const options = { headers, cache: "no-store" };
    if (action) {
        headers["Content-Type"] = "application/json";
        options.method = "POST";
        options.body = JSON.stringify({ instance: state.instance, revision: state.revision, values });
    }
    const response = await fetch("/api/admin" + action, options);
    if (response.status === 401) login.hidden = false;
    const data = await response.json();
    if (!response.ok) throw Error(data.error);
    return data;
}

function portSetting(key) {
    return key === "midiOutPortname" || key === "midiWaitForPortnames";
}

function write(input, value) {
    if (portSetting(input.id)) {
        input.value = Array.isArray(value) ? JSON.stringify(value) : String(value);
        return;
    }
    if (typeof value === "boolean") input.checked = value;
    else input.value = Array.isArray(value) ? JSON.stringify(value, null, 2) : value;
}

function read(key) {
    const input = byId(key);
    const value = state.defaults[key];
    if (portSetting(key)) {
        const text = input.value.trim();
        if (key === "midiOutPortname" && text === "all") return "all";
        try { return JSON.parse(text); }
        catch { throw Error("Check the format of " + key + "."); }
    }
    if (typeof value === "boolean") return input.checked;
    if (typeof value === "number") return input.valueAsNumber;
    if (Array.isArray(value)) {
        try { return JSON.parse(input.value); }
        catch { throw Error(key + " must be a JSON array."); }
    }
    if (key === "db.filter" || key === "db.filterout") return input.value;
    return input.value.trim();
}

function changed() {
    dirty = false;
    for (const key of Object.keys(state.defaults)) {
        const input = byId(key);
        let value;
        try { value = JSON.stringify(read(key)); } catch { value = undefined; }
        if (value !== JSON.stringify(state.saved[key])) dirty = true;
        input.closest(".row").querySelector("button").disabled = value === JSON.stringify(state.defaults[key]);
    }
    save.disabled = !dirty;
    restart.disabled = dirty;
    statusMessage(dirty ? "Unsaved changes" : state.pending ? "Saved. Restart to apply changes." : "Settings match the running server.");
}

function render(data) {
    state = data;
    byId("logs").hidden = false;
    login.hidden = true;
    if (data.network !== undefined) {
        const { addresses = [], routers = [] } = data.network || {};
        const format = list => list.map(({ address, name }) => name ? address + " (" + name + ")" : address).join("\n");
        byId("serverIPs").textContent = format(addresses.filter(item => item.version === 4)) || "No IPv4 address detected";
        byId("routerIPs").textContent = format(routers) || "No IPv4 gateway detected";
        const ipv6 = addresses.filter(item => item.version === 6);
        byId("ipv6").hidden = !ipv6.length;
        byId("serverIPv6").textContent = format(ipv6);
        byId("network").hidden = false;
    }
    form.replaceChildren();
    const hints = {
        "db.active": "Enable debug logging in the server and browser consoles. Reload open pages after restarting.",
        "db.trace": "Show a stack trace for each server console debug message.",
        "db.filter": "Only log server messages containing this exact text. Leave blank for all.",
        "db.filterout": "Skip server messages containing this exact text. Leave blank to disable.",
        "db.logToFile": "Append server debug messages to a file even when console logging is off.",
        "db.logFileName": "Filename inside logs/. Changing it keeps the previous file.",
        startFluidSynth: "Start FluidSynth when the conductor starts if it is installed and stopped.",
        midiOutPortname: 'Use all or a JSON array of case-insensitive patterns, e.g. ["FLUID", "USB"].',
        midiWaitForPortnames: 'Playback waits for every pattern to match an enabled output. Example ["FLUID"]. Use false to skip waiting.',
        useHttps: "Requires cert/key.pem and cert/cert.pem.",
        websocketPort: "Use the web port to share one listener.",
        quantizeTime: "JSON array of " + state.lengths.join(", ") + ". Use [] to disable.",
        performanceList: "JSON array of fileName and sayName pairs for OSC selection. Use [] for all files.",
        UDPSendMidiNote: "Reserved. No separate MIDI note sender is active."
    };
    for (const [title, keys] of Object.entries(groups)) {
        const heading = document.createElement("h2");
        heading.textContent = title;
        const section = document.createElement("section");
        form.append(heading, section);
        for (const key of keys) {
            const fallback = state.defaults[key];
            const row = byId("row").content.firstElementChild.cloneNode(true);
            const input = document.createElement(portSetting(key) || Array.isArray(fallback) ? "textarea" : "input");
            input.id = key;
            if (portSetting(key)) input.rows = 2;
            else if (typeof fallback === "boolean") input.type = "checkbox";
            else if (typeof fallback === "number") Object.assign(input, { type: "number", min: 1, max: 65535, required: true });
            else if (Array.isArray(fallback)) input.rows = key === "performanceList" ? 14 : 4;
            else input.required = key !== "db.filter" && key !== "db.filterout";
            write(input, state.saved[key]);
            row.querySelector("label").htmlFor = key;
            row.querySelector("label").textContent = key;
            row.querySelector(".setting small").textContent = hints[key] || "";
            row.querySelector(".field").append(input);
            row.querySelector("code").textContent = Array.isArray(fallback) ? JSON.stringify(fallback, null, 2) : String(fallback);
            const restore = row.querySelector("button");
            restore.setAttribute("aria-label", "Restore " + key);
            restore.onclick = () => { write(input, fallback); changed(); };
            section.append(row);
        }
    }
    changed();
}

async function load() {
    try { render(await request()); }
    catch (error) { statusMessage(error.message, true); }
}
login.onsubmit = event => {
    event.preventDefault();
    token = byId("token").value.trim();
    byId("token").value = "";
    load();
};
form.oninput = changed;
form.onsubmit = async event => {
    event.preventDefault();
    if (save.disabled) return;
    form.inert = save.disabled = restart.disabled = true;
    try {
        const values = Object.fromEntries(Object.keys(state.defaults).map(key => [key, read(key)]));
        render(await request("/save", values));
    } catch (error) {
        save.disabled = false;
        statusMessage(error.message, true);
    } finally { form.inert = false; }
};

restart.onclick = async () => {
    const url = new URL("/admin.html", location.href);
    url.protocol = state.https ? "https:" : "http:";
    url.port = state.port;
    if (!confirm("Restart conductor.node.js? Playback will stop and clients will disconnect. Reopen " + url.href)) return;
    form.inert = restart.disabled = true;
    statusMessage("Restarting conductor…");
    try {
        await request("/restart");
        if (url.origin !== location.origin) {
            statusMessage("Restart requested. Open the new server address. ");
            const link = document.createElement("a");
            link.href = link.textContent = url.href;
            byId("status").append(link);
            return;
        }
        for (let i = 0; i < 30; i++) {
            await new Promise(resolve => setTimeout(resolve, 1000));
            const data = await request().catch(() => null);
            if (data && data.instance !== state.instance) {
                render(data);
                statusMessage("Conductor restarted. Refresh any open conductor or live pages.");
                return;
            }
        }
        throw Error("Restart not confirmed. Check the conductor log and reload this page.");
    } catch (error) {
        statusMessage(error.message, true);
        restart.disabled = false;
    } finally { form.inert = false; }
};
load();

const viewer = byId("logViewer");
const logText = byId("logText");
const logStatus = byId("logStatus");
let earlier = 0;
let logRequest = 0;

async function showLog(name, before) {
    const id = ++logRequest;
    logStatus.textContent = "Reading…";
    try {
        const page = await request("/logs", { name, before });
        if (id !== logRequest) return;
        logStatus.textContent = "";
        byId("logName").textContent = name;
        viewer.hidden = false;
        earlier = page.before;
        byId("olderLogs").hidden = !earlier;
        const previousHeight = logText.scrollHeight;
        const previousTop = logText.scrollTop;
        if (before) logText.prepend(page.text);
        else logText.textContent = page.text || "This file is empty.";
        logText.scrollTop = before ? previousTop + logText.scrollHeight - previousHeight : logText.scrollHeight;
    } catch (error) {
        if (id === logRequest) logStatus.textContent = error.message;
    }
}

async function listLogs(removeName) {
    const id = ++logRequest;
    logStatus.textContent = "Loading…";
    try {
        const data = await request("/logs", removeName ? { name: removeName, remove: true } : {});
        if (id !== logRequest) return;
        const list = byId("logFiles");
        list.replaceChildren();
        if (removeName === byId("logName").textContent || !data.files.includes(byId("logName").textContent)) {
            viewer.hidden = true;
            logText.replaceChildren();
        }
        logStatus.textContent = data.files.length ? "" : "No log files yet.";
        for (const name of data.files) {
            const row = document.createElement("div");
            const open = document.createElement("button");
            const remove = document.createElement("button");
            const active = data.active === name;
            open.textContent = name + (active ? " · active" : "");
            open.onclick = () => showLog(name);
            remove.textContent = "Delete";
            remove.setAttribute("aria-label", "Delete " + name);
            remove.onclick = () => {
                if (confirm("Delete " + name + " permanently?" +
                    (active ? " Logging will continue in a new file with the same name." : ""))) listLogs(name);
            };
            row.append(open, remove);
            list.append(row);
        }
    } catch (error) {
        if (id === logRequest) logStatus.textContent = error.message;
    }
}

byId("logs").ontoggle = () => { if (byId("logs").open) listLogs(); };
byId("refreshLogs").onclick = () => listLogs();
byId("olderLogs").onclick = () => showLog(byId("logName").textContent, earlier);
byId("latestLogs").onclick = () => showLog(byId("logName").textContent);

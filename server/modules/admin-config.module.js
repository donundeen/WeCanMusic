const fs = require("node:fs");
const path = require("node:path");
const net = require("node:net");
const tls = require("node:tls");
const { isDeepStrictEqual } = require("node:util");
const documents = require("./documentfiles.module");

const LogFiles = require("./log-files.module");

const fields = [
    "db.active", "db.trace", "db.filter", "db.filterout", "db.logToFile", "db.logFileName",
    "UDPSendPort", "UDPSendIP", "UDPListenPort",
    "websocketPort", "webserverPort", "useHttps", "httpsWebsocketPort", "httpsWebserverPort",
    "quantizeTime", "performanceList", "defaultWebpage",
    "startFluidSynth", "midiOutPortname", "midiWaitForPortnames",
    "useMidiOut", "UDPSendMidiMakenote", "UDPSendMidiNote", "UDPSendNoteList"
];

function loadDefaults(root, args = process.argv.slice(2)) {
    const load = name => require(path.join(root, "configs", name));
    const env = load("env.config.js");
    const base = load("conductor.config.js");
    const defaults = { ...base, ...load(env.env + ".conductor.config.js"), ...env };
    for (let i = 0; i < args.length - 1; i++) {
        if (!args[i].startsWith("--")) continue;
        const key = args[i] === "--filter" ? "db.filter" : args[i].slice(2);
        if (!Object.hasOwn(defaults, key)) continue;
        const value = args[++i];
        if (key === "db.filter" || key === "db.filterout") {
            defaults[key] = value;
        } else if (key === "midiWaitForPortnames" && value === "false") {
            defaults[key] = false;
        } else if (key === "midiOutPortname" && value.startsWith("[")) {
            defaults[key] = JSON.parse(value);
        } else if (Array.isArray(base[key])) {
            defaults[key] = value.startsWith("[") ? JSON.parse(value) : [value];
        } else if (typeof base[key] === "number" && fields.includes(key)) {
            defaults[key] = Number(value);
        } else {
            defaults[key] = value === "true" ? true : value === "false" ? false : value;
        }
    }
    return defaults;
}

function tlsOptions(root) {
    return {
        key: fs.readFileSync(path.join(root, "cert/key.pem")),
        cert: fs.readFileSync(path.join(root, "cert/cert.pem"))
    };
}

function ports(config) {
    return config.useHttps ? [config.httpsWebserverPort, config.httpsWebsocketPort] :
        [config.webserverPort, config.websocketPort];
}

class AdminConfig {
    constructor(root, defaults = loadDefaults(root)) {
        this.root = root;
        this.logs = new LogFiles(root);
        this.file = path.join(root, "configs/admin.overrides.json");
        this.defaults = Object.fromEntries(fields.map(key => [key, defaults[key]]));
        this.lengths = defaults.noteLengths;
        this.webRoot = path.join(root, defaults.webInterface === "new" ? "html_new" : "html");
        this.overrides = {};
        try {
            this.overrides = this.validate(JSON.parse(fs.readFileSync(this.file, "utf8")));
        } catch (error) {
            if (error.code !== "ENOENT") console.error("Ignoring invalid admin overrides.", error.message);
        }
        this.active = { ...this.defaults, ...this.overrides };
        this.config = { ...defaults, ...this.overrides };
        this.revision = 0;
    }

    validate(input) {
        if (!input || typeof input !== "object" || Array.isArray(input)) throw Error("Expected a settings object.");
        const result = {};
        for (const [key, value] of Object.entries(input)) {
            const fallback = this.defaults[key];
            if (!fields.includes(key)) throw Error("Unknown setting.");
            if (key === "midiOutPortname" || key === "midiWaitForPortnames") {
                const special = key === "midiOutPortname" ? "all" : false;
                if (value !== special) {
                    if (!Array.isArray(value)) throw Error(key + " expects " + special + " or a JSON array of patterns.");
                    for (const pattern of value) {
                        if (typeof pattern !== "string" || !pattern.trim()) throw Error(key + " requires nonempty strings.");
                        try { new RegExp(pattern, "i"); }
                        catch { throw Error("Invalid regular expression in " + key + "."); }
                    }
                }
            } else if (typeof value !== typeof fallback || Array.isArray(value) !== Array.isArray(fallback)) {
                throw Error("Incorrect type for " + key);
            }
            if (key.endsWith("Port") && (!Number.isInteger(value) || value < 1 || value > 65535)) {
                throw Error(key + " must be between 1 and 65535.");
            }
            if (key === "db.logFileName") LogFiles.validate(value);
            if (key === "UDPSendIP" && !net.isIPv4(value)) throw Error("Enter an IPv4 address.");
            if (key === "defaultWebpage") {
                if (!/^[\w.-]+\.html$/i.test(value) || !fs.existsSync(documents.file(this.webRoot, value))) {
                    throw Error("Choose an existing HTML page in the active web folder.");
                }
            }
            if (key === "quantizeTime" && !value.every(name => this.lengths.includes(name))) {
                throw Error("Unknown quantization. Choose from " + this.lengths.join(", ") + ".");
            }
            if (key === "performanceList") {
                for (const entry of value) {
                    if (typeof entry?.sayName !== "string" || !entry.sayName.trim() ||
                        Object.keys(entry).some(k => !["fileName", "sayName"].includes(k))) {
                        throw Error("Each performance needs a fileName and a sayName.");
                    }
                    documents.file(".", entry.fileName);
                }
            }
            if (!isDeepStrictEqual(value, fallback)) result[key] = value;
        }
        return result;
    }

    state() {
        const saved = { ...this.defaults, ...this.overrides };
        return {
            defaults: this.defaults, saved, revision: this.revision,
            pending: !isDeepStrictEqual(this.active, saved),
            lengths: this.lengths, port: ports(saved)[0], https: saved.useHttps
        };
    }

    checkHttps(overrides) {
        if (overrides.useHttps ?? this.defaults.useHttps) {
            try { tls.createSecureContext(tlsOptions(this.root)); }
            catch { throw Error("HTTPS requires a valid matching cert/key.pem and cert/cert.pem on the server."); }
        }
    }

    async save(input, revision, checkPorts) {
        if (this.saving || revision !== this.revision) throw Error("Settings changed. Reload the page before saving.");
        const overrides = this.validate(input);
        this.checkHttps(overrides);
        this.saving = true;
        try {
            await checkPorts?.(this.active, { ...this.defaults, ...overrides });
            await documents.replace(this.file, JSON.stringify(overrides, null, 2) + "\n");
            this.overrides = overrides;
            this.revision++;
            return this.state();
        } finally {
            this.saving = false;
        }
    }
}

module.exports = { AdminConfig, loadDefaults, ports, tlsOptions };

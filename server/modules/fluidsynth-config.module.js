const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");

// Read literal paths only. Never run commands or source a system environment file.
function words(line) {
    const parts = line.match(/(?:[^\s"'\\]|\\.|"[^"]*"|'[^']*')+/g) || [];
    const comment = parts.findIndex(part => part.startsWith("#"));
    return parts.slice(0, comment < 0 ? parts.length : comment)
        .map(part => part.replace(/"([^"]*)"|'([^']*)'|\\(.)/g, (_, double, single, escaped) =>
            double ?? single ?? escaped));
}

function locations(platform, binary, home) {
    const files = [];
    if (platform === "linux") files.push("/etc/default/fluidsynth", "/etc/conf.d/fluidsynth");
    files.push(path.join(home, ".fluidsynth"),
        path.join(process.env.XDG_CONFIG_HOME || path.join(home, ".config"), "fluidsynth/fluidsynth.conf"));
    if (binary) files.push(path.resolve(path.dirname(binary), "../etc/fluidsynth.conf"));
    if (platform === "darwin") files.push("/opt/homebrew/etc/fluidsynth.conf", "/opt/local/etc/fluidsynth.conf");
    files.push("/usr/local/etc/fluidsynth.conf", "/etc/fluidsynth.conf", "/etc/fluidsynth/fluidsynth.conf");
    return [...new Set(files)];
}

async function findSoundfont({ platform, binary, serviceText = "", args = [], home = os.homedir(),
    read = filename => fs.readFile(filename, "utf8") }) {
    const checked = new Set();
    const resolve = (name, dir) => path.resolve(dir, name.replace(/^(?:~|\$HOME|\$\{HOME\})(?=\/)/, home));

    async function font(name, dir) {
        if (!name || !/\.sf[23]$/i.test(name)) return;
        const filename = resolve(name, dir);
        try {
            await fs.access(filename, fs.constants.R_OK);
            if ((await fs.stat(filename)).isFile()) return filename;
        } catch { /* Try the next candidate. */ }
    }

    async function config(filename) {
        if (checked.has(filename)) return;
        checked.add(filename);
        const text = await read(filename).catch(() => "");
        // Later assignments and load commands take precedence.
        for (const line of text.split(/\r?\n/).reverse()) {
            const match = line.trim().match(/^(?:(?:export\s+)?SOUND_?FONT\s*=\s*|load\s+|set\s+synth\.default-soundfont\s+)(.+)$/i);
            if (!match) continue;
            const found = await font(words(match[1])[0], path.dirname(filename));
            if (found) return found;
        }
    }

    const cli = [...args];
    const environments = [];
    const assignments = [];
    for (const line of serviceText.replace(/\\\r?\n/g, " ").split(/\r?\n/)) {
        const match = line.trim().match(/^(ExecStart|EnvironmentFile|Environment)\s*=\s*(.*)$/);
        if (!match) continue;
        const [, directive, value] = match;
        if (directive === "ExecStart") cli.splice(0, cli.length, ...words(value));
        else if (directive === "EnvironmentFile") {
            for (const file of words(value)) environments.push(file.replace(/^-/, ""));
        } else {
            for (const setting of words(value)) {
                const assignment = setting.match(/^SOUND_?FONT=(.+)$/i);
                if (assignment) assignments.push(assignment[1]);
            }
        }
    }
    for (let i = cli.length - 1; i >= 0; i--) {
        const arg = String(cli[i]);
        const isConfig = ["-f", "--load-config"].includes(cli[i - 1]) || arg.startsWith("--load-config=");
        const found = isConfig
            ? await config(resolve(arg.replace(/^--load-config=/, ""), home))
            : await font(arg, home);
        if (found) return found;
    }
    for (const file of environments.reverse()) {
        const found = await config(resolve(file, home));
        if (found) return found;
    }
    for (const name of assignments.reverse()) {
        const found = await font(name, home);
        if (found) return found;
    }
    for (const file of locations(platform, binary, home)) {
        const found = await config(resolve(file, home));
        if (found) return found;
    }
}

module.exports = { findSoundfont, locations };

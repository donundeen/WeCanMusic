const net = require("node:net");
const { randomUUID } = require("node:crypto");

// Use the existing local FluidSynth command server. Never expose its commands
// or its host/port to the WebSocket client.
async function switchSoundfont(filename, port = 9800, connect = net.createConnection) {
    if (/[\x00-\x1f]/.test(filename)) throw new Error("Invalid SoundFont name.");
    const socket = connect({ host: "127.0.0.1", port });
    socket.setEncoding("utf8");
    socket.setTimeout(15000, () => socket.destroy(new Error("FluidSynth timed out.")));
    let pending;
    socket.on("error", () => pending?.reject(new Error("Cannot reach the local FluidSynth shell. Check its -s option and shell port.")));
    socket.on("close", () => pending?.reject(new Error("FluidSynth closed the connection.")));
    socket.on("data", chunk => {
        if (!pending) return;
        pending.output += chunk;
        const end = pending.output.indexOf(pending.marker);
        if (end >= 0) {
            pending.resolve(pending.output.slice(0, end));
            pending = null;
        }
    });
    function command(line) {
        return new Promise((resolve, reject) => {
            const marker = randomUUID();
            pending = { marker, output: "", resolve, reject };
            socket.write(line + "\necho " + marker + "\n");
        });
    }
    try {
        const before = await command("fonts");
        if (!/ID\s+Name|no soundfont/i.test(before)) throw new Error("Unexpected FluidSynth shell response.");
        const previous = [...before.matchAll(/^\s*(\d+)\s+(.+)$/gm)];
        // Load first so a rejected file leaves the previous bank available.
        const result = await command('load "' + filename.replace(/["\\]/g, "\\$&") + '" 1');
        const id = result.match(/loaded SoundFont has ID (\d+)/i)?.[1];
        if (!id) throw new Error("FluidSynth could not load this SoundFont.");
        if (previous.length && previous[0][1] !== id) await command("unload " + previous[0][1] + " 1");
        const after = await command("fonts");
        if (after.match(/^\s*(\d+)\s+.+$/m)?.[1] !== id) throw new Error("FluidSynth did not confirm the selected SoundFont.");
    } finally {
        socket.destroy();
    }
}

module.exports = switchSoundfont;

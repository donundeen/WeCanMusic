const fs = require("node:fs");
const path = require("node:path");
const { randomBytes, randomUUID } = require("node:crypto");
const net = require("node:net");
const dgram = require("node:dgram");
const networkInfo = require("./admin-network.module");
const { ports } = require("./admin-config.module");

function adminToken(root) {
    if (process.env.WCM_ADMIN_TOKEN) return process.env.WCM_ADMIN_TOKEN;
    const file = path.join(root, "configs/admin.token");
    try {
        fs.writeFileSync(file, randomBytes(24).toString("hex") + "\n", { mode: 0o600, flag: "wx" });
    } catch (error) {
        if (error.code !== "EEXIST") throw error;
    }
    return fs.readFileSync(file, "utf8").trim();
}

function checkPort(port, udp) {
    return new Promise((resolve, reject) => {
        const probe = udp ? dgram.createSocket("udp4") : net.createServer();
        probe.once("error", () => reject(Error((udp ? "UDP" : "TCP") + " port " + port + " is unavailable.")));
        const ready = () => probe.close(resolve);
        if (udp) probe.bind(port, ready);
        else probe.listen(port, ready);
    });
}

async function checkPorts(active, next) {
    for (const port of new Set(ports(next))) {
        if (!ports(active).includes(port)) await checkPort(port, false);
    }
    if (active.UDPListenPort !== next.UDPListenPort) await checkPort(next.UDPListenPort, true);
}

function registerAdmin(app, settings, restart) {
    const instance = randomUUID();
    let token;
    try {
        token = adminToken(settings.root);
    } catch (error) {
        console.warn("Remote administration disabled. Unable to access configs/admin.token.", error.message);
    }
    let restarting = false;
    const state = () => ({ ...settings.state(), instance });

    app.use("/api/admin", (req, res, next) => {
        res.set("Cache-Control", "no-store");
        const origin = req.get("Origin");
        if (req.get("X-Conductor-Admin") !== "1" ||
            (origin && origin !== req.protocol + "://" + req.get("host"))) {
            return res.status(403).json({ error: "Open the admin page on the conductor server." });
        }
        const local = ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress) &&
            ["localhost", "127.0.0.1", "[::1]"].includes(req.hostname);
        if (!local && (!token || req.get("Authorization") !== "Bearer " + token)) {
            return res.status(401).json({ error: "Enter the server admin token." });
        }
        next();
    });
    app.get("/api/admin", async (req, res) => {
        const network = await networkInfo().catch(() => null);
        res.json({ ...state(), network });
    });
    app.post("/api/admin/:action", require("express").json(), async (req, res) => {
        try {
            if (restarting || settings.saving || req.body.instance !== instance ||
                req.body.revision !== settings.revision) {
                return res.status(409).json({ error: "Server settings changed. Reload this page." });
            }
            if (req.params.action === "logs") {
                const { name, before, remove } = req.body.values || {};
                if (remove === true) await settings.logs.remove(name);
                else if (name !== undefined) return res.json(await settings.logs.read(name, before));
                return res.json(await settings.logs.list());
            }
            if (req.params.action === "save") {
                await settings.save(req.body.values, req.body.revision, checkPorts);
                return res.json(state());
            }
            if (req.params.action !== "restart") return res.sendStatus(404);
            settings.checkHttps(settings.overrides);
            restarting = true;
            await checkPorts(settings.active, state().saved);
            res.once("finish", restart);
            res.json(state());
        } catch (error) {
            restarting = false;
            res.status(400).json({ error: error.message });
        }
    });
}

module.exports = { registerAdmin, checkPorts };

const os = require("node:os");
const net = require("node:net");
const run = require("node:util").promisify(require("node:child_process").execFile);

async function defaultRoutes(platform, execute) {
    const options = { timeout: 2000 };
    if (platform === "darwin") {
        const { stdout } = await execute("/sbin/route", ["-n", "get", "default"], options);
        const address = stdout.match(/^\s*gateway:\s*(\S+)/m)?.[1];
        const name = stdout.match(/^\s*interface:\s*(\S+)/m)?.[1];
        return net.isIPv4(address) ? [{ name, address }] : [];
    }
    if (platform === "linux") {
        const { stdout } = await execute("ip", ["-4", "route", "show", "default"], options);
        return stdout.split("\n").flatMap(line => {
            const address = line.match(/\bvia\s+(\S+)/)?.[1];
            const name = line.match(/\bdev\s+(\S+)/)?.[1];
            return net.isIPv4(address) ? [{ name, address }] : [];
        });
    }
    return [];
}

module.exports = async function networkInfo(platform = process.platform, interfaces = os.networkInterfaces, execute = run) {
    const addresses = [];
    for (const [name, entries] of Object.entries(interfaces())) {
        for (const { address, internal } of entries || []) {
            if (!internal) addresses.push({ name, address, version: net.isIP(address) });
        }
    }
    const routers = await defaultRoutes(platform, execute).catch(() => []);
    return { addresses, routers };
};

const fs = require("node:fs/promises");
const path = require("node:path");
const { execFile, spawn } = require("node:child_process");
const { promisify } = require("node:util");
const { setTimeout: delay } = require("node:timers/promises");

const execute = promisify(execFile);
const switchSoundfont = require("./fluidsynth-shell.module.js");
const unit = "fluidsynth.service";
const { findSoundfont } = require("./fluidsynth-config.module.js");

async function accessible(filename, mode) {
    try {
        await fs.access(filename, mode);
        return (await fs.stat(filename)).isFile();
    } catch {
        return false;
    }
}

class FluidSynth {
    constructor(config, { publish, reconnect, onSoundfont, readConfig, platform = process.platform } = {}) {
        this.config = config;
        this.platform = platform;
        this.publish = publish;
        this.onSoundfont = onSoundfont;
        this.readConfig = readConfig;
        this.reconnect = reconnect;
        this.error = "";
        this.busy = false;
        this.wait = delay;
        this.terminate = pid => process.kill(pid, "SIGTERM");
    }

    async command(program, args, timeout = 2500) {
        const { stdout } = await execute(program, args, { timeout });
        return stdout;
    }

    async binary() {
        const dirs = ["/opt/homebrew/bin", "/usr/local/bin", "/opt/local/bin", "/usr/bin", ...(process.env.PATH || "").split(":")];
        const candidates = [this.config.fluidPath, ...dirs.filter(Boolean).map(dir => path.join(dir, "fluidsynth"))];
        for (const candidate of new Set(candidates)) {
            if (candidate && await accessible(candidate, fs.constants.X_OK)) return candidate;
        }
        return null;
    }

    async service() {
        if (this.platform === "darwin") {
            const label = this.config.fluidLaunchLabel || "homebrew.mxcl.fluidsynth";
            const target = "gui/" + process.getuid() + "/" + label;
            const info = await this.command("/bin/launchctl", ["print", target]).catch(() => "");
            if (info) return {
                args: (info.match(/arguments = \{([\s\S]*?)\n\s*\}/)?.[1] || "")
                    .split("\n").map(line => line.trim()).filter(Boolean),
                running: /^\s*state = running\s*$/m.test(info),
                stop: () => this.command("/bin/launchctl", ["kill", "SIGTERM", target]),
                restart: () => this.command("/bin/launchctl", ["kickstart", "-k", target], 15000)
            };
        }
        if (this.platform === "linux") {
            let stopped;
            for (const scope of ["--user", "--system"]) {
                const info = await this.command("systemctl", [
                    scope, "show", "--property=LoadState,ActiveState", unit
                ]).catch(() => "");
                if (!/^LoadState=loaded$/m.test(info)) continue;
                const service = {
                    scope,
                    running: /^ActiveState=active$/m.test(info),
                    stop: () => this.command("systemctl", [scope, "--no-ask-password", "stop", unit], 15000),
                    restart: () => this.command("systemctl", [scope, "--no-ask-password", "restart", unit], 15000)
                };
                if (service.running) return service;
                stopped ??= service;
            }
            return stopped;
        }
        return null;
    }

    async resolveSoundfont(installation) {
        const fallback = path.resolve(__dirname, "..", this.config.soundfont);
        const { binary, service } = installation || {
            binary: await this.binary(),
            service: await this.service()
        };
        if (!binary && !service) return fallback;
        const serviceText = service?.scope
            ? await this.command("systemctl", [service.scope, "cat", unit]).catch(() => "")
            : "";
        const discovered = await findSoundfont({
            platform: this.platform, binary, serviceText,
            args: service?.args || this.config.fluidArgs || [],
            read: this.readConfig
        });
        return discovered || fallback;
    }

    async processes() {
        try {
            const output = await this.command("pgrep", ["-x", "-u", String(process.getuid()), "fluidsynth"]);
            return output.trim().split(/\s+/).map(Number).filter(pid => Number.isInteger(pid) && pid > 1);
        } catch (error) {
            if (error.code === 1) return [];
            throw new Error("Cannot check FluidSynth processes. Check pgrep availability.");
        }
    }

    async inspect() {
        const [binary, service] = await Promise.all([this.binary(), this.service()]);
        if (service?.running) return { binary, service, running: true };
        if (!binary && !service) return { binary, service, running: false, pids: [] };
        const pids = await this.processes();
        return { binary, service, pids, running: pids.length > 0 };
    }

    async refresh() {
        if (this.busy || this.checking) return;
        const check = Symbol();
        this.checking = check;
        try {
            const { binary, service, running } = await this.inspect();
            if (this.checking === check) this.publish({ installed: !!(binary || service), running, error: this.error });
        } catch (error) {
            if (this.checking === check) this.publish({ running: null, error: error.message });
        } finally {
            if (this.checking === check) this.checking = null;
        }
    }

    async stop() {
        if (this.busy) return;
        this.busy = true;
        this.checking = null;
        this.error = "";
        this.publish({ installed: true, stopping: true });
        try {
            const { service, pids } = await this.inspect();
            if (service?.running) {
                await service.stop().catch(() => {
                    throw new Error("Could not stop the FluidSynth service. Check service permissions.");
                });
                for (let i = 0; i < 15; i++) {
                    await this.wait(200);
                    if (!(await this.inspect()).running) return;
                }
                throw new Error("FluidSynth is still running. Check for automatic service restarts.");
            }
            await this.stopStandalone(pids);
        } catch (error) {
            this.error = error.message;
        } finally {
            this.busy = false;
            await this.refresh();
        }
    }

    async stopStandalone(pids) {
        if (pids.length > 1) throw new Error("Multiple FluidSynth processes found. Stop the extra instances first.");
        // Only stop a single, exact-name instance owned by the conductor user.
        if (pids.length) {
            const current = await this.processes();
            if (current.length !== 1 || current[0] !== pids[0]) throw new Error("FluidSynth changed. Try again.");
            this.terminate(pids[0]);
            for (let i = 0; i < 25 && (await this.processes()).length; i++) await this.wait(200);
            if ((await this.processes()).length) throw new Error("FluidSynth did not stop. No second instance started.");
        }
    }

    async startStandalone(binary, pids, font) {
        if (!binary) throw new Error("FluidSynth executable not found.");
        if (!await accessible(font, fs.constants.R_OK)) throw new Error("Cannot read the configured SoundFont.");
        const drivers = this.platform === "darwin"
            ? ["-a", "coreaudio", "-m", "coremidi"]
            : ["-a", "pulseaudio", "-m", "alsa_seq"];
        const args = [...(this.config.fluidArgs || drivers).map(String), font];
        if (this.platform !== "darwin") args.unshift("-i");

        await this.stopStandalone(pids);
        await this.launch(binary, args);
    }

    launch(binary, args) {
        return new Promise((resolve, reject) => {
            // FluidSynth 2.6.4 on macOS can exit immediately with -i. Keep its
            // console open on a private pipe while the conductor is running.
            const stdio = this.platform === "darwin" ? ["pipe", "ignore", "ignore"] : "ignore";
            const child = spawn(binary, args, { detached: true, stdio });
            child.stdin?.unref();
            child.once("error", () => reject(new Error("Unable to launch FluidSynth.")));
            child.once("spawn", () => { child.unref(); resolve(); });
        });
    }

    async useSoundfont(file, { deferStart = false } = {}) {
        const installation = await this.inspect();
        if (!installation.binary && !installation.service) return;
        if (deferStart && !installation.running) return;
        if (installation.service?.running) {
            await switchSoundfont(file, this.config.fluidShellPort);
            this.reconnect();
            return;
        }
        if (!await this.restart(file)) throw new Error(this.error || "FluidSynth is busy.");
    }

    async ensureStarted(font) {
        if (!this.config.startFluidSynth) return;
        return this.restart(font, { onlyIfStopped: true });
    }

    async restart(requestedFont, { onlyIfStopped = false } = {}) {
        if (this.busy) return;
        this.busy = true;
        this.checking = null;
        this.error = "";
        let verified;
        try {
            const installation = await this.inspect();
            const { binary, service, pids } = installation;
            if (onlyIfStopped && (installation.running || (!binary && !service))) {
                verified = installation;
                return;
            }
            this.publish({ installed: true, restarting: true });
            const configured = await this.resolveSoundfont({ binary, service });
            const font = requestedFont || configured;
            if (service && !pids?.length) {
                try {
                    await service.restart();
                } catch {
                    throw new Error("Could not restart the FluidSynth service. Check its configuration and permissions.");
                }
            } else {
                await this.startStandalone(binary, pids, font);
            }
            await this.wait(1000);
            verified = await this.inspect();
            if (!verified.running) throw new Error("FluidSynth did not stay running. Check audio and SoundFont settings.");
            if (verified.service?.running && font !== configured) {
                await switchSoundfont(font, this.config.fluidShellPort);
            }
            this.reconnect();
            this.onSoundfont?.(font);
            return font;
        } catch (error) {
            this.error = error.message;
        } finally {
            this.busy = false;
            if (verified) {
                this.publish({ installed: !!(verified.binary || verified.service), running: verified.running, error: this.error });
            } else {
                await this.refresh();
            }
        }
    }
}

module.exports = FluidSynth;

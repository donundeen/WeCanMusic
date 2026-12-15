const { fork } = require("node:child_process");

// The parent retains the original terminal or systemd service. A fresh worker
// loads all configuration after the old worker has released its ports.
function supervise(entry) {
    let child;
    let stopping = false;
    function start() {
        child = fork(entry, process.argv.slice(2), {
            env: { ...process.env, WCM_CONDUCTOR_CHILD: "1" }
        });
        child.once("exit", (code, signal) => {
            if (!stopping && code === 75) return start();
            process.exitCode = stopping ? 0 : (signal ? 1 : code);
        });
    }
    for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
        process.on(signal, () => {
            stopping = true;
            child.kill(signal);
        });
    }
    start();
}
module.exports = supervise;

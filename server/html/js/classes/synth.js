function connectSynth(message) {
    const panel = document.getElementById("synthPanel");
    const status = panel.querySelector(".synthStatus");
    const detail = panel.querySelector(".synthMessage");
    const button = panel.querySelector(".restartSynth");

    function render({ installed, running, restarting, error, disconnected }) {
        const state = disconnected ? "Offline" : restarting ? "Restarting" :
            running ? "Running" : running == null ? "Unknown" :
            installed ? "Stopped" : "Not installed";
        panel.dataset.state = state.toLowerCase();
        status.textContent = "FluidSynth · " + state;
        button.hidden = !installed;
        button.disabled = !installed || !!restarting;
        button.textContent = restarting ? "Restarting…" : "Restart FluidSynth";
        detail.textContent = error || (disconnected ? "Conductor disconnected." :
            restarting ? "Waiting for FluidSynth…" :
            !installed ? "FluidSynth was not found on the conductor." :
            running ? "Restarting briefly interrupts synth audio." : "FluidSynth is stopped. Use Restart to start it.");
    }

    button.onclick = () => {
        if (button.disabled) return;
        render({ installed: true, restarting: true });
        message("restartFluidSynth", 1);
    };
    return render;
}

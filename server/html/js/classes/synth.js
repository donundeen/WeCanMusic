function connectSynth(message, currentPerformance) {
    const panel = document.getElementById("synthPanel");
    const status = panel.querySelector(".synthStatus");
    const detail = panel.querySelector(".synthMessage");
    const button = panel.querySelector(".restartSynth");

    const select = panel.querySelector(".soundfontSelect");
    const note = panel.querySelector(".soundfontStatus");
    let busy = false;
    let changing = false;
    let available = false;

    panel.ontoggle = () => {
        if (panel.open && !changing) message("getSoundfonts", 1);
    };
    select.onchange = () => {
        if (!select.value || select.disabled) return;
        changing = true;
        select.disabled = true;
        button.disabled = true;
        note.textContent = "Loading SoundFont…";
        message("setSoundfont", { id: select.value, performanceName: currentPerformance() });
    };

    render.soundfonts = ({ files, selected, error }) => {
        changing = false;
        available = files.length > 0;
        select.replaceChildren();
        if (!selected || !files.includes(selected)) {
            select.add(new Option(available ? "Select SoundFont" : "No SoundFonts found", ""));
        }
        for (const file of files) select.add(new Option(file, file));
        select.value = files.includes(selected) ? selected : "";
        select.disabled = busy || !available;
        button.disabled = busy || button.hidden;
        note.textContent = error || (available ? "" : "Add .sf2 or .sf3 files to the soundfonts folder.");
    };

    function render({ installed, running, restarting, error, disconnected }) {
        const state = disconnected ? "Offline" : restarting ? "Restarting" :
            running ? "Running" : running == null ? "Unknown" :
            installed ? "Stopped" : "Not installed";
        panel.dataset.state = state.toLowerCase();
        status.textContent = "FluidSynth · " + state;
        button.hidden = !installed;
        busy = !!(restarting || disconnected);
        select.disabled = busy || changing || !available;
        button.disabled = !installed || busy || changing;
        button.textContent = restarting ? "Restarting…" : "Restart FluidSynth";
        detail.textContent = error || (disconnected ? "Conductor disconnected." :
            restarting ? "Waiting for FluidSynth…" :
            !installed ? "FluidSynth not installed. SoundFont changes update the preset list only." :
            running ? "Restarting briefly interrupts synth audio." : "FluidSynth is stopped. Use Restart to start it.");
    }

    button.onclick = () => {
        if (button.disabled) return;
        render({ installed: true, restarting: true });
        message("restartFluidSynth", 1);
    };
    return render;
}

function connectSynth(message, currentPerformance) {
    const panel = document.getElementById("synthPanel");
    const status = panel.querySelector(".synthStatus");
    const detail = panel.querySelector(".synthMessage");
    const install = panel.querySelector(".installSynth");
    const stop = panel.querySelector(".stopSynth");
    let running = false;
    const button = panel.querySelector(".restartSynth");

    const select = panel.querySelector(".soundfontSelect");
    const note = panel.querySelector(".soundfontStatus");
    const download = panel.querySelector(".downloadSoundfont");
    download.onclick = () => {
        const link = document.createElement("a");
        link.href = "/download/soundfont?name=" + encodeURIComponent(select.value);
        link.download = select.value.split("/").pop();
        link.click();
    };
    const upload = panel.querySelector(".uploadSoundfont");
    const picker = panel.querySelector(".soundfontFile");
    const uploadStatus = panel.querySelector(".uploadStatus");
    upload.onclick = () => picker.click();
    picker.onchange = async () => {
        const file = picker.files[0];
        if (!file) return;
        picker.value = "";
        upload.disabled = true;
        uploadStatus.textContent = "Uploading " + file.name + "…";
        try {
            const response = await fetch("/soundfonts?name=" + encodeURIComponent(file.name), {
                method: "PUT", body: file
            });
            const result = await response.json();
            uploadStatus.textContent = response.ok
                ? "Uploaded " + result.name + ". Select it to use it."
                : result.error;
        } catch {
            uploadStatus.textContent = "Upload failed. Check the connection and try again.";
        } finally {
            upload.disabled = false;
        }
    };

    let busy = false;
    let changing = false;
    let available = false;

    panel.ontoggle = () => {
        if (panel.open && !changing) message("getSoundfonts", 1);
    };
    select.onchange = () => {
        if (!select.value || select.disabled) return;
        changing = true;
        download.disabled = true;
        select.disabled = true;
        stop.disabled = button.disabled = true;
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
        download.disabled = busy || !select.value;
        select.disabled = busy || !available;
        button.disabled = busy || button.hidden;
        stop.disabled = button.disabled || !running;
        note.textContent = error || (available ? "" : "Add .sf2 or .sf3 files to the soundfonts folder.");
    };

    function render({ installed, running: active, restarting, stopping, error, disconnected }) {
        running = active;
        const state = disconnected ? "Offline" : stopping ? "Stopping" : restarting ? "Restarting" :
            running ? "Running" : running == null ? "Unknown" :
            installed ? "Stopped" : "Not installed";
        panel.dataset.state = state.toLowerCase();
        status.textContent = "FluidSynth · " + state;
        install.hidden = installed !== false || active !== false || !!disconnected;
        stop.hidden = button.hidden = !installed;
        busy = !!(restarting || stopping || disconnected);
        select.disabled = busy || changing || !available;
        download.disabled = busy || changing || !select.value;
        button.disabled = !installed || busy || changing;
        stop.disabled = button.disabled || !running;
        stop.textContent = stopping ? "Stopping…" : "Stop FluidSynth";
        button.textContent = restarting ? "Restarting…" : "Restart FluidSynth";
        detail.textContent = error || (disconnected ? "Conductor disconnected." :
            restarting || stopping ? "Waiting for FluidSynth…" :
            !installed ? "FluidSynth not installed. SoundFont changes update the preset list only." :
            running ? "Restarting briefly interrupts synth audio." : "FluidSynth is stopped. Use Restart to start it.");
    }

    stop.onclick = () => {
        if (stop.disabled) return;
        render({ installed: true, stopping: true });
        message("stopFluidSynth", 1);
    };
    button.onclick = () => {
        if (button.disabled) return;
        render({ installed: true, restarting: true });
        message("restartFluidSynth", 1);
    };
    return render;
}

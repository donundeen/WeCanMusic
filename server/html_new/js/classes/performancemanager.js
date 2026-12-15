class PerformanceManager {
    constructor(divID) {
        this.performanceContainer = document.getElementById(divID);
        this.scoreList = [];
        this.performanceList = [];
        this.currentScoreName = null;
        this.currentPerformanceName = null;
        this.scoreSelect = this.bindControls("Score");
        this.performanceSelect = this.bindControls("Performance");
    }

    bindControls(type) {
        const kind = type.toLowerCase();
        const controls = this.performanceContainer.querySelector("." + kind + "Controls");
        const select = controls.querySelector("." + kind + "Select");
        const name = () => this["current" + type + "Name"];
        const send = (action, data) => this[kind + "Action"](action + type, data);
        const current = () => ({ [kind + "Name"]: name() });
        const rename = newName => {
            if (newName && newName !== name()) send("rename", { ...current(), newName });
        };
        select.onchange = () => {
            if (select.value) send("load", select.value);
        };
        controls.querySelector(".duplicate" + type).onclick = () => send("duplicate", current());
        controls.querySelector(".rename" + type).onclick = () =>
            rename(window.prompt("Rename " + kind, name())?.trim());
        controls.querySelector(".delete" + type).onclick = () => {
            if (window.confirm('Delete "' + name() + '"? This cannot be undone.')) send("delete", current());
        };
        controls.querySelector(".timestamp" + type).onclick = () => {
            const now = new Date();
            const stamp = [now.getFullYear() % 100, now.getMonth() + 1, now.getDate(), now.getHours(), now.getMinutes()]
                .map(value => String(value).padStart(2, "0")).join("");
            const dot = name().lastIndexOf(".");
            const split = dot > 0 ? dot : name().length;
            const base = name().slice(0, split).replace(/(?:_\d{10})+$/, "");
            rename(base + "_" + stamp + name().slice(split));
        };
        controls.querySelector(".create" + type).onclick = () => {
            const suggestion = type === "Score" ? "score.txt" : "performance.json";
            const newName = window.prompt("New " + kind + " filename", suggestion)?.trim();
            if (newName) send("create", { newName });
        };
        const upload = controls.querySelector(".upload" + type);
        const picker = controls.querySelector("." + kind + "File");
        upload.onclick = () => picker.click();
        picker.onchange = async () => {
            const file = picker.files[0];
            if (!file) return;
            picker.value = "";
            this[kind + "Uploading"] = true;
            this.refresh(type);
            this.setStatus(kind, "Uploading " + file.name + "…");
            try {
                const response = await fetch("/upload/" + kind + "?name=" + encodeURIComponent(file.name), {
                    method: "PUT", body: file
                });
                const data = await response.json();
                this.setStatus(kind, response.ok ? "Uploaded " + data.name + ". Select it to load it." : data.error, !response.ok);
            } catch {
                this.setStatus(kind, "Upload failed. Check the connection and try again.", true);
            } finally {
                this[kind + "Uploading"] = false;
                this.refresh(type);
            }
        };
        controls.querySelector(".download" + type).onclick = () => {
            const filename = name();
            if (!filename) return;
            const download = () => {
                const link = document.createElement("a");
                link.href = "/download/" + kind + "?name=" + encodeURIComponent(filename);
                link.download = filename;
                link.click();
            };
            if (type === "Score") this.afterScoreSave(download);
            else download();
        };
        return select;
    }

    setStatus(kind, text, error) {
        const status = this.performanceContainer.querySelector("." + kind + "Status");
        status.textContent = text;
        status.classList.toggle("error", Boolean(error));
    }

    setScoreStatus(text, error) {
        this.setStatus("score", text, error);
    }

    setPerformanceStatus(text, error) {
        this.setStatus("performance", text, error);
    }

    refresh(type) {
        const kind = type.toLowerCase();
        const select = this[kind + "Select"];
        const current = this["current" + type + "Name"];
        const names = new Set(this[kind + "List"]);
        if (current) names.add(current);
        select.replaceChildren();
        if (!current) select.add(new Option(kind + ": Select…", ""));
        for (const name of names) select.add(new Option(kind + ": " + name, name));
        select.value = current || "";
        select.disabled = this.busy || this.performanceBusy || !names.size;
        const controls = this.performanceContainer.querySelector("." + kind + "Controls");
        for (const button of controls.querySelectorAll("button")) {
            if (button.classList.contains("upload" + type)) {
                button.disabled = this.busy || this.performanceBusy || !!this[kind + "Uploading"];
                continue;
            }
            if (button.classList.contains("download" + type)) {
                button.disabled = this.busy || this.performanceBusy || !current;
                continue;
            }
            const create = button.classList.contains("create" + type);
            button.hidden = create === Boolean(current);
            button.disabled = this.busy || this.performanceBusy || button.hidden;
        }
    }

    setScoreBusy(busy) {
        this.busy = busy;
        this.refresh("Score");
        this.refresh("Performance");
    }

    setPerformanceBusy(busy) {
        this.performanceBusy = busy;
        this.setScoreBusy(this.busy);
    }

    updateCurrentScoreName(name) {
        this.currentScoreName = name;
        this.setScoreBusy(false);
    }

    updateCurrentPerformanceName(name) {
        this.currentPerformanceName = name;
        this.setPerformanceBusy(false);
    }
}

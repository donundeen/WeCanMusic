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

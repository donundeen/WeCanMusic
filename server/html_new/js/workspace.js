(() => {
    const workspace = document.querySelector(".workspace");
    const divider = document.getElementById("paneDivider");
    const stacked = matchMedia("(max-width: 680px)");
    const storageKey = () => "wecanmusic.scoreShare." + (stacked.matches ? "height" : "width");
    let share;
    function restore() {
        share = 0.55;
        try {
            const saved = Number(localStorage.getItem(storageKey()));
            if (saved > 0 && saved < 1) share = saved;
        } catch { /* Storage is optional. */ }
        render();
    }
    function dimensions() {
        const vertical = stacked.matches;
        const size = vertical ? "clientHeight" : "clientWidth";
        const total = workspace[size] - divider[size];
        const minimum = Math.min(total * 0.47, vertical ? 110 : 310);
        return { total, minimum };
    }
    function render() {
        const { total, minimum } = dimensions();
        if (total <= 0) return;
        const width = Math.round(Math.max(minimum, Math.min(total - minimum, total * share)));
        workspace.style.setProperty("--score-size", width + "px");
        divider.setAttribute("aria-orientation", stacked.matches ? "horizontal" : "vertical");
        divider.setAttribute("aria-valuemin", Math.round(100 * minimum / total));
        divider.setAttribute("aria-valuemax", Math.round(100 * (total - minimum) / total));
        divider.setAttribute("aria-valuenow", Math.round(100 * width / total));
    }
    function save() {
        try { localStorage.setItem(storageKey(), String(share)); } catch { /* Storage is optional. */ }
    }
    function resize(pixels) {
        const { total, minimum } = dimensions();
        if (total <= 0) return;
        share = Math.max(minimum, Math.min(total - minimum, pixels)) / total;
        render();
    }
    let offset;
    divider.onpointerdown = event => {
        if (event.button !== 0 || !event.isPrimary) return;
        divider.setPointerCapture(event.pointerId);
        const rect = divider.getBoundingClientRect();
        offset = stacked.matches ? event.clientY - rect.top : event.clientX - rect.left;
    };
    divider.onpointermove = event => {
        if (!divider.hasPointerCapture(event.pointerId)) return;
        const rect = workspace.getBoundingClientRect();
        resize((stacked.matches ? event.clientY - rect.top : event.clientX - rect.left) - offset);
    };
    divider.onlostpointercapture = save;
    divider.ondblclick = () => { share = 0.55; render(); save(); };
    divider.onkeydown = event => {
        const keys = stacked.matches ? ["ArrowUp", "ArrowDown"] : ["ArrowLeft", "ArrowRight"];
        const index = keys.indexOf(event.key);
        if (index < 0) return;
        event.preventDefault();
        const current = workspace.firstElementChild;
        resize((stacked.matches ? current.offsetHeight : current.offsetWidth) + (index ? 24 : -24));
        save();
    };
    stacked.addEventListener("change", restore);
    restore();
    new ResizeObserver(render).observe(workspace);
})();

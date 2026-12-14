// Keep DOM elements local to the selector. Only chord data crosses pages.
function bindChordSlot(index, render) {
    const key = "wecanmusic.chord." + index;
    function refresh() {
        let chord;
        try {
            chord = JSON.parse(window.localStorage.getItem(key));
        } catch {
            return; // In private browsing the in-memory slot still works.
        }
        render(typeof chord?.label === "string" ? chord : null);
    }
    render(null);
    refresh();
    window.addEventListener("storage", event => {
        if (event.key === key || event.key === null) refresh();
    });
    window.addEventListener("pageshow", event => {
        if (event.persisted) refresh();
    });
    return chord => {
        render(chord);
        const { label, root, value, tonic } = chord;
        try {
            window.localStorage.setItem(key, JSON.stringify({ label, root, value, tonic }));
        } catch {
            // Keep the local copy if storage is unavailable.
        }
    };
}

// Touch targets stay fixed for each finger, regardless of which lands first.
function bindChordTouches(saves, sourceSelector) {
    const consumed = new Set();
    const options = { passive: false, capture: true };
    document.addEventListener("touchstart", event => {
        if (event.touches.length !== 2) return;
        const [a, b] = event.touches;
        const [box, source] = saves.has(a.target) ? [a, b] : [b, a];
        const save = saves.get(box.target);
        const element = source.target.closest(sourceSelector);
        if (!save || !element) return;
        event.preventDefault();
        consumed.add(box.identifier);
        consumed.add(source.identifier);
        save(element);
    }, options);

    function release(event) {
        // Suppress the synthetic click for both fingers, including the first one.
        for (const touch of event.changedTouches) {
            if (consumed.delete(touch.identifier) && event.cancelable) event.preventDefault();
        }
    }
    document.addEventListener("touchend", release, options);
    document.addEventListener("touchcancel", release, options);
}

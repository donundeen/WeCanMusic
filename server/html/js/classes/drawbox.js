// Keep a single sample at each integer X, including both endpoints.
function drawStroke(points, from, to) {
    const dx = to.x - from.x;
    const count = Math.abs(dx);
    if (!count) {
        points[to.x] = to.y;
        return;
    }
    for (let i = 0; i <= count; i++) {
        points[from.x + Math.sign(dx) * i] = Math.round(from.y + (to.y - from.y) * i / count);
    }
}

class DrawboxView {
    constructor(card, send) {
        this.card = card;
        this.send = send;
        card.classList.add("drawbox");
        card.classList.remove("collapsed");
        const body = card.querySelector(".instrument-body");
        body.querySelector(".instrIp").remove();
        body.querySelector(".sensorVal").remove();
        const panel = document.createElement("div");
        panel.className = "drawPanel";
        panel.innerHTML = `
            <div class="drawTime">
                <label>Measures <input type="number" min="0" max="1024" value="1"></label>
                <label>Beats <input type="number" min="0" max="3" value="0"></label>
            </div>
            <div class="drawPlot">
                <canvas width="1025" height="1025" aria-label="Draw sensor values from 0 to 1024"></canvas>
                <div class="drawCursor"></div>
                <output aria-live="off"></output>
            </div>
            <div class="drawActions">
                <button type="button">Start</button>
                <button type="button">Stop</button>
                <button type="button">Clear</button>
                <button type="button">Delete Instrument</button>
            </div>`;
        body.prepend(panel);
        const [measures, beats] = panel.querySelectorAll("input");
        this.measures = measures;
        this.beats = beats;
        measures.onchange = beats.onchange = () => {
            if (measures.valueAsNumber === 0 && beats.valueAsNumber === 0) beats.value = 1;
            const length = measures.valueAsNumber * 4 + beats.valueAsNumber;
            if (measures.validity.valid && beats.validity.valid && Number.isInteger(length)
                && length >= 1 && length <= 4096) send("beats", length);
            else this.setTime(this.length);
        };
        const [start, stop, clear, remove] = panel.querySelectorAll("button");
        this.start = start;
        this.stop = stop;
        start.onclick = () => send("running", true);
        stop.onclick = () => send("running", false);
        clear.onclick = () => {
            this.points.fill(null);
            this.paint();
            send("points", this.points);
        };
        remove.onclick = () => send("remove", true);
        this.cursor = panel.querySelector(".drawCursor");
        this.output = panel.querySelector("output");
        const canvas = panel.querySelector("canvas");
        this.canvas = canvas;
        const point = event => {
            const rect = canvas.getBoundingClientRect();
            const scale = fraction => Math.max(0, Math.min(1024, Math.round(fraction * 1024)));
            return { x: scale((event.clientX - rect.left) / rect.width),
                y: scale(1 - (event.clientY - rect.top) / rect.height) };
        };
        const move = event => {
            if (event.pointerId !== this.pointer) return;
            const next = point(event);
            drawStroke(this.points, this.previous || next, next);
            this.previous = next;
            this.output.textContent = "X " + next.x + " · Y " + next.y;
            this.paint();
        };
        canvas.onpointerdown = event => {
            if (event.button !== 0 || this.pointer != null) return;
            canvas.setPointerCapture(event.pointerId);
            this.pointer = event.pointerId;
            move(event);
        };
        canvas.onpointermove = move;
        canvas.onpointerup = event => {
            move(event);
            if (this.pointer === event.pointerId) canvas.releasePointerCapture(event.pointerId);
        };
        canvas.onlostpointercapture = event => {
            if (this.pointer !== event.pointerId) return;
            this.pointer = this.previous = null;
            send("points", this.points);
        };
    }

    setTime(length) {
        this.length = length;
        this.measures.value = Math.floor(length / 4);
        this.beats.value = length % 4;
        this.canvas.style.backgroundSize = (100 / Math.min(length, 64)) + "% 25%";
    }

    update(data) {
        this.start.disabled = data.running !== false;
        this.stop.disabled = !this.start.disabled;
        if (this.pointer != null) return;
        this.points = data.points;
        this.setTime(data.beats);
        this.paint();
    }

    paint() {
        const ctx = this.canvas.getContext("2d");
        ctx.clearRect(0, 0, 1025, 1025);
        ctx.fillStyle = "#087d89";
        for (let x = 0; x < this.points.length; x++) {
            const y = this.points[x];
            if (y !== null) ctx.fillRect(x, 1024 - y - 5, 1, 11);
        }
    }

    seek(x) {
        this.cursor.style.left = (100 * x / 1024) + "%";
        if (this.pointer == null) this.output.textContent = "X " + x + " · Y " + (this.points[x] ?? "–");
    }
}

function connectDrawboxes(orchestra) {
    const views = new Map();
    const startAll = document.getElementById("startAllDrawboxes");
    const stopAll = document.getElementById("stopAllDrawboxes");
    startAll.onclick = () => orchestra.message("setAllDrawboxesRunning", true);
    stopAll.onclick = () => orchestra.message("setAllDrawboxesRunning", false);
    document.getElementById("addDrawbox").onclick = () => orchestra.message("addDrawbox", 1);
    return (address, data) => {
        if (address === "drawboxCursors") {
            for (const [id, x] of Object.entries(data)) views.get(id)?.seek(x);
        }
        if (address !== "drawboxes") return;
        startAll.disabled = !data.length;
        stopAll.disabled = !data.some(box => box.running !== false);
        for (const [id, view] of views) {
            if (data.some(box => box.deviceName === id)) continue;
            $(view.card).remove();
            views.delete(id);
        }
        for (const box of data) {
            const id = box.deviceName;
            const { points, ...settings } = box;
            const props = Object.entries({ ...settings, instrType: "drawbox" })
                .map(([name, value]) => ({ name, value }));
            orchestra.instrumentAnnounced({ data: props });
            const card = document.getElementById(id);
            if (!views.has(id)) {
                const send = (key, value) => orchestra.message("instrVal", {
                    id, instrType: "drawbox", var: key, val: value
                });
                views.set(id, new DrawboxView(card, send));
            }
            $(card).data("midiVoice", box.midiVoice);
            $(".midiChannel", card).slider("value", box.midiChannel);
            $(".channelDisplay", card).val(box.midiChannel);
            views.get(id).update(box);
        }
    };
}

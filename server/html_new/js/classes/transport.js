class Transport {
    constructor(divID) {
        this.transportContainer = document.getElementById(divID);
        this.measureValue = this.transportContainer.querySelector(".measureValue");
        this.beatValue = this.transportContainer.querySelector(".beatValue");
        this.init();
        this.playClicked = null;
        this.stopClicked = null;
        this.pauseClicked = null;
        this.allNotesOff = null;
    }

    init() {
        let self = this;
        $(".play", this.transportContainer).click(function(){
            if(self.playClicked){
                self.playClicked();
            }
        });

        $(".stop", this.transportContainer).click(function(){
            if(self.stopClicked){
                self.stopClicked();
            }
        });

        $(".pause", this.transportContainer).click(function(){
            if(self.pauseClicked){
                self.pauseClicked();
            }
        });

        $(".mno", this.transportContainer).on("dblclick", function(){
            if(self.allNotesOff){
                self.allNotesOff();
            }
        });

    }

    updateBeat(bar, beat){
        this.measureValue.textContent = String(bar).padStart(3, "0");
        this.beatValue.textContent = String(beat).padStart(2, "0");
    }

}

function connectTransport(message) {
    let transport = new Transport("transportDiv");
    /****** PLAYER CONTROLS */
    const tempo = document.querySelector("#transportDiv .bpm");
    const tapButton = document.querySelector("#transportDiv .tapTempo");
    let lastTap;
    let flashTimer;
    function tapTempo(){
        const now = performance.now();
        const previousTap = lastTap;
        lastTap = now;

        tapButton.classList.add("tapped");
        clearTimeout(flashTimer);
        flashTimer = setTimeout(() => tapButton.classList.remove("tapped"), 100);

        if (previousTap === undefined || now - previousTap > 3000) return;
        const bpm = Math.round(60000 / (now - previousTap));
        if (bpm >= 1 && bpm <= 999) {
            tempo.value = bpm;
            message("setBpm", { bpm });
        }
    }
    tapButton.onclick = tapTempo;

    let currentBpm;
    tempo.onchange = function(){
        if (!tempo.validity.valid) {
            tempo.value = currentBpm;
            return;
        }
        lastTap = undefined;
        message("setBpm", { bpm: tempo.valueAsNumber });
    };
    tempo.onkeydown = function(event){
        if (event.key === " ") {
            event.preventDefault();
            event.stopPropagation();
            if (!event.repeat) tapTempo();
        }
        if (event.key === "Enter") tempo.blur();
    };

    transport.playClicked = function(){
        message("play", 1);
    }

    transport.stopClicked = function(){
        message("stop", 1);
    }

    transport.pauseClicked = function(){
        message("pause", 1);
    }

    transport.allNotesOff = function(){
        message("allNotesOff", 1);
    }
    const chord = transport.transportContainer.querySelector(".chordValue");
    return function updateTransport(msg) {
        if (msg.address === "bpm") {
            currentBpm = msg.data;
            tempo.value = currentBpm;
            tempo.disabled = false;
            tapButton.disabled = false;
        }

        if (msg.address === "curBeat") transport.updateBeat(msg.data[1], msg.data[2]);
        if (msg.address === "currentChord") chord.textContent = msg.data || "—";
    };
}

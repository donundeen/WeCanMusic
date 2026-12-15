class Transport {
    constructor(divID) {
        this.transportContainer = document.getElementById(divID);
        this.measureValue = this.transportContainer.querySelector(".measureValue");
        this.beatValue = this.transportContainer.querySelector(".beatValue");
        this.init();
        this.playClicked = null;
        this.stopClicked = null;
        this.pauseClicked = null;
        this.resetClicked = null;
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

        $(".reset", this.transportContainer).click(function(){
            if(self.resetClicked){
                self.resetClicked();
            }
        });

    }

    updateBeat(bar, beat){
        this.measureValue.textContent = String(bar).padStart(3, "0");
        this.beatValue.textContent = String(beat).padStart(2, "0");
    }

}
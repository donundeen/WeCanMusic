class NewScore {
    constructor(divID) {
        this.barsMap = {};
        this.copiedBars = [];
        this.highlightedBar = null;
        this.highlightedBeat = null;
        this.scoreDivID = divID;
        this.barsContainer = document.getElementById(divID);
        this.lastSelectedIndex = -1; // Track the last selected index
        this.selectedBarNumbers = []; // Track selected bar numbers
        this.changeCallback = null;
        this.focusInScore = false;
        this.editingBeat = null;
        this.init();
    }

    init() {
        this.barsContainer.innerHTML = ''; // Clear existing content
        this.resetHistory();
        this.setupEventListeners();
    }

    snapshot() {
        // The score format omits trailing empty measures.
        return { text: this.scoreToText(), bars: this.barsContainer.querySelectorAll(".bar").length };
    }

    resetHistory() {
        this.history = [this.snapshot()];
        this.historyIndex = 0;
    }

    recordEdit() {
        const next = this.snapshot();
        const current = this.history[this.historyIndex];
        if (current.text === next.text && current.bars === next.bars) return false;
        this.history.length = this.historyIndex + 1;
        this.history.push(next);
        if (this.history.length > 101) this.history.shift();
        this.historyIndex = this.history.length - 1;
        return true;
    }

    scoreChanged() {
        if (this.restoring || (this.history && !this.recordEdit())) return;
        this.changeCallback?.();
    }

    moveHistory(direction) {
        // Include typing in a beat that hasn't blurred yet.
        const pending = this.recordEdit();
        const target = this.history[this.historyIndex + direction];
        if (!target) {
            if (pending) this.changeCallback?.();
            return;
        }
        this.historyIndex += direction;
        this.textToScore(target.text, target.bars);
        this.changeCallback?.();
    }

    setupEventListeners() {
        let self = this;

        this.barsContainer.addEventListener('click', (e) => {
            this.focusInScore = true;
        });       
            
        this.barsContainer.addEventListener('focusout', (e) => {
            this.focusInScore = false;

        });
        this.barsContainer.addEventListener('focusin', (e) => {
            this.focusInScore = true;
        });

        this.barsContainer.addEventListener('keydown', e => {
            if (e.isComposing || e.altKey || !(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== 'z') return;
            e.preventDefault();
            e.stopPropagation();
            this.moveHistory(e.shiftKey ? 1 : -1);
        });

        document.addEventListener('keydown', (e) => {
            if(!this.focusInScore){
                console.log("not in score");
                return;
            }
            if (e.key === 'c' && e.ctrlKey) { // Ctrl + C to copy
                self.copySelectedBars();
            } else if (e.key === 'v' && e.ctrlKey) { // Ctrl + V to paste
                self.pasteCopiedBars();
                self.scoreChanged();

            } else if (e.key === 'Delete' || e.key === 'Backspace') {
                const selectedBars = this.barsContainer.querySelectorAll('.bar.selected');
                selectedBars.forEach(selectedBar => {
                    selectedBar.remove();
                });
                this.updateNumbers(); // Update numbering after deletion
                this.scoreChanged();

            } else if (e.key === '+') {
                const selectedBars = this.barsContainer.querySelectorAll('.bar.selected');
                const newBar = this.createBar();

                if (selectedBars.length > 0) {
                    const lastSelectedBar = selectedBars[selectedBars.length - 1];
                    lastSelectedBar.parentNode.insertBefore(newBar, lastSelectedBar.nextSibling);
                } else {
                    this.barsContainer.insertBefore(newBar, this.barsContainer.firstChild); // Add before all other bars
                }
                this.updateNumbers(); // Update numbering after addition
                this.scoreChanged();
            } else if (e.key === 'ArrowRight') { // Add this block for moving selected bars forward
                let selectedBars = this.barsContainer.querySelectorAll('.bar.selected');
                selectedBars = Array.from(selectedBars).reverse();
                selectedBars.forEach(selectedBar => {
                    if(!selectedBar.previousElementSibling ||!selectedBar.previousElementSibling.classList.contains('selected')){    
                        let nextBar = selectedBar.nextElementSibling;
                        while(nextBar && nextBar.classList.contains('selected')){
                            nextBar = nextBar.nextElementSibling;
                        }
                        if (nextBar && nextBar.classList.contains('bar')) {
                            selectedBar.parentNode.insertBefore(nextBar, selectedBar); // Move next bar before the selected bar
                        }
                    }
                });
                this.updateNumbers(); // Update numbering after moving
                this.scoreChanged();

            } else if (e.key === 'ArrowLeft') { // Move selected bars backward
                const selectedBars = Array.from(this.barsContainer.querySelectorAll('.bar.selected'));
                if (selectedBars.length > 0) {
                    let firstSelectedBar = selectedBars[0];
                    let previousBar = firstSelectedBar.previousElementSibling;

                    if (previousBar && previousBar.classList.contains('bar')) {
                        selectedBars.forEach(selectedBar => {
                            previousBar = selectedBar.previousElementSibling;
                            const parent = selectedBar.parentNode;
                            parent.insertBefore(selectedBar, previousBar); // Move each selected bar before the previous bar
                        });
                        this.updateNumbers(); // Update numbering after moving
                        this.scoreChanged();

                    }
                }
            } else if (e.key === 'Enter') { // Open the first selected element for editing
            } 
                
            // Add other keydown logic as needed
        });
    }

    createBar() {
        let bar = document.createElement('div');
        bar.className = 'bar';
        bar.innerHTML = `<div class="number"></div>
                         <div class="beat" contenteditable="false"></div>
                         <div class="beat" contenteditable="false"></div>
                         <div class="beat" contenteditable="false"></div>
                         <div class="beat" contenteditable="false"></div>`;
        bar.setAttribute('draggable', true);
        this.attachBarEvents(bar);
        return bar;
    }

    attachBarEvents(bar){
        bar.addEventListener('dragstart', (e) => {
            const selectedBars = this.barsContainer.querySelectorAll('.bar.selected');
            const selectedTexts = Array.from(selectedBars).map(selectedBar => {
                return Array.from(selectedBar.querySelectorAll('.beat')).map(beat => beat.innerText).join(', ');
            });
            e.dataTransfer.setData('text/plain', JSON.stringify(selectedTexts));
            e.dataTransfer.effectAllowed = 'move';
        });

        bar.addEventListener('dragover', (e) => {
            e.preventDefault(); // Allow drop
        });

        bar.addEventListener('drop', (e) => {
            e.preventDefault();
            const draggedTexts = JSON.parse(e.dataTransfer.getData('text/plain'));
            let target = e.target;
            if(!target.classList.contains('bar')){
                target = target.parentNode;
            }
            console.log(target);
            if (target.classList.contains('bar')) {
                const parent = target.parentNode;
                const targetIndex = Array.from(parent.children).indexOf(target);
                const selectedBars = Array.from(parent.querySelectorAll('.bar.selected'));

                // Insert dragged elements in the order they were selected
                /*DO NOT CHANGE THIS CODE*/
                selectedBars.forEach(draggedElement => {
                    console.log(draggedElement);
                    parent.insertBefore(draggedElement, target);
                });
                /* END DO NOT CHANGE THIS CODE*/

                this.barsContainer.focus();
                this.updateNumbers(); // Update numbering after drop
                this.scoreChanged();
            }
        });

        bar.addEventListener('click', (e) => {
            const bars = this.barsContainer.querySelectorAll('.bar');

            if (e.shiftKey && this.lastSelectedIndex !== -1) {
                // Select range of bars
                const currentIndex = Array.from(bars).indexOf(bar);
                const start = Math.min(this.lastSelectedIndex, currentIndex);
                const end = Math.max(this.lastSelectedIndex, currentIndex);
                for (let i = start; i <= end; i++) {
                    bars[i].classList.add('selected');
                }
            } else {
                // Unselect all other bars
                bars.forEach(b => b.classList.remove('selected'));
                // Select the clicked bar
                bar.classList.add('selected');
            }

            // Update last selected index
            this.lastSelectedIndex = Array.from(bars).indexOf(bar); // Update last selected index
        });


        // Add event listener for the beat divs
        const beats = bar.querySelectorAll('.beat');
        let self = this;
        beats.forEach(beat => {
            let originalText;
            beat.addEventListener('focus', () => {
                originalText = beat.innerText;
            });

            beat.addEventListener('click', (e) => {
                if(self.editingBeat){   
                    self.editingBeat.classList.remove('editing');
                    self.editingBeat.contentEditable = false;
                }
                beat.contentEditable = true;
                beat.classList.add('editing');
                beat.focus();
                self.editingBeat = beat;
            });


            beat.addEventListener('blur', (e) => {
                if (beat.innerText !== originalText) {
                    // Trigger an event or perform an action if the text has changed
                    console.log(`Text changed in beat: ${beat.innerText}`);
                    self.scoreChanged();
                    // You can also dispatch a custom event here if needed
                }
                beat.classList.remove('active'); // Remove active class on blur

            });

            beat.addEventListener('keydown', (e) => {

                if (e.key === 'Delete' || e.key === 'Backspace' || e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
                    e.stopPropagation(); // Prevent the event from bubbling up
                }
                if(e.key === 'Enter'){
                    self.editingBeat.classList.remove('editing');
                    self.editingBeat.contentEditable = false;
                    self.editingBeat.blur();
                    self.editingBeat = null;
                    self.barsContainer.click();
                    self.barsContainer.focus();
                }
            });
        });
        return bar;
    }

    copySelectedBars() {
        const selectedBars = this.barsContainer.querySelectorAll('.bar.selected');
        this.copiedBars = Array.from(selectedBars).map(bar => {
            return bar.cloneNode(true); // Clone the selected bar
        });
    }

    pasteCopiedBars() {
        const selectedBars = this.barsContainer.querySelectorAll('.bar.selected');
        console.log(this.copiedBars);
        let lastSelectedBar = null;
        if (selectedBars.length > 0) {
            lastSelectedBar = selectedBars[selectedBars.length - 1];
        }
        // Sort copiedBars by bar number in descending order
        const sortedCopiedBars = Array.from(this.copiedBars).sort((a, b) => {
            const aBarNumber = parseInt(a.querySelector('.number').innerText, 10);
            const bBarNumber = parseInt(b.querySelector('.number').innerText, 10);
            return bBarNumber - aBarNumber; // Sort in descending order
        });        

        // Insert sorted copied bars after the last selected bar
        sortedCopiedBars.forEach(copiedBar => {
            const newBar = copiedBar.cloneNode(true); // Clone the copied bar
            this.attachBarEvents(newBar);
            if(lastSelectedBar){
                this.barsContainer.insertBefore(newBar, lastSelectedBar.nextSibling); // Insert after the last selected bar
            } else {
                this.barsContainer.prepend(newBar); // Append the new bar to the container
            }
        });
        this.updateNumbers(); // Update numbering after pasting
    }

    loadScore(name, text) {
        if (typeof text !== "string") return;
        if (this.loadedName === name && this.history[this.historyIndex].text === text.trim()) return;
        this.loadedName = name;
        this.textToScore(text);
    }

    textToScore(text, restoredBarCount) {
        this.restoring = true;
        this.editingBeat = null;
        // Populate selectedBarNumbers with the numbers of all selected bars
        this.selectedBarNumbers = Array.from(this.barsContainer.querySelectorAll('.bar.selected')).map(bar => {
            return Array.from(this.barsContainer.children).indexOf(bar) + 1; // Store bar numbers (1-based)
        });

        this.barsContainer.innerHTML = ''; // Clear existing content in the score div
        const lines = text.trim().split('\n').filter(line => line.trim()); // Split the input text into lines

        let lastBarNumber = 0; // Track the last processed bar number
        this.barsMap = {};

        lines.forEach(line => {
            const [barBeat, ...contentParts] = line.split(' ');
            const [barNumber, beatNumber] = barBeat.split(':').map(Number); // Parse bar and beat numbers
            const textContent = contentParts.join(' '); // Join the remaining parts as text content

            // Create empty bars for any gaps between lastBarNumber and barNumber
            for (let i = lastBarNumber + 1; i < barNumber; i++) {
                const blankBar = this.createBar(); // Create a blank bar
                this.barsContainer.appendChild(blankBar); // Append the blank bar to the container
                this.barsMap[i] = blankBar; // Store the blank bar in the map
            }

            // Create the bar if it doesn't exist
            if (!this.barsMap[barNumber]) {
                this.barsMap[barNumber] = this.createBar(); // Create a new bar
                this.barsContainer.appendChild(this.barsMap[barNumber]); // Append the new bar to the container
            }

            // Get the corresponding bar
            const bar = this.barsMap[barNumber];
            const beats = bar.querySelectorAll('.beat');
            const beatIndex = beatNumber - 1; // Convert to zero-based index

            if (beats[beatIndex]) {
                beats[beatIndex].innerText = textContent; // Set the text content
            } else {
                const beatDiv = document.createElement('div');
                beatDiv.className = 'beat';
                beatDiv.contentEditable = true; // Make the beat editable
                beatDiv.innerText = textContent; // Set the text content
                bar.appendChild(beatDiv); // Append the new beat to the bar
            }

            // Update the last processed bar number
            lastBarNumber = barNumber;
        });

        while (this.barsContainer.children.length < (restoredBarCount ?? (this.loadedName ? 1 : 0))) {
            const bar = this.createBar();
            this.barsContainer.appendChild(bar);
            this.barsMap[this.barsContainer.children.length] = bar;
        }
        this.updateNumbers(); // Update numbering after creating bars and beats

        // Select bars that were previously selected
        this.selectedBarNumbers.forEach(barNumber => {
            const bar = this.barsMap[barNumber];
            if (bar) {
                bar.classList.add('selected'); // Add selected class to the bar
            }
        });
        this.barsContainer.focus();
        this.restoring = false;
        if (restoredBarCount === undefined) this.resetHistory();
    }

    scoreToText(includeTrailingBars = false) {
        const lines = []; // Array to hold the formatted lines
        const bars = this.barsContainer.querySelectorAll('.bar');

        bars.forEach((bar, barIndex) => {
            const beats = bar.querySelectorAll('.beat');
            beats.forEach((beat, beatIndex) => {
                const textContent = beat.innerText.trim(); // Get the text content of the beat
                if (textContent) { // Check if the beat has text content
                    const line = `${barIndex + 1}:${beatIndex + 1} ${textContent}`; // Format the line
                    lines.push(line); // Add the line to the array
                }
            });
        });

        // A bare position preserves trailing empty measures without playing a command.
        if (includeTrailingBars && bars.length && !lines.at(-1)?.startsWith(bars.length + ":")) {
            lines.push(bars.length + ":1");
        }
        return lines.join('\n');
    }

    highlightBeat(barNumber, beatNumber) {
        // Unhighlight previously highlighted elements
        if (this.highlightedBar) {
            this.highlightedBar.classList.remove('highlighted-bar'); // Remove highlight class from the previously highlighted bar
        }
        if (this.highlightedBeat) {
            this.highlightedBeat.classList.remove('highlighted-beat'); // Remove highlight class from the previously highlighted beat
        }

        // Find the bar element based on barNumber
        const bars = this.barsContainer.querySelectorAll('.bar');
        const bar = bars[barNumber - 1]; // Convert to zero-based index

        if (bar) {
            // Highlight the specified bar
            bar.classList.add('highlighted-bar'); // Add highlight class to the bar

            // Find the beat element based on beatNumber
            const beats = bar.querySelectorAll('.beat');
            const beat = beats[beatNumber - 1]; // Convert to zero-based index

            if (beat) {
                // Highlight the specified beat
                beat.classList.add('highlighted-beat'); // Add highlight class to the beat
                this.highlightedBeat = beat; // Update the highlighted beat variable
            }
        }

        // Update the highlighted bar variable
        this.highlightedBar = bar; // Update the highlighted bar variable
    }

    updateNumbers() {
        if (this.loadedName && !this.barsContainer.querySelectorAll(".bar").length) {
            this.barsContainer.insertBefore(this.createBar(), this.loopBar?.parentNode ? this.loopBar : null);
        }
        const bars = this.barsContainer.querySelectorAll('.bar');
        if (this.loadedName) {
            // Separate from editable bars so moves, drag/drop and paste cannot displace it.
            if (!this.loopBar) {
                this.loopBar = document.createElement("div");
                this.loopBar.className = "loopBar";
                this.loopBar.textContent = "tostart";
                this.loopBar.title = "Return to the first measure";
            }
            this.loopBar.dataset.measure = bars.length + 1;
            if (this.barsContainer.lastElementChild !== this.loopBar) this.barsContainer.appendChild(this.loopBar);
        }
        bars.forEach((bar, index) => {
            const numberElement = bar.querySelector('.number');
            if (numberElement) {
                numberElement.innerText = index + 1; // Update the number
            }
        });
    }
}

// Example usage in your HTML file:
// <script src="newScore.js"></script>
// <script>
//     let score = new NewScore('scoreDivID'); // Initialize with the ID of the score div
// </script>

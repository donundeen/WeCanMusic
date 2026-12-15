class NewScore {
    constructor(divID) {
        this.barsMap = {};
        this.highlightedBar = null;
        this.highlightedBeat = null;
        this.scoreDivID = divID;
        this.barsContainer = document.getElementById(divID);
        this.lastSelectedIndex = -1; // Track the last selected index
        this.beatAnchor = null;
        this.beatEnd = null;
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

    chordAtBeat(selected) {
        const beats = Array.from(this.barsContainer.querySelectorAll('.beat'));
        for (let i = beats.indexOf(selected); i >= 0; i--) {
            const text = beats[i].innerText.trim();
            if (/^[A-G][#b♭]?/i.test(text)) return text;
        }
    }

    bindChordButtons(buttons) {
        const touchSaves = new Map();
        buttons.forEach((button, index) => {
            let saved;
            const save = bindChordSlot(index, chord => {
                saved = chord;
                button.textContent = chord?.label || "";
                button.title = (chord ? "Click to insert " + chord.label + ". " : "") +
                    "Shift-click to save the selected beat’s chord, or touch a beat and this box together";
                button.setAttribute("aria-label", "Slot " + (index + 1) + ". " + button.title);
            });

            const saveBeat = beat => {
                if (!this.barsContainer.contains(beat)) return;
                const label = this.chordAtBeat(beat);
                if (label) save({ label });
            };
            touchSaves.set(button, saveBeat);
            button.addEventListener("click", event => {
                const beat = this.barsContainer.querySelector('.bar.selected .beat.selected-beat');
                if (!beat) return;
                if (event.shiftKey) return saveBeat(beat);
                if (!saved) return;
                const text = saved.label.replace("♭", "b");
                if (beat.innerText === text) return;
                beat.innerText = text;
                this.barsContainer.focus?.();
                this.scoreChanged();
            });
        });
        bindChordTouches(touchSaves, ".beat");
    }

    setupEventListeners() {
        this.barsContainer.addEventListener('copy', event => this.copySelection(event));
        this.barsContainer.addEventListener('paste', event => this.pasteSelection(event));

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
                globalThis.wcmDebug?.("not in score");
                return;
            }
            if (e.key === 'Escape' && this.beatAnchor) {
                e.preventDefault();
                this.clearBeatSelection();
                this.barsContainer.focus();
                return;
            }
            if (e.key === 'Delete' || e.key === 'Backspace') {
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
            } else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
                const selected = this.barsContainer.querySelectorAll('.bar.selected');
                if (!selected.length) return;
                const beat = this.barsContainer.querySelector('.bar.selected .beat.selected-beat');
                if (beat && !e.shiftKey) return;
                e.preventDefault();
                if (beat) {
                    this.moveBeat(beat, e.key === 'ArrowRight' ? 1 : -1);
                    return;
                }
                const first = selected[0];
                const last = selected[selected.length - 1];
                const forward = e.key === 'ArrowRight';
                const adjacent = forward ? last.nextElementSibling : first.previousElementSibling;
                if (!adjacent || adjacent === this.loopBar) return;

                // Move the neighbor around the selected measures.
                this.barsContainer.insertBefore(adjacent, forward ? first : last.nextElementSibling);
                const bars = Array.from(this.barsContainer.children);
                this.lastSelectedIndex = bars.indexOf(forward ? last : first);
                this.updateNumbers();
                this.scoreChanged();
            }
        });
    }

    clearBeatSelection() {
        this.beatAnchor = this.beatEnd = null;
        this.barsContainer.querySelectorAll('.selected-beat').forEach(beat => beat.classList.remove('selected-beat'));
        if (this.editingBeat) {
            this.editingBeat.classList.remove('editing');
            this.editingBeat.contentEditable = false;
            this.editingBeat = null;
        }
    }

    selectBeatRange(anchor, end, beats) {
        const from = beats.indexOf(anchor);
        const to = beats.indexOf(end);
        this.beatAnchor = anchor;
        this.beatEnd = end;
        this.barsContainer.querySelectorAll('.bar.selected').forEach(bar => bar.classList.remove('selected'));
        beats.forEach((beat, index) => {
            if (index >= Math.min(from, to) && index <= Math.max(from, to)) {
                beat.classList.add('selected-beat');
                beat.closest('.bar').classList.add('selected');
            } else {
                beat.classList.remove('selected-beat');
            }
        });
        this.lastSelectedIndex = Array.from(this.barsContainer.children).indexOf(end.closest('.bar'));
    }

    moveBeat(beat, offset) {
        const beats = Array.from(this.barsContainer.querySelectorAll('.beat'));
        const anchor = beats.indexOf(this.beatAnchor || beat);
        const end = beats.indexOf(this.beatEnd || beat);
        const first = Math.min(anchor, end);
        const last = Math.max(anchor, end);
        if (first < 0 || !beats[first + offset] || !beats[last + offset]) return;

        this.movingBeat = this.editingBeat;
        this.barsContainer.focus();
        this.movingBeat = null;
        if (this.editingBeat) {
            this.editingBeat.contentEditable = false;
            this.editingBeat.classList.remove('editing');
            this.editingBeat = null;
        }

        // Rotate the adjacent beat around the range without reversing its contents.
        const contents = beats.slice(first, last + 1).map(item => item.innerText);
        const neighbor = offset > 0 ? last + 1 : first - 1;
        beats[offset > 0 ? first : last].innerText = beats[neighbor].innerText;
        contents.forEach((text, i) => {
            beats[first + offset + i].innerText = text;
        });
        this.selectBeatRange(beats[anchor + offset], beats[end + offset], beats);
        this.scoreChanged();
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
            globalThis.wcmDebug?.(target);
            if (target.classList.contains('bar')) {
                const parent = target.parentNode;
                const targetIndex = Array.from(parent.children).indexOf(target);
                const selectedBars = Array.from(parent.querySelectorAll('.bar.selected'));

                // Insert dragged elements in the order they were selected
                /*DO NOT CHANGE THIS CODE*/
                selectedBars.forEach(draggedElement => {
                    globalThis.wcmDebug?.(draggedElement);
                    parent.insertBefore(draggedElement, target);
                });
                /* END DO NOT CHANGE THIS CODE*/

                this.barsContainer.focus();
                this.updateNumbers(); // Update numbering after drop
                this.scoreChanged();
            }
        });

        bar.addEventListener('click', (e) => {
            const beat = e.target.closest('.beat');
            if (beat) {
                const beats = Array.from(this.barsContainer.querySelectorAll('.beat'));
                const anchor = e.shiftKey && beats.includes(this.beatAnchor) ? this.beatAnchor : beat;
                this.selectBeatRange(anchor, beat, beats);
                return;
            }
            this.clearBeatSelection();
            this.barsContainer.focus();
            const bars = this.barsContainer.querySelectorAll('.bar');

            if (e.shiftKey && bars[this.lastSelectedIndex]) {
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
            // Bars are created before their score text is loaded.
            let originalText;
            beat.addEventListener('focus', () => {
                originalText = beat.innerText;
            });

            beat.addEventListener('mousedown', e => {
                if (e.shiftKey && this.beatAnchor) e.preventDefault();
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
                if (this.movingBeat !== beat && beat.innerText !== originalText) {
                    // Trigger an event or perform an action if the text has changed
                    globalThis.wcmDebug?.(`Text changed in beat: ${beat.innerText}`);
                    self.scoreChanged();
                    // You can also dispatch a custom event here if needed
                }
                beat.classList.remove('active'); // Remove active class on blur

            });

            beat.addEventListener('keydown', (e) => {

                const horizontal = e.key === 'ArrowRight' || e.key === 'ArrowLeft';
                if (e.key === 'Delete' || e.key === 'Backspace' || (horizontal && !e.shiftKey)) {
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

    hasTextSelection() {
        const selection = window.getSelection();
        return !selection.isCollapsed && selection.anchorNode &&
            this.editingBeat?.contains(selection.anchorNode) && this.editingBeat.contains(selection.focusNode);
    }

    copySelection(event) {
        if (!event.clipboardData || this.hasTextSelection()) return;
        const beats = [...this.barsContainer.querySelectorAll('.selected-beat')];
        const rows = beats.length ? [beats] : [...this.barsContainer.querySelectorAll('.bar.selected')]
            .map(bar => [...bar.querySelectorAll('.beat')]);
        if (!rows.length) return;
        const text = rows.map(row => row.map(beat => beat.innerText.trim()).join('\t')).join('\n');
        event.clipboardData.setData('text/plain', text);
        event.clipboardData.setData('application/x-wecanmusic-score', beats.length ? 'beats' : 'bars');
        event.preventDefault();
    }

    pasteSelection(event) {
        if (!event.clipboardData || this.hasTextSelection()) return;
        const kind = event.clipboardData.getData('application/x-wecanmusic-score');
        if (kind !== 'beats' && kind !== 'bars') return;
        const rows = event.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n')
            .split('\n').map(line => line.split('\t'));
        if (kind === 'bars' && rows.some(row => row.length !== 4)) return;
        const container = this.barsContainer;
        const bars = [...container.querySelectorAll('.bar.selected')];
        const beats = [...container.querySelectorAll('.beat')];
        const target = container.querySelector('.selected-beat') || bars[0]?.querySelector('.beat');
        const start = target ? beats.indexOf(target) : 0;
        event.preventDefault();
        container.focus();
        this.clearBeatSelection();
        if (kind === 'bars') {
            const before = bars.length ? bars.at(-1).nextSibling : container.firstChild;
            bars.forEach(bar => bar.classList.remove('selected'));
            for (const row of rows) {
                const bar = this.createBar();
                bar.querySelectorAll('.beat').forEach((beat, i) => beat.innerText = row[i]);
                bar.classList.add('selected');
                container.insertBefore(bar, before);
            }
            this.lastSelectedIndex = before ? Array.from(container.children).indexOf(before) - 1 : container.children.length - 1;
        } else {
            const values = rows.flat();
            while (beats.length < start + values.length) {
                const bar = this.createBar();
                container.insertBefore(bar, this.loopBar || null);
                beats.push(...bar.querySelectorAll('.beat'));
            }
            values.forEach((value, i) => beats[start + i].innerText = value);
            this.selectBeatRange(beats[start], beats[start + values.length - 1], beats);
        }
        this.updateNumbers();
        this.scoreChanged();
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
        // Keep the range and its direction across server reloads.
        const oldBeats = Array.from(this.barsContainer.querySelectorAll('.beat'));
        const anchorIndex = oldBeats.indexOf(this.beatAnchor);
        const endIndex = oldBeats.indexOf(this.beatEnd);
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
        const beats = Array.from(this.barsContainer.querySelectorAll('.beat'));
        this.beatAnchor = this.beatEnd = null;
        if (beats[anchorIndex] && beats[endIndex]) {
            this.selectBeatRange(beats[anchorIndex], beats[endIndex], beats);
        }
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

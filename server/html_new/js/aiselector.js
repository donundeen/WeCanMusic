Array.prototype.rotateRight = function( n ) {
    this.unshift.apply( this, this.splice( n, this.length ) );
    return this;
  } 

// The conductor serves HTTP and WebSocket traffic on the same port.
const wsProtocol = window.location.protocol === "https:" ? "wss:" : "ws:";
const ws = new WebSocket(`${wsProtocol}//${window.location.host}/`);

// 1 2 3 4 6 8 16
const noteLengths = [4,2,1.33333,1,.66667,.5]; // multiples of a quarter note (1)
const lengthNames = ["Whole Note",
                    "Half Note",
                    "Half Triplet",
                    "Quarter",
                    "Quarter Triplet",
                    "Eighth Note"];
// lengths as fractions of whole notes
const noteFracts = ["1","1/2","1/3","1/4","1/6","1/8"]; 
let nlindex = 1;
let curNoteLength = noteLengths[nlindex];
let curNoteFract = noteFracts[nlindex];
let curNoteLengthName = lengthNames[nlindex];

let selectedNoteLengthObj = false;
let prevNoteLengthStroke = false;
let prevNoteLengthFill = false;

let wsReady = false;  


  // Browser WebSockets have slightly different syntax than `ws`.
  // Instead of EventEmitter syntax `on('open')`, you assign a callback
  // to the `onopen` property.
ws.onopen = function() {
    wsReady = true;
    globalThis.wcmDebug?.("opened " + ws.readyState);
    message("ready", "READY NOW");

};

ws.onerror = function(msg){
    console.error("WebSocket error", msg);
}

ws.onclose = function(msg){
    wsReady = false;
    globalThis.wcmDebug?.("wsclose");
    globalThis.wcmDebug?.(msg);
}

const updateTransport = connectTransport(message);
ws.onmessage = function(event) {
    updateTransport(JSON.parse(event.data));
};

var svgDoc = false;
let currentRoot = "C"
const numFifths = ['1','5','2','6','3','7','b5','b2','b6','b3','b7','4'];
const circleOfFourths = ['C', 'F', 'B♭', 'E♭', 'A♭', 'D♭', 'G♭', 'B', 'E', 'A', 'D', 'G'];
const circleOfFifths  = ['C', 'G', 'D', 'A', 'E', 'B', 'G♭', 'D♭', 'A♭', 'E♭', 'B♭', 'F'];
let currentMajWheel = [...circleOfFifths];
let currentMinWheel = [...currentMajWheel].rotateRight(3);
let currentDimWheel = [...currentMajWheel].rotateRight(5);
// [...circleOfFourths].reverse().rotateRight(-1);
const majWheel = ['maj1', 'maj5', 'maj2', 'maj6', 'maj3', 'maj7', 'majb5', 'majb2', 'majb6', 'majb3', 'majb7', 'maj4'];
const minWheel = ['min6', 'min3', 'min7', 'minb5', 'minb2', 'minb6', 'minb3', 'minb7', 'min4','min1', 'min5', 'min2'];
const dimWheel = ['dim7', 'dimb5', 'dimb2', 'dimb6', 'dimb3', 'dimb7', 'dim4','dim1', 'dim5', 'dim2', 'dim6', 'dim3'];

globalThis.wcmDebug?.(currentMajWheel);
globalThis.wcmDebug?.(currentMinWheel);
globalThis.wcmDebug?.(currentDimWheel);


let selectedElem = false;
let prevStroke = false;
let prevFill = false;
let selectedFill = "red";
let selectedStroke = "red";

let currentChord = null;
const slots = document.querySelectorAll(".prevChord");

function rotateWheel(index) {
    if (index <= 0) return;
    currentMajWheel.rotateRight(index);
    currentMinWheel.rotateRight(index);
    currentDimWheel.rotateRight(index);
    assignNotes();
}

function transpose(index) {
    rotateWheel(index);
    if (currentChord?.element) {
        setChord(currentChord.root, currentChord.value, currentChord.element);
    }
}

function setMajRoot(root) {
    transpose(majWheel.indexOf("maj" + root));
}

function setMinRoot(root) {
    transpose(minWheel.indexOf("min" + root));
}

function setDimRoot(root) {
    transpose(dimWheel.indexOf("dim" + root));
}

function setRoot(root){
    globalThis.wcmDebug?.("setRoot " + root);
}

function markSelectedObj(obj){
    if(selectedElem){
        selectedElem.classList.remove("selectedChord");
        selectedElem.style.stroke = prevStroke;
        selectedElem.style.fill = prevFill;
    }
    selectedElem = obj;
    if (!obj) return;
    obj.classList.add("selectedChord");
    prevFill = obj.style.fill;
    prevStroke = obj.style.stroke;
    obj.style.fill = selectedFill;
    obj.style.stroke = selectedStroke;
}

function selectSlot(active) {
    for (const slot of slots) {
        slot.classList.toggle("selectedPrevChord", slot === active);
        slot.setAttribute("aria-pressed", String(slot === active));
    }
}

function wheelChord(root, value, element) {
    const note = currentMajWheel[numFifths.indexOf(root)];
    const label = note + " " + value;
    return { root, value, element, label, tonic: currentMajWheel[0] };
}

function setChord(root, value, element, slot = null) {
    currentChord = wheelChord(root, value, element);
    markSelectedObj(element);
    selectSlot(slot);
    message("chord", currentChord.label.replace("♭", "b"));
}

const wheelElements = Array.from(document.querySelectorAll("[data-chord]"));
for (const element of wheelElements) {
    element.addEventListener("click", () => setChord(element.dataset.root, element.dataset.chord, element));
}

const touchSaves = new Map();
slots.forEach((slot, index) => {
    let saved = null;
    const save = bindChordSlot(index, chord => {
        saved = chord;
        slot.textContent = chord?.label || "";
        slot.title = (chord ? "Tap to play " + chord.label + ". " : "") + "Shift-click to save the selected chord, or touch a chord and this box together";
        slot.setAttribute("aria-label", "Slot " + (index + 1) + ": " + slot.title);
        if (slot.getAttribute("aria-pressed") === "true") selectSlot(null);
    });

    function playSaved() {
        if (!saved.element && saved.root) {
            saved.element = wheelElements.find(el =>
                el.dataset.root === saved.root && el.dataset.chord === saved.value);
        }
        if (!saved.element) {
            // Score chords can have spellings or qualities outside the wheel.
            currentChord = saved;
            markSelectedObj(null);
            selectSlot(slot);
            message("chord", saved.label.replace("♭", "b"));
            return;
        }
        // Rotate silently so the previously selected chord isn't sent first.
        rotateWheel(currentMajWheel.indexOf(saved.tonic));
        setChord(saved.root, saved.value, saved.element, slot);
    }

    function storeChord(chord) {
        if (!chord) return;
        currentChord = chord;
        markSelectedObj(chord.element);
        save(chord);
        selectSlot(slot);
    }

    touchSaves.set(slot, element => {
        storeChord(wheelChord(element.dataset.root, element.dataset.chord, element));
    });
    slot.addEventListener("click", event => {
        if (event.shiftKey) storeChord(currentChord);
        else if (saved) playSaved();
    });
});
bindChordTouches(touchSaves, "[data-chord]");

function sendNoteLength(noteLength, noteFract){
    if(wsReady){
        message("notelength", noteLength + " " + noteFract);
    }else{
        globalThis.wcmDebug?.("ws not ready");
    }
}




function assignNotes(){
    globalThis.wcmDebug?.("assigning Notes");
    globalThis.wcmDebug?.(majWheel);
    globalThis.wcmDebug?.(dimWheel);
    for (let i = 0; i<12; i++){
        let majId = majWheel[i];
        let minId = minWheel[i];
        let dimId = dimWheel[i];
//        console.log(majId);
//        console.log(minId);
//        console.log(dimId);
        let majNote = currentMajWheel[i];
        let minNote = currentMinWheel[i];
        let dimNote = currentDimWheel[i];
        // if there are extra child elements, as tehre sometimes are coming from AI, delete them

        while (svgDoc.getElementById(majId).childNodes.length > 1) {
            svgDoc.getElementById(majId).removeChild(svgDoc.getElementById(majId).lastChild);
        }
        svgDoc.getElementById(majId).children[0].textContent = majNote;
        // if there are extra child elements, as tehre sometimes are coming from AI, delete them
        while (svgDoc.getElementById(minId).childNodes.length > 1) {
            svgDoc.getElementById(minId).removeChild(svgDoc.getElementById(minId).lastChild);
        }
        svgDoc.getElementById(minId).children[0].textContent = minNote.toLowerCase();
        while (svgDoc.getElementById(dimId).childNodes.length > 1) {
            svgDoc.getElementById(dimId).removeChild(svgDoc.getElementById(dimId).lastChild);
        }
        svgDoc.getElementById(dimId).children[0].textContent = dimNote.toLowerCase()+"°";
    }
}
//Layer_1

var a = document.getElementById("Layer_1");
globalThis.wcmDebug?.(a);
// It's important to add an load event listener to the object,
// as it will load the svg doc asynchronously
let firstLoadDone = false;
a.addEventListener("load",function(){
    if(!firstLoadDone){
        firstLoadDone = true;
        globalThis.wcmDebug?.("loaded");

        // get the inner DOM of alpha.svg
        globalThis.wcmDebug?.(a);

        svgDoc = a;//.contentDocument;
        globalThis.wcmDebug?.(svgDoc);
    
        doLoadStuff();
    }
});

if(document.querySelectorAll("#Layer_1").length){
    globalThis.wcmDebug?.("is already loaded");
    if(!firstLoadDone){
        firstLoadDone = true;
        globalThis.wcmDebug?.("loaded");
        a = document.getElementById("Layer_1");
        // get the inner DOM of alpha.svg
        globalThis.wcmDebug?.(a);

        svgDoc = a;//.contentDocument;
        globalThis.wcmDebug?.(svgDoc);
    
        doLoadStuff();
    }    
}

function doLoadStuff(){
    assignNotes();
    setupFormElements();
}



/*
function noteLengthSelected(nlindex, obj){
    globalThis.wcmDebug?.("note lenght selected " + nlindex);
    let curnotelength = notelengths[nlindex];
    let curnotefract = notefracts[nlindex];
    let curnotelengthname = lengthnames[nlindex];        
    markselectednotelength(obj);
    sendNoteLength(curnotelength, curnotefract);
}

function markselectednotelength(obj){
    if(selectednotelengthobj){
        selectednotelengthobj.style.stroke = prevnlStroke;
        selectednotelengthobj.style.fill = prevnlFill;
    }
    selectednotelengthobj = obj;
    prevnlFill = obj.style.fill;
    prevnlStroke = obj.style.stroke;
    obj.style.fill = selectedFill;
    obj.style.stroke = selectedStroke;
}
    */

function sendMoveCursor(direction, obj){
    globalThis.wcmDebug?.("move cursor " + direction);
    if(wsReady){
        message("movecursor", direction);
    }else{
        globalThis.wcmDebug?.("ws not ready");
    } 
    (function(theobj){
        globalThis.wcmDebug?.(theobj);

        let prevFill = theobj.style.fill;
        let prevStroke = theobj.style.stroke;
        theobj.style.fill = selectedFill;
        theobj.style.stroke = selectedStroke;
        setTimeout(function(){
            theobj.style.fill = prevFill;
            theobj.style.stroke = prevStroke;
        }, 500);        
            
    })(obj);
}



function setupFormElements(){
    globalThis.wcmDebug?.("setup form");
    nlelem = document.getElementById("half");
    globalThis.wcmDebug?.(nlelem);


    selectedNoteLengthObj = false;
    prevNoteLengthStroke = false;
    prevNoteLengthFill = false;    
//    noteLengthSelected(4, nlelem)

}


function message(address, data){
    let msg = {address : address,
        data: data};  
    if(wsReady){
    //    var buf = new Buffer.from(JSON.stringify(msg));
        ws.send(JSON.stringify(msg));
    }else{
        globalThis.wcmDebug?.("ws not ready");
    }
}


document.addEventListener("DOMContentLoaded", () => {
    globalThis.wcmDebug?.("DOMCONTENTLOADED...");
});
//setMajRoot("infile");


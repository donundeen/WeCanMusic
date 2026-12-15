
let useHttps = false;
let websocketPort = 80;
let websocketProtocol = "ws://";
if(useHttps){
    websocketPort = 443;
    websocketProtocol = "wss://";
}
let voiceList = [[1,79,"nodata"],[0,78,"nodata"]];

let noteLengthNames = ["Double Whole", "Whole", "Half","Half Triplet","Quarter","Quarter Triplet","Eighth","Eighth Triplet","Sixteenth"];


$(function() {

    console.log("starting");

    $(".copyMe").hide();


    // chnage this depending on location of webserver. Figure out a way to make this more dynamic...
    let host =  window.location.host;
    host = host.replace(/:[0-9]+/,"");
    // remove port
    console.log(host);

    //  const ws = new WebSocket('ws://localhost:8080');
    //const ws = new WebSocket('ws://192.168.4.34:8080');
    //const ws = new WebSocket('ws://10.102.134.110:8080');
    let websocketUrl = websocketProtocol+host+':'+websocketPort;
    console.log("trying to start websocket server ", websocketUrl);
    let ws = new WebSocket(websocketUrl);

    ws.wsready = false;  


    /***************** SCORE EDITOR SETUP *****************/
    let score = new NewScore('scoreDivID'); // Initialize with the ID of the score div
 //   score.textToScore("1:1 Gm\n2:1 Fm\n6:2 A M\n8:1 Fm\n9:1 Gm");
    score.bindChordButtons(document.querySelectorAll(".prevChords .prevChord"));
    const editorId = Math.random().toString(36).slice(2);
    const editor = score.barsContainer;
    editor.inert = true;
    let typingTimer;
    let lastSentText;
    let saveNumber = 0;
    let saving = false;
    let pendingDownload;
    function saveEdit() {
        clearTimeout(typingTimer);
        typingTimer = null;
        const scoreName = performanceManager.currentScoreName;
        if (!scoreName || editor.inert) return;
        const text = score.scoreToText(true);
        if (text === lastSentText) return;
        lastSentText = text;
        performanceManager.setScoreStatus("Saving…");
        saving = true;
        message("saveScore", { scoreName, editorId, text, saveNumber: ++saveNumber });
    }
    score.changeCallback = saveEdit;
    // Save in-place typing without splitting one beat edit into multiple undo steps.
    editor.addEventListener("input", () => {
        clearTimeout(typingTimer);
        typingTimer = setTimeout(saveEdit, 250);
    });
    editor.addEventListener("focusout", () => {
        if (typingTimer) saveEdit();
    });
    /***************** END SCORE EDITOR SETUP *****************/


    /***************** ORCHESTRA SETUP *****************/
    let orchestra = new Orchestra("#orchestraDiv");
    // some note characters: 
    // ♭ 𝅘𝅥𝅮𝅗𝅥°♭𝅘𝅥𝅗𝅥𝅗 𝄼 𝄽 
    orchestra.ws = ws;
    const updateDrawboxes = connectDrawboxes(orchestra);
    /***************** END ORCHESTRA SETUP *****************/


    /***************** PERFORMANCE MANAGER SETUP*****************/
    let performanceManager = new PerformanceManager("performanceManager");

    performanceManager.afterScoreSave = download => {
        if (typingTimer || lastSentText === undefined) saveEdit();
        if (saving) pendingDownload = download;
        else download();
    };

    performanceManager.scoreAction = (action, data) => {
        if (typingTimer) saveEdit();
        editor.inert = true;
        performanceManager.setScoreBusy(true);
        performanceManager.setScoreStatus("Updating score…");
        message(action, data);
    };

    performanceManager.performanceAction = (action, data) => {
        if (typingTimer) saveEdit();
        editor.inert = true;
        performanceManager.setPerformanceBusy(true);
        performanceManager.setPerformanceStatus("Updating performance…");
        message(action, data);
    };

    /***************** END PERFORMANCE MANAGER SETUPs*****************/



    /***************** TRANSPORT SETUP *****************/
    const updateTransport = connectTransport(message);
    const updateSynth = connectSynth(message, () => performanceManager.currentPerformanceName);
    // Browser WebSockets have slightly different syntax than `ws`.
    // Instead of EventEmitter syntax `on('open')`, you assign a callback
    // to the `onopen` property.
    ws.onopen = function() {
        ws.wsready = true;
        message("getFluidSynthStatus", 1);
        message("getSoundfonts", 1);
        console.log("opened " + ws.readyState);
        message("getVoiceList",1);        
        message("getPerformanceList",1);
        message("getScoreList",1);
        message("ready", "READY NOW")
    };

    ws.onerror = function(msg){
        console.log("ws error");
        console.log(msg);
    }

    ws.onclose = function(msg){
        ws.wsready = false;
        updateSynth({ disconnected: true });
        editor.inert = true;
        performanceManager.setScoreBusy(true);
        performanceManager.setScoreStatus("Disconnected. Reload to reconnect.", true);
        console.log("wsclose");
        console.log(msg);
    }

    ws.onmessage = function(event) {
//        console.log("got message "+ event);
        msg = JSON.parse(event.data);
//        console.log(msg.address);


        if (msg.address === "drawboxes" || msg.address === "drawboxCursors") {
            return updateDrawboxes(msg.address, msg.data);
        }
        updateTransport(msg);
        if (msg.address === "fluidSynthStatus") updateSynth(msg.data);
        if (msg.address === "soundfonts") updateSynth.soundfonts(msg.data);
        if(msg.address == "curBeat"){
            let bar = msg.data[1];
            let beat = msg.data[2];
            score.highlightBeat(bar, beat);
        }

        if (msg.address === "score") {
            const { scoreName, text } = msg.data;
            if (msg.data.editorId === editorId) {
                if (msg.data.saveNumber === saveNumber && !performanceManager.busy && scoreName === performanceManager.currentScoreName) {
                    saving = false;
                    performanceManager.setScoreStatus("Saved");
                    pendingDownload?.();
                    pendingDownload = null;
                }
                return;
            }
            if (scoreName && scoreName === performanceManager.currentScoreName && !performanceManager.busy &&
                text === lastSentText) return;
            clearTimeout(typingTimer);
            typingTimer = null;
            saving = false;
            pendingDownload = null;
            lastSentText = text;
            performanceManager.updateCurrentScoreName(scoreName);
            editor.inert = !scoreName;
            score.loadScore(scoreName, text);
            if (msg.data.missingScore) {
                performanceManager.setScoreStatus("Missing score: " + msg.data.missingScore + ". Select a replacement.", true);
            } else {
                performanceManager.setScoreStatus(scoreName ? "Changes save automatically" : "No score loaded");
            }
        }
        if (msg.address === "scoreError") {
            if (msg.data.editorId && msg.data.editorId !== editorId) return;
            if (msg.data.action === "saveScore") {
                saving = false;
                pendingDownload = null;
                lastSentText = undefined;
            }
            performanceManager.updateCurrentScoreName(performanceManager.currentScoreName);
            editor.inert = !performanceManager.currentScoreName;
            performanceManager.setScoreStatus(msg.data.reason, true);
        }
        if (msg.address === "scoreList") {
            performanceManager.scoreList = msg.data;
            performanceManager.refresh("Score");
        }
        if (msg.address === "performanceList") {
            performanceManager.performanceList = msg.data;
            performanceManager.refresh("Performance");
        }
        if (msg.address === "performanceName") {
            performanceManager.updateCurrentPerformanceName(msg.data);
            editor.inert = performanceManager.busy || !performanceManager.currentScoreName;
            performanceManager.setPerformanceStatus(msg.data ? "Changes save automatically" : "No performance loaded");
        }
        if (msg.address === "performanceSaved" && msg.data === performanceManager.currentPerformanceName) {
            performanceManager.setPerformanceStatus("Saved");
        }
        if (msg.address === "performanceError") {
            performanceManager.setPerformanceBusy(false);
            editor.inert = performanceManager.busy || !performanceManager.currentScoreName;
            performanceManager.setPerformanceStatus(msg.data.reason, true);
        }

        if(msg.address =="addInstrument"){
            console.log("adding instrument");
            orchestra.instrumentAnnounced(msg);
        }
        //     // I don't think this is used. It doesn't make any sense..
        if(msg.address =="updateInstrument"){
            orchestra.updateInstrumentData(msg.data.deviceName, msg.data);
        }
        if(msg.address =="makeNote"){
            console.log("got makeNote", msg);
            orchestra.updateInstrumentMakenote(msg.data.deviceName, msg.data);
        }
        if(msg.address == "voiceList"){
            console.log("got voiceList");
            orchestra.updateVoiceList(msg.data);
        }
        // add message about adding a new instrument here
    }

    function message(address, data){

        let msg = {address : address,
            data: data};  

        console.log("sending message ", msg);
        if(ws.wsready){
        //    var buf = new Buffer.from(JSON.stringify(msg));
            ws.send(JSON.stringify(msg));
        }else{
            console.log("ws not ready");
        }
    }






});
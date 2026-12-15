/*
Conductor.node.js is the code that runs. 
It connects the various modules, 
holds the configuration variables
and shows how messages are routed from one to the other.
*/
const fs = require('node:fs');
const path = require('node:path');
  
////////////////////////
// LOAD MAIN CONFIG FILE
const merge = require('deepmerge')
let config = require("./configs/conductor.config.js");
let envConfig = require("./configs/env.config.js");
let env = envConfig.env;
let machineConfig = require("./configs/"+env+".conductor.config.js");
config.env = env;
config = {...config, ...machineConfig, ...envConfig};


// load config variables from the command line -- any arguments that match existing config variables will override the config file
// format is --variable value
process.argv.forEach(arg => {
    if(arg.startsWith("--") && config[arg.slice(2)] !== undefined){
        console.log("overriding config variable", arg.slice(2), "with", process.argv[process.argv.indexOf(arg) + 1]);
        // treat "false" or true as boolean values
        if(process.argv[process.argv.indexOf(arg) + 1] == "false"){
            config[arg.slice(2)] = false;
        }else if(process.argv[process.argv.indexOf(arg) + 1] == "true"){
            config[arg.slice(2)] = true;
        }else{
            config[arg.slice(2)] = process.argv[process.argv.indexOf(arg) + 1];
        }
    }
});

////////////////////////////////
// LOAD DEBUGGING FRAMEWORK
const Debugging = require('./modules/debugging.module.js');
// TURN DEBUGGING ON/OFF HERE
db = new Debugging();
db.active = config["db.active"];
db.trace = false;
//db.log("starting","now",[1,2,3]);
//db.log(config);

// check for a filter in the config: only show messages that match.
if(config["db.filter"]){
    db.filter = config["db.filter"];
}
// check for filter in the command line
// the format is --filter filter_string
db.log("process.argv", process.argv);
if(process.argv.includes("--filter")){
    db.filter = process.argv[process.argv.indexOf("--filter") + 1];
    db.log("filter set to", db.filter);
}



/////////////////////////////////////
// SET UP THE MODULE OBJECTS
// transport generates beat messges
const Transport    = require("./modules/rttransport.module.js");
// Score reader outputs messages at timed intervals
const ScoreReader  = require("./modules/scorereader.module.js");
// thoeryEngine generates lists of notes from theory terms (eg A MINORPENTATONIC)
const TheoryEngine = require("./modules/theory.theoryengine.module.js");
// socketServer is the web page that gets control messages
const SocketServer = require("./modules/socketserver.module.js");
// performance saves and restores settings that might change per performance, song, etc
const Performance = require("./modules/performance.module.js");
// orchestra controls local instruments that generate midi values, and /or actual tones
const Orchestra    = require("./modules/orchestra.module.js");
// Status Melodies = plays specific note series to announce things like startup, crashes, etc.
const StatusMelodies = require('./modules/statusmelodies.module.js');
// persistence saves and restores settings that might change per performance, song, etc
const Persistence = require('./modules/persistence.module.js');
const restoreSession = require('./modules/session.module.js');
// oscrouter encapsulates routing of inbound OSC/UDP messages
const OscRouter = require("./modules/router.oscrouter.module.js");
// websocketrouter encapsulates routing of inbound websocket messages
const WebsocketRouter = require("./modules/router.websocketrouter.module.js");

// initialize the modules
let orchestra = new Orchestra({db:db}, config);
let transport  = new Transport({db:db});
let score  = new ScoreReader({db, transport});
let theory = new TheoryEngine({db:db});
let persistence = new Persistence({db, persistenceDir: config.persistenceDir});
let socket =  new SocketServer({db, webInterface: config.webInterface});
let performance = new Performance({db:db});
let statusMelodies = new StatusMelodies({db:db});



db.log("starting");



/////////////////////////////////////
// set up bluetooth module, if we're using it
let bluetooth = false;
if(config["bluetooth.active"]){
    Bluetooth = require('./modules/bluetooth.module.js');
    bluetooth = new Bluetooth();
    bluetooth.active = config["bluetooth.active"];
    bluetooth.deviceID = config["bluetooth.deviceID"]; 
    bluetooth.keepUp();
}


///////////////////////////////////////////////////////////////
// midi hardware setup:
///////////////////////////////////////////////////////////////
const MidiOuts = require('./modules/midi.midiouts.module.js');
let midiWaitForPortnames = config.midiWaitForPortnames;
let useMidiOut = config.useMidiOut; // whether or not to send midi values through a hardware output, via easymidi
midiHardwareEngine = new MidiOuts({db:db, active: useMidiOut, matches: "all", waitFor : midiWaitForPortnames});
midiHardwareEngine.init();
midiHardwareEngine.quantizeTime = config.quantizeTime;


///////////////////////////////////////////////////////////////
/// SET UP OSC SERVER - SENDS AND RECIEVES MESSAGES FROM DEVICES
var osc = require("osc");
var udpPort = new osc.UDPPort({
    localAddress: "0.0.0.0",
    localPort: config.UDPListenPort,
    broadcast: true,
    metadata: true
});
udpPort.open();


///////////////////////////////////////////////////////////////
// SET UP THE SOCKET SERVER FOR THE WEB PAGE
socket.useHTTPS = config.useHTTPS;
if(config.useHTTPS){
    socket.websocketPort  = config.httpsWebsocketPort;
    socket.webserverPort  = config.httpsWebserverPort;
}else{
    socket.websocketPort  = config.websocketPort;
    socket.webserverPort  = config.webserverPort;
}
socket.defaultWebpage = config.defaultWebpage;


////////////////////////////////////////
// WEBSOCKET HANDLING MESSAGES FROM THE WEBPAGE
// when the websocket gets a message, send it where it needs to go
websocketRouter = new WebsocketRouter({
    db: db,
    socket: socket,
    theory: theory,
    score: score,
    performance: performance,
    orchestra: orchestra,
    transport: transport,
    midiHardwareEngine: midiHardwareEngine,
    udpPort: udpPort,
    osc: osc,
    UDPSendIP: config.UDPSendIP,
    UDPSendPort: config.UDPSendPort
});
websocketRouter.attach();


///////////////////////////////////////////////////////////////
// OSC ROUTING SETUP
/////////////////////////////////////////////////////////////////
// set up OSC routing (moved out of this file)
oscRouter = new OscRouter({
    db: db,
    udpPort: udpPort,
    orchestra: orchestra,
    performance: performance,
    statusMelodies: statusMelodies,
    transport: transport,
    socket: socket
});
oscRouter.attach();


///////////////////////////////////////////////////////////////
// SET UP THE STATUS MELODIES OBJECT WITH LINKS TO OTHER OBJECTS
statusMelodies.midiHardwareEngine = midiHardwareEngine;


///////////////////////////////////////////////////////////////
//  PERFORMANCE OBJECT SETUP
///////////////////////////////////////////////////////////////
performance.performanceDir = config.performanceDir;
performance.score = score;
performance.transport = transport;
performance.orchestra = orchestra;
performance.onSelected = name => socket.sendMessage("performanceName", name);
performance.onSaved = name => socket.sendMessage("performanceSaved", name);
performance.onError = reason => socket.sendMessage("performanceError", { reason });


///////////////////////////////////////////////////////////////
// SCORE OBJECT SETUP
///////////////////////////////////////////////////////////////
score.scoreDir = config.scoreDir;
score.onError = reason => socket.sendMessage("scoreError", { reason });
score.performanceUpdateCallback = function(scoreObj){
    // send messages to webpage
    let data = {scoreName : scoreObj.scoreFilename,
        missingScore: performance.missingScore,
        text: scoreObj.scoreText
    };
    db.log("sending score data for new performance", data);
    socket.sendMessage("score", data);     

};
score.performancePropUpdateCallback = function(scoreObj, propName, propType, propValue ){
    db.log("score performancePropUpdateCallback");
    
};
// when score produces a messages, send it to the theory engine
score.setMessageCallback(function(msg){
    theory.runSetter(msg, "fromScore");
});


///////////////////////////////////////////////////////////////
// ORCHESTRA OBJECT SETUP
//////////////////////////////////////
orchestra.synthDeviceVoices = config.synthDeviceVoices;
orchestra.midiHardwareEngine = midiHardwareEngine;
orchestra.persistence = persistence;
orchestra.soundfontFile = path.resolve(__dirname, config.soundfont);
orchestra.theoryEngine = theory;

orchestra.performanceUpdateCallback = function(instrument, perfData){
    db.log("instrument.performanceUpdateCallback")

    // send deivce name and newData to web page (all instrument data at once)
    db.log("sending perfData");
    db.log(perfData);
    socket.sendMessage("updateInstrument", perfData);
};
orchestra.performancePropUpdateCallback = function(instrument, propName, propType, propValue ){
    db.log("instrument.performancePropUpdateCallback");

    let deviceName = instrument.deviceName;
    let prop = propName;
    let value = propValue;
    let instrType = instrument.type;
    if(instrType == "local"){
//        orchestra.local_instrument_set_value(device_name, prop, value);
    }else if(instrType == "udp"){
        // set locally in orchestra AND remotely on device.
        orchestra.udpInstrumentSetValue(deviceName, prop, value);
        db.log("set udp instr value", deviceName, prop, value);
        // sending UDP message to remote instruments
        let type = "s";
        if(typeof value == "number" ){
            value = parseInt(value);
            type = "i";
        };
        let address = "/"+deviceName+"/config/"+(orchestra.configPropMap[prop] || prop);
        let args = [{type: type, value: value}];
        let bundle = {
            timeTag: osc.timeTag(1),
            packets :[{
                address: address,
                args: args
            }]
        }
        db.log("sending udp message " + address, args, config.UDPSendIP, config.UDPSendPort);
        // send prop to all devices, but route will only be accepted by the one with the same name 
        udpPort.send(bundle, config.UDPSendIP, config.UDPSendPort);
    }    
    // send prop and value over OSC to the device, one value at a times
};

// some things to do whenever an instrument makes a note
// send the data to the webpage to display
// also send to listening devices via UDP if the config says so
orchestra.makeNoteCallback = function(instr, pitch, velocity, duration){
    let deviceName = instr.deviceName;
    let deviceChannel = instr.midiChannel;


    // tell the webpage what devices played what note, so it can update the UI
    // NOTE: this might eat up a lot of network, so we could take it out.
    // it's just useful to show that an instrument is still active
    let dataObj = {deviceName: deviceName, 
                    pitch: pitch, 
                    velocity: velocity,
                    duration: duration}
    db.log("sending message", dataObj)
    socket.sendMessage("makeNote", dataObj );
    if(config.UDPSendMidiMakenote){
        // send the makenote message to all UDP connected devices
        // format is /makenote/channel/note/velocity/duration
        let address = "/makeNote";
        let bundle = {
            timeTag: osc.timeTag(1),
            packets :[{
                address: address,
                args: [{type: "i", value: deviceChannel}, {type: "i", value: pitch}, {type: "i", value: velocity}, {type: "i", value: duration}]
            }]  
        }
        // send makenote message to all UDP connected devices
        db.log("sending makeNote over UDP", bundle);
        udpPort.send(bundle, config.UDPSendIP, config.UDPSendPort);        
    }
}



///////////////////////////////////////////////////////////////
// TRANSPORT SETUP
/////////////////////////////////////////////////////////////////
transport.performanceUpdateCallback = function(transportObj){
    db.log("transport.performanceUpdateCallback")
    orchestra.allInstrumentSetValue("bpm", transport.bpm);

    socket.sendMessage("bpm", transport.bpm);
};
transport.performancePropUpdateCallback =function(transportobj, propname, proptype, propvalue ){
    db.log("transport.performancePropUpdateCallback") 
};

// setting up quantization in instruments on transport start, 
// disable on transport stop
transport.startCallback = function(transportobj){
    db.log("transport.startCallback");
    midiHardwareEngine.quantizeTime = config.quantizeTime;
    transport.quantizeTime = config.quantizeTime;
    if(config.quantizeTime){   
        db.log("setting quantizeCallback");
        transport.quantizeCallback = function(transport){
            midiHardwareEngine.processMakeNoteQueue();
        }
    }
};
transport.stopCallback = function(transportObj){
    db.log("transport.stopCallback");
    midiHardwareEngine.quantizeTime = null;
    transport.quantizeTime = null;
    transport.quantizeCallback = null;
};
// tell the score to do smomething when a beat happens
// send a data over websockets with the transport info
transport.setBeatCallback(function(beatCount, bar, beat, transport){
    if (score.onBeat(beatCount, bar, beat, transport)) {
        // Play beat one on this tick instead of spending a beat on the marker.
        return transport.onBeat();
    }
    let data = [beatCount, bar, beat]; 
    socket.sendMessage("curBeat", data);    
});


///////////////////////////////////////////////////////////////
// THEORY ENGINE SETUP
/////////////////////////////////////////////////////////////////
theory.chordChanged = name => socket.sendMessage("currentChord", name);

// when the theory engine produces a list of notes,
// send it out over udp (to networked devices)
// also send it to local instruments in the orchestra
theory.setMidiListCallback(function(msg){
    //db.log("theory output ");
    //db.log(msg);
    if(config.UDPSendNoteList){
        let args = msg.map(function(x) {return {type: "i", value: parseInt(x)};});
        let address = "/noteList";
        let bundle = {
            timeTag: osc.timeTag(1),
            packets :[{
                address: address,
                args: args
            }]  
        }
        // send noteList to all UDP connected devices
        udpPort.send(bundle, config.UDPSendIP, config.UDPSendPort);
    }
    // and send to local ochestra
    orchestra.allLocalInstrumentSetValue("noteList", msg);   
    orchestra.allUDPInstrumentSetValue("noteList", msg);   
});


///////////////////////////////////////////////////////////////
// some randome functions that maybe aren't needed anymore
/////////////////////////////////////////////////////////////////

/// FLUIDSYNTH SETUP
function setSoundfontFile(filename){
    // copy this file to common_soundfont file

    // restart FluidSynth
    resetFluidSynth();
}

function resetFluidSynth(){
    const { exec } = require("child_process");
    
    exec("systemctl --user restart fluidsynth.service", (error, stdout, stderr) => {
        if (error) {
            db.log(`error: ${error.message}`);
            return;
        }
        if (stderr) {
            db.log(`stderr: ${stderr}`);
            return;
        }
        db.log(`stdout: ${stdout}`);
    });
    setTimeout(function(){
        let midiFound = false;
        const MidiOuts = require('./modules/midi.midiouts.module.js');
        let useMidiOut = config.useMidiOut; // whether or not to send midi values through a hardware output, via easymidi
        midiHardwareEngine = new MidiOuts({db:db, active: useMidiOut});
        midiHardwareEngine.init();
        
        statusMelodies.midiHardwareEngine = midiHardwareEngine;
        orchestra.midiHardwareEngine = midiHardwareEngine;
        orchestra.resendInstrumentsBankProgramChannel();
        statusMelodies.playReady();  
    },5000);    
}


///////////////////////////////////////////////////////////////
// STARTING THE CONDUCTOR
/////////////////////////////////////////////////////////////////

//////////////////////////////////////
// setting things up and starting
// set the bpm in the transport and the orchestra
// set up the theory engine with any initial messages from the config
// this way there can be a default theory state before any messages are received
config.initialTheoryMsgs.forEach(function(msg){
    theory.runSetter(msg, "fromConfig");
});


restoreSession({
    persistence,
    performance,
    defaultScore: config.scoreName,
    defaultBpm: config.conductor.bpm
}).then(() => {
    socket.startWebAndSocketServer();
    setTimeout(requestInstruments, 2000);
    statusMelodies.playReady();
    if(config.playerState == "play"){
        transport.start();
    }else{
        // even if the player state is not play, we want to read the very first score line
        // so that the theory engine has a starting point
        score.onBeat(1, 1, 1, transport);
    }
}).catch(error => {
    console.error("Failed to start conductor", error);
    process.exitCode = 1;
});

function requestInstruments() {
    // request that all listening instruments announce themselves:
    let args = [{type: "i", value: 1}];
    let bundle = {
        timeTag: osc.timeTag(1),
        packets :[{
            address: "/all/req_ann", // request announce
            args: args
        }]
    }

    db.log("+++++++++++++++++++++++++++++++++++++++");
    db.log("+++++++++++sending udp message /all/req_ann", args, config.UDPSendIP, config.UDPSendPort);
    // send "requestannounce" to all active devices, so they'll re-send their announce message
    udpPort.send(bundle, config.UDPSendIP, config.UDPSendPort);
}

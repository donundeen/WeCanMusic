/*
WebsocketRouter
===============
This module encapsulates the websocket *inbound* routing logic that used to live
in `conductor.node.js`:

- `socket.setMessageReceivedCallback(...)`
- the helper `routeFromWebsocket(msg, route, callback)`

It is intentionally "dumb": it wires incoming websocket messages to existing
module methods (theory, score, orchestra, etc), keeping conductor behavior the
same.
*/

module.exports = class WebsocketRouter {
  constructor({
    db,
    socket,
    theory,
    score,
    performance,
    orchestra,
    transport,
    midiHardwareEngine,
    fluidSynth,
    udpPort,
    osc,
    UDPSendIP,
    UDPSendPort
  } = {}) {
    this.db = db;
    this.socket = socket;
    this.theory = theory;
    this.score = score;
    this.performance = performance;
    this.orchestra = orchestra;
    this.transport = transport;
    this.midiHardwareEngine = midiHardwareEngine;
    this.fluidSynth = fluidSynth;
    this.udpPort = udpPort;
    this.osc = osc;
    this.UDPSendIP = UDPSendIP;
    this.UDPSendPort = UDPSendPort;


    this._boundOnMessage = null;
  }

  attach() {
    if (!this.socket?.setMessageReceivedCallback) {
      throw new Error("WebsocketRouter.attach(): socket.setMessageReceivedCallback is required");
    }
    if (this._boundOnMessage) {
      return;
    }
    this._boundOnMessage = this._onMessage.bind(this);
    this.socket.setMessageReceivedCallback(this._boundOnMessage);
  }

  detach() {
    if (!this.socket?.setMessageReceivedCallback || !this._boundOnMessage) {
      return;
    }
    // SocketServer doesn't expose a "remove" API; overwrite callback with a noop.
    this.socket.setMessageReceivedCallback(function () {});
    this._boundOnMessage = null;
  }

  _onMessage(msg) {
    const db = this.db;
    const socket = this.socket;
    const theory = this.theory;
    const score = this.score;
    const performance = this.performance;
    const orchestra = this.orchestra;
    const transport = this.transport;
    const midiHardwareEngine = this.midiHardwareEngine;

    const udpPort = this.udpPort;
    const osc = this.osc;
    const UDPSendIP = this.UDPSendIP;
    const UDPSendPort = this.UDPSendPort;

    // /chord message sets the chord for the theory engine to make a notelist
    let result = this._routeFromWebsocket(msg, "chord", function (msg) {
      theory.runSetter(msg, "fromSocket");
    });

    // getscore ask for the contents and name of the current score
    this._routeFromWebsocket(msg, "getScore", function () {
      let data = { scoreName: score.scoreFilename, text: score.scoreText, missingScore: performance?.missingScore };
      socket.sendMessage("score", data);
    });

    // getscorelist asks for a list of all scores
    this._routeFromWebsocket(msg, "getScoreList", function () {
      score.getScoreList(function (list) {
        socket.sendMessage("scoreList", list);
      });
    });

    // getperformanceList asks for a list of all performances
    this._routeFromWebsocket(msg, "getPerformanceList", function () {
      performance.getPerformanceList(function (list) {
        socket.sendMessage("performanceList", list);
      });
    });

    // getvoicelist ask for a list of bank:program and name of every instrument in the soundfont
    this._routeFromWebsocket(msg, "getVoiceList", function () {
      // get voicelist and send as socket.sendMessage("voicelist", voicelist);
      orchestra.getVoiceList(function (voiceList) {
        db?.log?.( "sending voiceList", voiceList);
        socket.sendMessage("voiceList", voiceList); //  transport.start();
      });
    });

    for (const action of ["loadPerformance", "duplicatePerformance", "renamePerformance", "deletePerformance", "createPerformance"]) {
      this._routeFromWebsocket(msg, action, data => {
        performance.run(action, data).then(() => {
          if (action !== "loadPerformance") {
            performance.getPerformanceList(list => socket.sendMessage("performanceList", list));
          }
        }).catch(error => performance.reportError(error));
      });
    }

    const changePerformance = update => performance ? performance.change(update) : update();
    this._routeFromWebsocket(msg, "addDrawbox", () => changePerformance(() => {
      performance.drawboxes.add();
      performance.drawboxes.publish();
    }));
    this._routeFromWebsocket(msg, "setAllDrawboxesRunning", running => {
      if (typeof running === "boolean") changePerformance(() => performance.drawboxes.setAllRunning(running));
    });
    const applyBpm = bpm => {
      transport.updateBpm(bpm);
      orchestra.allInstrumentSetValue("bpm", bpm);
      socket.sendMessage("bpm", transport.bpm);
    };

    for (const action of ["loadScore", "saveScore", "duplicateScore", "renameScore", "deleteScore", "createScore"]) {
      this._routeFromWebsocket(msg, action, data => {
        score.run(action, data, async () => {
          if (score.bpm && score.bpm !== transport.bpm) applyBpm(score.bpm);
          if (performance) await performance.autosave().catch(error => performance.reportError(error));
        }).then(result => {
          if (action === "saveScore") {
            result.editorId = data.editorId;
            result.saveNumber = data.saveNumber;
          }
          socket.sendMessage("score", result);
          if (action !== "saveScore" && action !== "loadScore") {
            score.getScoreList(list => socket.sendMessage("scoreList", list));
          }
        }).catch(error => {
          const reason = error.code === "EEXIST" ? "That score name is already in use." :
            error.code ? "Score operation failed (" + error.code + ")." : error.message;
          socket.sendMessage("scoreError", { action, reason, editorId: data?.editorId });
        });
      });
    }

    this._routeFromWebsocket(msg, "getFluidSynthStatus", () => this.fluidSynth.refresh());
    this._routeFromWebsocket(msg, "getSoundfonts", () => performance.soundfonts.publish());
    this._routeFromWebsocket(msg, "setSoundfont", data => performance.selectSoundfont(data));
    this._routeFromWebsocket(msg, "stopFluidSynth", () => {
      if (!score?.enqueue) return this.fluidSynth.stop();
      return score.enqueue(() => this.fluidSynth.stop());
    });
    this._routeFromWebsocket(msg, "restartFluidSynth", () => {
      if (!performance?.soundfonts) return this.fluidSynth.restart();
      score.enqueue(() => performance.soundfonts.restart()).catch(error => performance.soundfonts.publish(error.message));
    });

    // stop tells the transport to stop (stop and go to beginning)
    this._routeFromWebsocket(msg, "stop", function () {
      transport.stop();
      midiHardwareEngine.quantizeActive = false;
    });

    // play tells the transport to play from current point
    this._routeFromWebsocket(msg, "play", function () {
      transport.start();
      midiHardwareEngine.quantizeActive = true;
    });

    // pause tells the transport to stop playing but don't change position
    this._routeFromWebsocket(msg, "pause", function () {
      transport.pause();
      midiHardwareEngine.quantizeActive = false;
    });

    this._routeFromWebsocket(msg, "setBpm", function (msg) {
      const bpm = msg?.bpm;
      if (!Number.isInteger(bpm) || bpm < 1 || bpm > 999) return;
      changePerformance(async () => {
        if (score?.scoreFilename) {
          try {
            await score.saveBpm(bpm);
          } catch (error) {
            socket.sendMessage("scoreError", { action: "setBpm", reason: "Could not save score tempo." });
            socket.sendMessage("bpm", transport.bpm);
            return;
          }
        }
        applyBpm(bpm);
      });
    });

    // web page just loaded and is ready
    this._routeFromWebsocket(msg, "ready", function () {
      socket.sendMessage("bpm", transport.bpm);
      socket.sendMessage("currentChord", theory.currentHarmonyLabel);
      socket.sendMessage("performanceName", performance?.performanceFile || null);
      let data = { scoreName: score.scoreFilename, text: score.scoreText, missingScore: performance?.missingScore };
      socket.sendMessage("score", data);

      // send all the instruments if there are currently any running:
      performance?.drawboxes?.publish();
      orchestra.allLocalInstruments(function (instrument) {
        if (instrument.type === "drawbox") return;
        let props = instrument.getConfigProps();
        props.push({ name: "instrType", value: "local" });
        socket.sendMessage("addInstrument", props);
      });
      orchestra.allUDPInstruments(function (instrument) {
        let props = instrument.getConfigProps();
        props.push({ name: "instrType", value: "udp" });
        socket.sendMessage("addInstrument", props);
      });

      if (db.createFakeInstruments) {
        // TESTING THINGS HERE
        // create some dummy instruments for UI testing. they won't play
        let instrument = orchestra.createUDPInstrument("thread1", "TEST");
        let props = instrument.getConfigProps();
        props.push({ name: "instrType", value: "udp" });
        socket.sendMessage("addInstrument", props);
        instrument.start();

        let instrument2 = orchestra.createUDPInstrument("thread2", "2TEST2");
        let props2 = instrument2.getConfigProps();
        props2.push({ name: "instrType", value: "udp" });
        socket.sendMessage("addInstrument", props2);
        instrument2.start();
      }
    });

    this._routeFromWebsocket(msg, "allNotesOff", () => {
      const engine = orchestra.midiHardwareEngine;
      if (engine) engine.allNotesOff();
    });

    this._routeFromWebsocket(msg, "reset", () => {
      // The orchestra receives a new output when FluidSynth restarts.
      const engine = orchestra.midiHardwareEngine;
      if (!engine) {
        db?.log?.("Skipping MIDI reset because no output is configured");
        return;
      }
      engine.send("reset");
    });

    ////////////////////////////
    // instrval gets a varname and a value, and updates the instrument's variables accordingly
    this._routeFromWebsocket(msg, "instrVal", function (data) {
      // send config messages to instruments
      db?.log?.( "instrVal update");
      let deviceName = data.id;
      let prop = data.var;
      let mappedProp = orchestra.configPropMap[prop];
      if (!mappedProp) {
        mappedProp = prop;
      }
      let value = data.val;
      let instrType = data.instrType;
      if (instrType === "drawbox") {
        changePerformance(() => performance.drawboxes.edit(deviceName, prop, value));
      } else if (instrType == "local") {
        db?.log?.( "setting local instr value", deviceName, prop, value);
        orchestra.localInstrumentSetValue(deviceName, prop, value);
      } else if (instrType == "udp") {
        changePerformance(() => {
          // set locally in orchestra AND remotely on device.
          orchestra.udpInstrumentSetValue(deviceName, prop, value);
          db?.log?.( "set udp instr value");
          db?.log?.(msg);
          // sending UDP message to remote instruments
          let type = "s";
          if (typeof value == "number") {
            value = parseInt(value);
            type = "i";
          }
          let address = "/" + deviceName + "/config/" + mappedProp;
          let args = [{ type: type, value: value }];
          let bundle = {
            timeTag: osc.timeTag(1),
            packets: [
              {
                address: address,
                args: args,
              },
            ],
          };
          db?.log?.("sending udp message " + address, args, UDPSendIP, UDPSendPort);
          // send device prop to all UDP connected devices
          udpPort.send(bundle, UDPSendIP, UDPSendPort);
        });
      }
    });
  }

  // helper: parse message into channel + payload and route to callback
  _routeFromWebsocket(msg, route, callback) {
    let channel = false;
    let newMsg = false;
    if (msg && msg.address) {
      channel = msg.address;
      newMsg = msg.data;
    } else {
      let split = msg.split(/ /);
      channel = split.shift();
      newMsg = split.join(" ");
    }
    if (channel.toLowerCase() == route.toLowerCase()) {
      callback(newMsg);
      return true;
    }
    return false;
  }
};

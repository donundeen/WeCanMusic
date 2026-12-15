const path = require('node:path');
const WebSocket = require('ws'); //https://www.npmjs.com/package/ws#sending-and-receiving-text-data

class SocketServer {

  constructor(options){
    this.db = false;
    if(options.db){
      this.db = options.db;
    }
    this.websocketPort = 80;
    this.webserverPort = 80;
    this.useHttps = false;
    this.webInterface = options.webInterface || "old";
    this.defaultWebpage = "index.html";
    this.websocketServer = false;
    this.sockets = [];
    this.messageReceivedCallback = false;
    this.expressApp = false;

    this.messageReceivedCallback = false;
  }

  messageReceived(msg){
    if(this.messageReceivedCallback){
      this.messageReceivedCallback(msg);
    }
  }

  setMessageReceivedCallback(callback){
    this.messageReceivedCallback = callback;
  }

  sendMessage(address, data){
    let msg = {
      address: address,
      data : data
    }
    this.sockets.forEach(s => s.send(JSON.stringify(msg)));
  }

  startWebAndSocketServer(){
    this.db?.log?.("trying to start web and websocket servers...");

    // Initialize the Express app
    const express = require('express');
    this.expressApp = express();
    this.expressApp.get("/js/debug.js", (req, res) => {
        res.set("Cache-Control", "no-store").type("js").send(this.db?.browserScript?.() || "");
    });
    this.registerTransfers?.(this.expressApp);

    this.registerAdmin?.(this.expressApp);
    const http = this.useHttps ? require("https") : require("http");
    const options = this.useHttps ? require("./admin-config.module").tlsOptions(path.join(__dirname, "..")) : {};
    const server = http.createServer(options, this.expressApp);

    // Start the HTTP server
    server.listen(this.webserverPort, () => {
      const address = server.address(); // Get the address of the HTTP server
      const port = address.port; // Extract the port      
      this.db?.log?.(`HTTP server is listening on port ${port}`);
    });

    const directory = this.webInterface === "new" ? "html_new" : "html";
    const staticPath = path.join(__dirname, '..', directory);
    this.db?.log?.("Serving web interface from " + staticPath);
    this.expressApp.use(express.static(staticPath));

    // Handle specific OS detection probes
    this.expressApp.get(['/hotspot-detect.html', '/generate_204', '/connecttest.txt'], (req, res) => {
        // Respond to detection probes with either a redirect or basic content
        res.redirect('/' + this.defaultWebpage); // Redirect to the captive portal
    });

    // Fallback route for unhandled requests
    this.expressApp.get('*', (req, res) => {
        res.sendFile(path.join(staticPath, this.defaultWebpage));
    });

    // Browsers can always connect on the page origin. Also serve clients
    // using the dedicated WebSocket port when the configuration separates them.
    this.socketServer = new WebSocket.Server({ server });
    if (this.websocketPort !== this.webserverPort) {
        const extra = http.createServer(options, (req, res) => res.writeHead(426).end());
        extra.on("upgrade", (req, socket, head) => {
            this.socketServer.handleUpgrade(req, socket, head, ws => this.socketServer.emit("connection", ws, req));
        });
        extra.listen(this.websocketPort);
    }

    let self = this;

    this.socketServer.on("error", function(e) {
        this.db?.log?.("socketServer error", e);
    });

    this.socketServer.on('listening', function() {
        const address = server.address(); // Get the address of the HTTP server
        const port = address.port; // Extract the port
        this.db?.log?.("WebSocket server is listening on port " + port);
    });

    this.socketServer.on('connection', (function(socket) {
      this.db?.log?.("socket connection estblished");
      this.sockets.push(socket);
      this.db?.log?.("STARTED websockets");
//      this.db?.log?.(this.socketserver);

      // When you receive a message, send that message to every socket.
      socket.on('message', (function(msg) {
        //this.socketserver.onmessage = function(msg) {
            this.db?.log?.("got message");
          //this.sockets.forEach(s => s.send(msg)); // send back out - we don't need to do this
      //  	this.db?.log?.(msg);
      //	  this.db?.log?.("Got message " + msg.toString());
          //this is messages FROM the web page
          this.db?.log?.(msg.toString());
          let newmsg = JSON.parse(msg.toString());          
          this.db?.log?.(newmsg);
        this.messageReceived(newmsg);
      }).bind(this));

      // When a socket closes, or disconnects, remove it from the array.
      socket.on('close', (function() {
        this.sockets = this.sockets.filter(s => s !== socket);
      }).bind(this));

    }).bind(this));
  }
}

module.exports = SocketServer;
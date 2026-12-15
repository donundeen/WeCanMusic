let ws = null;
$(function() {
    globalThis.wcmDebug?.("starting");
    $("#debug").append(" starting");

    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    ws = new WebSocket(protocol + "//" + window.location.host);

    $("#startmotion").click(function(){
        startMotionInteraction();
        setInterval(updateMotion, 10);

    });


});


let collectingMotion = false;
let latestEvent = null;
function updateMotion(){
    if(collectingMotion && latestEvent){
        globalThis.wcmDebug?.("latest event", latestEvent);

        try{
            const acceleration = latestEvent.acceleration;
            const rotation = latestEvent.rotationRate;
            const gravity = latestEvent.accelerationIncludingGravity;
            const interval = latestEvent.interval;
            globalThis.wcmDebug?.('Acceleration along X: ' + acceleration.x);
            globalThis.wcmDebug?.('Acceleration along Y: ' + acceleration.y);
            globalThis.wcmDebug?.('Acceleration along Z: ' + acceleration.z);
            $("#acceleration").html("Acceleration along X: " + acceleration.x + "<br>Acceleration along Y: " + acceleration.y + "<br>Acceleration along Z: " + acceleration.z);
            if(rotation){
    //                        $("#rotation").html("Rotation along alpha: " + rotation.alpha + "<br>Rotation along beta: " + rotation.beta + "<br>Rotation along gamma: " + rotation.gamma);
                $("#rotation").html("Rotation along alpha: " + rotation.alpha + "<br>Rotation along beta: " + rotation.beta + "<br>Rotation along gamma: " + rotation.gamma);
            }
            if(gravity){
                $("#gravity").html("Gravity along X: " + gravity.x + "<br>Gravity along Y: " + gravity.y + "<br>Gravity along Z: " + gravity.z);
            }
            if(interval){
                $("#interval").html("Interval: " + interval);
            }
            motionData = {acceleration: acceleration, rotation: rotation, gravity: gravity, interval: interval};
            sendMotion(motionData);
            latestEvent = null;

        }catch(e){
            $("#debug").append("error accessing motion event: "+e);
        }
    }
}

function sendMotion(event){
    let msg = {address : "/devmotion",
        data: event}; 

    globalThis.wcmDebug?.("sending motion", event);
    ws.send(JSON.stringify(msg));
}

function startMotionInteraction(){
    $("#debug").append("starting listening to motion");


    if (typeof DeviceMotionEvent.requestPermission === 'function') {
        DeviceMotionEvent.requestPermission()
            .then(response => {
                if (response === 'granted') {
                    // Start listening to motion events
                    startListeningToMotion();
                } else {
                    collectingMotion = false;
                    $("#debug").append("Permission denied for DeviceMotion.");
                    globalThis.wcmDebug?.("Permission denied for DeviceMotion.");
                }
            })
            .catch(function(e){
                $("#debug").append("error requesting permission for DeviceMotion: "+e);
            });
    } else {
        // Fallback for browsers that do not require permission
        startListeningToMotion();
    }


    function startListeningToMotion() {
        $("#debug").append("starting listening to motion");
        try{
            window.addEventListener('devicemotion', function(event) {
                globalThis.wcmDebug?.("motion event");
                latestEvent = event;
            }, false);
            collectingMotion = true;
        }catch(e){
            $("#debug").append("error starting listening to motion: "+e);
        }
    }    
}
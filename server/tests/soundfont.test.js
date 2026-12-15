const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { readVoiceList } = require("../modules/soundfont.module");

const fs = require("node:fs");
const { createHash } = require("node:crypto");
const font = ["GeneralUserGS/GeneralUserGS.sf2", "GeneralUserGS.sf2"]
    .map(file => path.join(__dirname, "../soundfonts", file)).find(file => fs.existsSync(file));
// The exact ordered preset list from GeneralUserGS.sf2.voicelist.json.
function checkVoices(voices) {
    assert.equal(voices.length, 269);
    assert.equal(createHash("sha256").update(JSON.stringify(voices)).digest("hex"),
        "dd26c9d9d501c12776f3b94f28539704bf4fc695d6f3cb3d7139b3ef74c4c37a");
}

test("GeneralUserGS matches the existing web voice list in file order", async () => {
    const voices = await readVoiceList(font);
    checkVoices(voices);
});

test("rejects a voice list passed in place of a soundfont", async () => {
    await assert.rejects(readVoiceList(path.join(__dirname, "../soundfonts/all_file_voices.json")), /Expected a RIFF SoundFont/);
});

test("getVoiceList sends the configured SF2 presets over the websocket", async () => {
    const Orchestra = require("../modules/orchestra.module");
    const WebsocketRouter = require("../modules/router.websocketrouter.module");
    const orchestra = new Orchestra({});
    orchestra.soundfontFile = font;
    let receive;
    const response = new Promise(resolve => {
        const socket = {
            setMessageReceivedCallback(handler) { receive = handler; },
            sendMessage(address, data) { resolve({ address, data }); }
        };
        new WebsocketRouter({ socket, orchestra }).attach();
    });
    receive({ address: "getVoiceList" });
    const result = await response;
    assert.equal(result.address, "voiceList");
    checkVoices(result.data);
    assert.equal(orchestra.voiceListReady, true);
});

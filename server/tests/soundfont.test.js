const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { readVoiceList } = require("../modules/soundfont.module");

const font = path.join(__dirname, "../soundfonts/GeneralUserGS/GeneralUserGS.sf2");

test("GeneralUserGS matches the existing web voice list in file order", async () => {
    const voices = await readVoiceList(font);
    assert.deepEqual(voices, require(font + ".voicelist.json"));
});

test("rejects a voice list passed in place of a soundfont", async () => {
    await assert.rejects(readVoiceList(font + ".voicelist.json"), /Expected a RIFF SoundFont/);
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
    assert.deepEqual(await response, {
        address: "voiceList",
        data: require(font + ".voicelist.json")
    });
    assert.equal(orchestra.voiceListReady, true);
});

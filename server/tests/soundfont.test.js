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

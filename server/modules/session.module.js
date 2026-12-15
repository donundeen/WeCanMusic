// The session stores pointers to the edited files, never copies of their contents.
async function restoreSession({ persistence, performance, defaultScore, defaultBpm }) {
    const { score, transport, orchestra } = performance;
    const saved = persistence.getJSON("session") || {};
    const validBpm = value => Number.isFinite(value) && value > 0 && value <= 999;

    // Restore everything before enabling writes, so startup defaults cannot replace
    // the previous session while its files are still being read.
    await score.enqueue(async () => {
        let loaded;
        if (typeof saved.performanceName === "string" && saved.performanceName) {
            try {
                loaded = await performance.prepare(saved.performanceName);
            } catch (error) {
                console.warn("Could not reopen performance", saved.performanceName, error.message);
            }
        }

        if (loaded) {
            await performance.activate(saved.performanceName, loaded);
        }
        const wanted = typeof saved.scoreName === "string" && saved.scoreName;
        if (wanted && wanted !== score.scoreFilename && wanted !== performance.missingScore) {
            try {
                await score.applyAction("loadScore", wanted);
                performance.missingScore = null;
            } catch (error) {
                console.warn("Could not reopen score", wanted, error.message);
            }
        }
        if (!loaded && !score.scoreFilename) {
            await score.applyAction("startup", defaultScore);
        }
        const bpm = validBpm(saved.bpm) ? saved.bpm : loaded?.data.transport.bpm ?? defaultBpm;
        transport.updateBpm(score.bpm ?? bpm);
        orchestra.bpm = transport.bpm;
    });

    let previous;
    function remember() {
        const state = {
            scoreName: score.scoreFilename || null,
            performanceName: performance.performanceFile,
            bpm: transport.bpm
        };
        const serialized = JSON.stringify(state);
        if (serialized === previous) return;
        if (persistence.saveJSON("session", state)) previous = serialized;
        else console.warn("Could not save the conductor session.");
    }
    score.onSelectionChanged = remember;
    performance.onSelectionChanged = remember;
    transport.onBpmChanged = remember;
    remember();
}

module.exports = restoreSession;

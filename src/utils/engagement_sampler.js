const SERVER_STATUS_URL = 'https://api.nerfofficial.org/api/server-status';
const SAMPLE_INTERVAL_MS = 30 * 60 * 1000;

async function collectSample(db) {
    const response = await fetch(SERVER_STATUS_URL, {
        signal: AbortSignal.timeout(15_000)
    });
    if (!response.ok) {
        throw new Error(`Server status endpoint returned HTTP ${response.status}`);
    }

    const payload = await response.json();
    if (!Number.isInteger(payload.currentPlayers) || payload.currentPlayers < 0) {
        throw new Error('Server status endpoint returned an invalid currentPlayers value');
    }

    await db.saveEngagementSample(payload.currentPlayers, new Date().toISOString());
}

function startEngagementSampling(db) {
    let sampleInProgress = false;
    const poll = async () => {
        if (sampleInProgress) return;
        sampleInProgress = true;
        try {
            await collectSample(db);
            console.log('[Engagement] Server population sample saved.');
        } catch (error) {
            console.error('[Engagement] Could not collect server population sample:', error);
        } finally {
            sampleInProgress = false;
        }
    };

    void poll();
    return setInterval(poll, SAMPLE_INTERVAL_MS);
}

module.exports = { startEngagementSampling };

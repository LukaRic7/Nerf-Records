const path = require('node:path');
const DatabaseManager = require('./utils/database.js');
const NerfApi = require('./utils/nerf_api.js');

async function start() {
    const db = new DatabaseManager(path.join(__dirname, '../data/database.db'));
    await db.init();
    NerfApi.startScheduledRefresh(db);
    console.log('[App] Database refresh service started.');
}

start().catch(error => {
    console.error('[App] Could not start database refresh service:', error);
    process.exitCode = 1;
});

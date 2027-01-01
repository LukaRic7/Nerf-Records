const API_BASE_URL = 'https://api.nerfofficial.org/';
const LEADERBOARD_LIMIT = 500;
const REFRESH_INTERVAL_MS = 3 * 60 * 60 * 1000;

const SOURCES = [
    { key: 'kills', path: `api/leaderboards/kills/?type=all_time&limit=${LEADERBOARD_LIMIT}` },
    { key: 'nesting', path: `api/leaderboards/nesting/?type=all_time&limit=${LEADERBOARD_LIMIT}` },
    { key: 'playtime', path: `api/leaderboards/playtime?type=all_time&limit=${LEADERBOARD_LIMIT}` },
    { key: 'monthly_kills', path: `api/leaderboards/kills?type=monthly&limit=${LEADERBOARD_LIMIT}` },
    { key: 'weekly_nesting', path: `api/leaderboards/nesting?type=weekly&limit=${LEADERBOARD_LIMIT}` },
    { key: 'weekly_playtime', path: `api/leaderboards/playtime?type=weekly&limit=${LEADERBOARD_LIMIT}` },
    { key: 'meat', path: `api/leaderboards/meat?limit=${LEADERBOARD_LIMIT}` },
    { key: 'bones', path: `api/leaderboards/bones?limit=${LEADERBOARD_LIMIT}` }
];
const STEAM_NAME_SOURCE_PRIORITY = new Map([
    ['kills', 0],
    ['monthly_kills', 1]
]);

let refreshInProgress = null;

function normalizeId(value) {
    if (value === null || value === undefined) return null;
    const id = String(value).trim();
    return !id || ['none', 'null', 'undefined'].includes(id.toLowerCase()) ? null : id;
}

function getDiscordIdFromAvatar(avatarUrl) {
    if (typeof avatarUrl !== 'string') return null;
    return avatarUrl.match(/\/avatars\/(\d+)\//)?.[1] ?? null;
}

async function fetchLeaderboard(source) {
    const response = await fetch(new URL(source.path, API_BASE_URL), { signal: AbortSignal.timeout(600_000) });
    if (!response.ok) {
        throw new Error(`${source.key} leaderboard returned HTTP ${response.status}`);
    }

    const payload = await response.json();
    if (payload.success !== true || !Array.isArray(payload.leaderboard)) {
        throw new Error(`${source.key} leaderboard returned an invalid response`);
    }

    return payload.leaderboard;
}

async function fetchPopulationCounts() {
    const response = await fetch(
        new URL('api/population-control?server=eu', API_BASE_URL),
        { signal: AbortSignal.timeout(15_000) }
    );
    if (!response.ok) {
        throw new Error(`Population endpoint returned HTTP ${response.status}`);
    }

    const payload = await response.json();
    if (!Array.isArray(payload.populations)) {
        throw new Error('Population endpoint returned an invalid response');
    }

    return new Map(payload.populations.map(population => [
        population.species,
        numericValue(population.count, `${population.species} population`)
    ]));
}

function numericValue(value, label) {
    const number = Number(value);
    if (!Number.isFinite(number) || number < 0) {
        throw new Error(`Invalid ${label} value from Nerf API`);
    }

    return Math.round(number);
}

function floatValue(value, label) {
    if (value === null || value === undefined || value === '') return null;
    const number = Number(value);
    if (!Number.isFinite(number) || number < 0) {
        throw new Error(`Invalid ${label} value from Nerf API`);
    }

    return Math.round(number * 100) / 100;
}

async function refreshLeaderboards(db, sources) {
    const results = await Promise.allSettled(sources.map(async source => ({
        source, rows: await fetchLeaderboard(source)
    })));

    const successful = [];
    const failedSources = [];
    for (let index = 0; index < results.length; index++) {
        const result = results[index];
        if (result.status === 'fulfilled') {
            successful.push(result.value);
        } else {
            failedSources.push(sources[index].key);
            console.error(`[Nerf API] Could not refresh ${sources[index].key}:`, result.reason);
        }
    }

    if (successful.length === 0) {
        await db.markLeaderboardSourcesStale(failedSources);
        throw new Error('No Nerf leaderboard endpoint could be refreshed');
    }

    const discordPlayers = new Map();
    for (const { source, rows } of successful) {
        if (source.key === 'kills' || source.key === 'monthly_kills') continue;
        for (const row of rows) {
            const discordName = row.playerName;
            const discordId = normalizeId(row.discordId)
                || getDiscordIdFromAvatar(row.discordAvatar);
            if (!discordId || !discordName) continue;
            const player = discordPlayers.get(discordId) ?? {};
            player.discord_id = discordId;
            player.discord_name = discordName;
            player.discord_avatar_url = row.discordAvatar ?? player.discord_avatar_url ?? null;
            discordPlayers.set(discordId, player);
        }
    }

    const players = new Map();
    const leaderboard = new Map();
    const steamIdByDiscordId = new Map();
    const steamNameSourcePriority = new Map();
    const invalidSources = new Set();
    for (const { source, rows } of successful) {
        for (let rowIndex = 0; rowIndex < rows.length; rowIndex++) {
            const row = rows[rowIndex];
            if (source.key === 'meat' || source.key === 'bones') continue;
            const playerName = row?.playerName;
            const steamId = normalizeId(row?.steamId);
            if (!steamId || typeof playerName !== 'string' || !playerName.trim()) {
                invalidSources.add(source.key);
                console.error(
                    `[Nerf API] Skipping ${source.key} leaderboard row `
                    + `${row?.rank ?? rowIndex + 1} without a player ID or name`
                );
                continue;
            }

            const avatarUrl = row.discordAvatar ?? null;
            const discordId = normalizeId(row.discordId) || getDiscordIdFromAvatar(avatarUrl);
            const discord = discordId ? discordPlayers.get(discordId) : null;
            const player = players.get(steamId) ?? { steam_id: steamId };
            const sourcePriority = STEAM_NAME_SOURCE_PRIORITY.get(source.key);
            const existingPriority = steamNameSourcePriority.get(steamId);
            if (sourcePriority !== undefined &&
                (existingPriority === undefined || sourcePriority < existingPriority)) {
                player.steam_name = playerName;
                steamNameSourcePriority.set(steamId, sourcePriority);
            }
            player.discord_id = discordId ?? player.discord_id ?? null;
            player.discord_name = discord?.discord_name ?? player.discord_name ?? null;
            player.discord_avatar_url = avatarUrl ?? discord?.discord_avatar_url ?? player.discord_avatar_url ?? null;
            players.set(steamId, player);
            if (player.discord_id) steamIdByDiscordId.set(player.discord_id, steamId);

            const entry = leaderboard.get(steamId) ?? { steam_id: steamId };
            if (player.discord_id) entry.discord_id = player.discord_id;
            entry.updated_at = new Date().toISOString();
            switch (source.key) {
                case 'kills':
                    entry.kills = numericValue(row.kills, 'kills');
                    entry.kd_ratio = floatValue(row.kdRatio, 'kills K/D ratio');
                    entry.deaths = numericValue(row.deaths, 'deaths');
                    entry.favorite_dino = row.favoriteDino ?? null;
                    entry.kills_rank = numericValue(row.rank, 'kills rank');
                    break;
                case 'nesting':
                    entry.babies = numericValue(row.babies, 'babies');
                    entry.nest_points = numericValue(row.points, 'nest points');
                    entry.most_nested_dino = row.mostNestedDino ?? null;
                    entry.most_nested_count = numericValue(row.mostNestedCount ?? 0, 'most nested count');
                    entry.nesting_rank = numericValue(row.rank, 'nesting rank');
                    break;
                case 'playtime':
                    entry.playtime_minutes = numericValue(row.totalMinutes, 'playtime');
                    entry.playtime_rank = numericValue(row.rank, 'playtime rank');
                    break;
                case 'monthly_kills':
                    entry.monthly_updated_at = new Date().toISOString();
                    entry.monthly_kills_updated_at = new Date().toISOString();
                    entry.monthly_kills = numericValue(row.kills, 'monthly kills');
                    entry.monthly_kd_ratio = floatValue(row.kdRatio, 'monthly kills K/D ratio');
                    entry.monthly_deaths = numericValue(row.deaths, 'monthly deaths');
                    entry.monthly_favorite_dino = row.favoriteDino ?? null;
                    entry.monthly_kills_rank = numericValue(row.rank, 'monthly kills rank');
                    break;
                case 'weekly_nesting':
                    entry.weekly_updated_at = new Date().toISOString();
                    entry.weekly_nesting_updated_at = new Date().toISOString();
                    entry.weekly_babies = numericValue(row.babies, 'weekly babies');
                    entry.weekly_nest_points = numericValue(row.points, 'weekly nest points');
                    entry.weekly_most_nested_dino = row.mostNestedDino ?? null;
                    entry.weekly_most_nested_count = numericValue(
                        row.mostNestedCount ?? 0, 'weekly most nested count'
                    );
                    entry.weekly_nesting_rank = numericValue(row.rank, 'weekly nesting rank');
                    break;
                case 'weekly_playtime':
                    entry.weekly_updated_at = new Date().toISOString();
                    entry.weekly_playtime_updated_at = new Date().toISOString();
                    entry.weekly_playtime_minutes = numericValue(row.totalMinutes, 'weekly playtime');
                    entry.weekly_playtime_rank = numericValue(row.rank, 'weekly playtime rank');
                    break;
            }
            leaderboard.set(steamId, entry);
        }
    }

    const unmatchedDiscordIds = [...discordPlayers.keys()].filter(discordId => !steamIdByDiscordId.has(discordId));
    const existingPlayers = await db.getPlayersByDiscordIds(unmatchedDiscordIds);
    for (const player of existingPlayers) {
        players.set(player.steam_id, player);
        steamIdByDiscordId.set(player.discord_id, player.steam_id);
        leaderboard.set(player.steam_id, { steam_id: player.steam_id, discord_id: player.discord_id });
    }

    const playersWithoutSteamNames = [...players.values()].filter(player => !player.steam_name);
    if (playersWithoutSteamNames.length > 0) {
        const existingSteamPlayers = await db.getPlayersBySteamIds(
            playersWithoutSteamNames.map(player => player.steam_id)
        );
        for (const existingPlayer of existingSteamPlayers) {
            const player = players.get(existingPlayer.steam_id);
            player.steam_name = existingPlayer.steam_name;
            player.discord_id = player.discord_id ?? existingPlayer.discord_id;
            player.discord_name = player.discord_name ?? existingPlayer.discord_name;
            player.discord_avatar_url = player.discord_avatar_url ?? existingPlayer.discord_avatar_url;
        }
    }

    const validSteamIds = new Set();
    for (const [steamId, player] of players) {
        if (player.steam_name) {
            validSteamIds.add(steamId);
        } else {
            console.warn(
                `[Nerf API] Skipping leaderboard data for ${steamId}: no Steam name is available.`
            );
            players.delete(steamId);
            leaderboard.delete(steamId);
        }
    }

    for (const { source, rows } of successful) {
        if (source.key !== 'meat' && source.key !== 'bones') continue;
        for (const row of rows) {
            const discordId = normalizeId(row.discordId);
            const steamId = steamIdByDiscordId.get(discordId);
            if (!steamId || !validSteamIds.has(steamId)) continue;

            const entry = leaderboard.get(steamId);
            if (source.key === 'meat') {
                entry.meat = numericValue(row.meat, 'meat');
                entry.meat_rank = numericValue(row.rank, 'meat rank');
            } else {
                entry.bones = numericValue(row.bones, 'bones');
                entry.bones_rank = numericValue(row.rank, 'bones rank');
            }
        }
    }

    const updatedSources = successful
        .map(({ source }) => source.key)
        .filter(source => !invalidSources.has(source));
    for (const source of invalidSources) {
        if (!failedSources.includes(source)) failedSources.push(source);
    }
    const playerRows = [...players.values()];
    const leaderboardRows = [...leaderboard.values()];
    await db.upsertLeaderboardSnapshot(playerRows, leaderboardRows, updatedSources);
    await db.markLeaderboardSourcesStale(failedSources);
    console.log(`[Nerf API] Refreshed ${updatedSources.join(', ')}; upserted ${playerRows.length} players.`);
    return { updatedSources, failedSources, playerCount: playerRows.length };
}

/**
 * Refresh stale API data. The first load is awaited so commands don't run against an empty DB;
 * subsequent stale refreshes run in the background while commands use the existing snapshot.
 */
async function refreshIfStale(db) {
    const metadata = await db.getMetadata();
    const staleSources = SOURCES.filter(source => {
        const updatedAt = metadata[`${source.key}_updated_at`];
        return !updatedAt || Date.now() - Date.parse(updatedAt) >= REFRESH_INTERVAL_MS;
    });
    
    if (staleSources.length === 0) return;
    if (refreshInProgress) {
        if (!metadata.leaderboard_updated_at) await refreshInProgress;
        return;
    }

    const refresh = refreshLeaderboards(db, SOURCES);
    refreshInProgress = refresh;
    if (!metadata.leaderboard_updated_at) {
        try {
            await refresh;
        } finally {
            refreshInProgress = null;
        }
        return;
    }

    refresh.catch(error => console.error('[Nerf API] Background refresh failed:', error))
        .finally(() => {
            refreshInProgress = null;
        });
}

async function refreshDatabase(db, sourceKey) {
    if (refreshInProgress) {
        try {
            await refreshInProgress;
        } catch (error) {
            console.error('[Nerf API] Refresh already in progress failed before manual retry:', error);
        }
    }

    const sources = sourceKey
        ? SOURCES.filter(source => source.key === sourceKey)
        : SOURCES;
    if (sourceKey && sources.length === 0) {
        throw new Error(`Invalid leaderboard source: ${sourceKey}`);
    }

    const refresh = refreshLeaderboards(db, sources);
    refreshInProgress = refresh;
    try {
        return await refresh;
    } finally {
        if (refreshInProgress === refresh) refreshInProgress = null;
    }
}

function startScheduledRefresh(db) {
    const refresh = () => {
        if (refreshInProgress) return;
        refreshDatabase(db).catch(error => {
            console.error('[Nerf API] Scheduled refresh failed:', error);
        });
    };

    const scheduleNextRefresh = () => {
        const delay = REFRESH_INTERVAL_MS - (Date.now() % REFRESH_INTERVAL_MS);
        setTimeout(() => {
            scheduleNextRefresh();
            refresh();
        }, delay);
    };

    refresh();
    scheduleNextRefresh();
}

module.exports = {
    getDiscordIdFromAvatar,
    fetchPopulationCounts,
    refreshIfStale,
    refreshDatabase,
    startScheduledRefresh
};
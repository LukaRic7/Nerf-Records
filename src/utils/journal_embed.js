const { EmbedBuilder } = require('discord.js');
const { addDatabaseFooter } = require('./database_footer.js');

function formatTimestamp(timestamp) {
    const date = new Date(timestamp);
    if (Number.isNaN(date.getTime())) {
        throw new Error(`Invalid timestamp: ${timestamp}`);
    }

    const pad = value => String(value).padStart(2, '0');
    return `${pad(date.getUTCDate())}/${pad(date.getUTCMonth() + 1)}/`
        + `${String(date.getUTCFullYear()).slice(-2)} ${pad(date.getUTCHours())}h`;
}

function cleanInline(value) {
    return String(value ?? '').replace(/[\r\n`<>]/g, ' ').trim();
}

function formatNumber(value) {
    return Number(value ?? 0).toLocaleString('en-US');
}

function rankValue(rank, value, suffix, kdRatio, stale) {
    const staleMarker = stale ? ' ?' : '';
    if (rank === null || rank === undefined) return `**#-** → Not ranked${staleMarker}`;
    const ratioText = kdRatio !== null && kdRatio !== undefined
        ? ` (${Number(kdRatio).toFixed(2)} kdr)`
        : '';
    return `**#${formatNumber(rank)}** → ${formatNumber(value)} ${suffix}${ratioText}${staleMarker}`;
}

async function createJournalEmbed(db, player, identifier) {
    const displayName = player?.steam_name ?? identifier;
    const [leaderboard, notes] = await Promise.all([
        player ? db.getLeaderboardEntry(player.steam_id) : null,
        db.getNotesForPlayer(player, displayName)
    ]);

    const noteLines = notes.map(note => {
        const sentiment = note.is_good ? '+' : '-';
        const author = cleanInline(note.author_name || note.from_discord_id);
        const text = cleanInline(note.note);
        return `${sentiment} [${formatTimestamp(note.created_at)}] <${author}> ${text}`;
    });
    if (noteLines.length === 0) noteLines.push('(No notes yet)');

    const maxNotesLength = 3500;
    let displayedLines = [...noteLines];
    let notesText = displayedLines.join('\n');
    while (notesText.length > maxNotesLength && displayedLines.length > 1) {
        displayedLines.pop();
        notesText = displayedLines.join('\n');
    }
    const omittedCount = Math.max(0, notes.length - displayedLines.length);
    if (omittedCount > 0) {
        notesText += `\n... ${omittedCount} older notes omitted`;
    }

    const discordId = player?.discord_id ?? 'N/A';
    const noteCountText = omittedCount > 0
        ? ` · showing ${displayedLines.length} of ${notes.length} notes`
        : '';
    const embed = new EmbedBuilder()
        .setColor(0x00ff00)
        .setAuthor({
            name: `${displayName}${leaderboard?.kills_stale ? '?' : ''}`
                + `${player?.discord_name ? ` / ${player.discord_name}` : ''}`,
            ...(player?.discord_avatar_url ? { iconURL: player.discord_avatar_url } : {})
        })
        .setDescription(
            `-# SID: ${player?.steam_id ?? 'N/A'} / DID: ${discordId}${noteCountText}\n`
            + `\`\`\`diff\n${notesText}\n\`\`\``
        )
        .setTimestamp(new Date())
        .addFields(
            {
                name: '🔪  All-time Kills',
                value: rankValue(
                    leaderboard?.kills_rank, leaderboard?.kills, 'Kills',
                    leaderboard?.kd_ratio, leaderboard?.kills_stale
                ),
                inline: true
            },
            {
                name: '🪹  All-time Nests',
                value: rankValue(
                    leaderboard?.nesting_rank, leaderboard?.babies, 'Babies',
                    null, leaderboard?.nesting_stale
                ),
                inline: true
            },
            {
                name: '⏱️ All-time Playtime',
                value: rankValue(
                    leaderboard?.playtime_rank,
                    leaderboard ? Math.floor(leaderboard.playtime_minutes / 60) : 0,
                    'Hours',
                    null,
                    leaderboard?.playtime_stale
                ),
                inline: true
            },
            {
                name: '🔪  Monthly Kills',
                value: rankValue(
                    leaderboard?.monthly_kills_rank, leaderboard?.monthly_kills, 'Kills',
                    leaderboard?.monthly_kd_ratio, leaderboard?.monthly_kills_stale
                ),
                inline: true
            },
            {
                name: '🪹  Weekly Nests',
                value: rankValue(
                    leaderboard?.weekly_nesting_rank, leaderboard?.weekly_babies, 'Babies',
                    null, leaderboard?.weekly_nesting_stale
                ),
                inline: true
            },
            {
                name: '⏱️ Weekly Playtime',
                value: rankValue(
                    leaderboard?.weekly_playtime_rank,
                    leaderboard ? Math.floor(leaderboard.weekly_playtime_minutes / 60) : 0,
                    'Hours',
                    null,
                    leaderboard?.weekly_playtime_stale
                ),
                inline: true
            },
            {
                name: '🥩 Meat',
                value: rankValue(
                    leaderboard?.meat_rank, leaderboard?.meat, 'Meat',
                    null, leaderboard?.meat_stale
                ),
                inline: true
            },
            {
                name: '🦴 Bones',
                value: rankValue(
                    leaderboard?.bones_rank, leaderboard?.bones, 'Bones',
                    null, leaderboard?.bones_stale
                ),
                inline: true
            }
        );

    if (!player) {
        embed.setColor(0xffa500).setTitle('Player not found in the Nerf database');
    }
    return addDatabaseFooter(embed, db);
}

module.exports = { createJournalEmbed, formatTimestamp };
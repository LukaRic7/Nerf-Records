const {
    SlashCommandBuilder,
    InteractionContextType,
    EmbedBuilder
} = require('discord.js');
const { addDatabaseFooter } = require('../utils/database_footer.js');

function formatNumber(value) {
    return Number(value ?? 0).toLocaleString('en-US');
}

function formatDuration(totalMinutes) {
    let remainingMinutes = Number(totalMinutes ?? 0);
    const days = Math.floor(remainingMinutes / 1440);
    remainingMinutes %= 1440;
    const hours = Math.floor(remainingMinutes / 60);
    remainingMinutes %= 60;

    const parts = [];
    if (days) parts.push(`${formatNumber(days)}d`);
    if (hours) parts.push(`${hours}h`);
    if (remainingMinutes || parts.length === 0) parts.push(`${remainingMinutes}m`);
    return parts.join(' ');
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName('dbstats')
        .setDescription('Show database, note, and leaderboard statistics.')
        .setContexts(
            InteractionContextType.BotDM,
            InteractionContextType.PrivateChannel
        ),

    async execute(interaction) {
        await interaction.deferReply();
        const db = interaction.client.db;
        const [stats, leaderboards] = await Promise.all([
            db.getNoteStats(),
            db.getLeaderboardStats()
        ]);
        const leaderboardFields = [
            {
                name: 'All-time Kills',
                value: `Pool size: ${formatNumber(leaderboards.all_time_kills_pool_size)} players`
                    + `\nTotal kills: ${formatNumber(leaderboards.all_time_kills_total)}`
                    + `\nTotal deaths: ${formatNumber(leaderboards.all_time_deaths_total)}`,
                inline: true
            },
            {
                name: 'All-time Nesting',
                value: `Pool size: ${formatNumber(leaderboards.all_time_nesting_pool_size)} players`
                    + `\nTotal babies: ${formatNumber(leaderboards.all_time_babies_total)}`
                    + `\nTotal points: ${formatNumber(leaderboards.all_time_nest_points_total)}`
                    + `\nMost-nested counts: ${formatNumber(leaderboards.all_time_most_nested_count_total)}`,
                inline: true
            },
            {
                name: 'All-time Playtime',
                value: `Pool size: ${formatNumber(leaderboards.all_time_playtime_pool_size)} players`
                    + `\nTotal playtime: ${formatDuration(leaderboards.all_time_playtime_minutes_total)}`
                    + ` (${formatNumber(leaderboards.all_time_playtime_minutes_total)} minutes)`,
                inline: true
            },
            {
                name: 'Monthly Kills',
                value: `Pool size: ${formatNumber(leaderboards.monthly_kills_pool_size)} players`
                    + `\nTotal kills: ${formatNumber(leaderboards.monthly_kills_total)}`
                    + `\nTotal deaths: ${formatNumber(leaderboards.monthly_deaths_total)}`,
                inline: true
            },
            {
                name: 'Weekly Nesting',
                value: `Pool size: ${formatNumber(leaderboards.weekly_nesting_pool_size)} players`
                    + `\nTotal babies: ${formatNumber(leaderboards.weekly_babies_total)}`
                    + `\nTotal points: ${formatNumber(leaderboards.weekly_nest_points_total)}`
                    + `\nMost-nested counts: ${formatNumber(leaderboards.weekly_most_nested_count_total)}`,
                inline: true
            },
            {
                name: 'Weekly Playtime',
                value: `Pool size: ${formatNumber(leaderboards.weekly_playtime_pool_size)} players`
                    + `\nTotal playtime: ${formatDuration(leaderboards.weekly_playtime_minutes_total)}`
                    + ` (${formatNumber(leaderboards.weekly_playtime_minutes_total)} minutes)`,
                inline: true
            },
            {
                name: 'Meat',
                value: `Pool size: ${formatNumber(leaderboards.meat_pool_size)} players`
                    + `\nTotal meat: ${formatNumber(leaderboards.meat_total)}`,
                inline: true
            },
            {
                name: 'Bones',
                value: `Pool size: ${formatNumber(leaderboards.bones_pool_size)} players`
                    + `\nTotal bones: ${formatNumber(leaderboards.bones_total)}`,
                inline: true
            }
        ];
        const embed = new EmbedBuilder()
            .setColor(0x3498db)
            .setTitle('Database statistics')
            .addFields(
                {
                    name: 'Total notes',
                    value: formatNumber(stats.total_note_count),
                    inline: true
                },
                {
                    name: 'Positive notes',
                    value: formatNumber(stats.positive_note_count),
                    inline: true
                },
                {
                    name: 'Negative notes',
                    value: formatNumber(stats.negative_note_count),
                    inline: true
                },
                {
                    name: 'Players with notes',
                    value: formatNumber(stats.players_with_notes),
                    inline: false
                },
                ...leaderboardFields
            );

        await interaction.editReply({
            embeds: [await addDatabaseFooter(embed, db)]
        });
    }
};

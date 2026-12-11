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

    const years = Math.floor(remainingMinutes / 525600);
    remainingMinutes %= 525600;

    const months = Math.floor(remainingMinutes / 43200);
    remainingMinutes %= 43200;

    const days = Math.floor(remainingMinutes / 1440);
    remainingMinutes %= 1440;

    const hours = Math.floor(remainingMinutes / 60);
    remainingMinutes %= 60;

    const parts = [];
    if (years) parts.push(`${formatNumber(years)}y`);
    if (months) parts.push(`${formatNumber(months)}mo`);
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
            InteractionContextType.PrivateChannel,
            InteractionContextType.Guild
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
                name: ':knife: All-time Kills',
                value: `**Pool size:** ${formatNumber(leaderboards.all_time_kills_pool_size)} players`
                    + `\n**Total kills:** ${formatNumber(leaderboards.all_time_kills_total)}`
                    + `\n**Total deaths:** ${formatNumber(leaderboards.all_time_deaths_total)}`,
                inline: true
            },
            {
                name: ':empty_nest: All-time Nesting',
                value: `**Pool size:** ${formatNumber(leaderboards.all_time_nesting_pool_size)} players`
                    + `\n**Total babies:** ${formatNumber(leaderboards.all_time_babies_total)}`
                    + `\n**Total points:** ${formatNumber(leaderboards.all_time_nest_points_total)}`
                    + `\n**Most-nested:** ${formatNumber(leaderboards.all_time_most_nested_count_total)}`,
                inline: true
            },
            {
                name: ':stopwatch: All-time Playtime',
                value: `**Pool size:** ${formatNumber(leaderboards.all_time_playtime_pool_size)} players`
                    + `\n**Total playtime:** ${formatDuration(leaderboards.all_time_playtime_minutes_total)}`,
                inline: true
            },
            {
                name: ':knife: Monthly Kills',
                value: `**Pool size:** ${formatNumber(leaderboards.monthly_kills_pool_size)} players`
                    + `\n**Total kills:** ${formatNumber(leaderboards.monthly_kills_total)}`
                    + `\n**Total deaths:** ${formatNumber(leaderboards.monthly_deaths_total)}`,
                inline: true
            },
            {
                name: ':empty_nest: Weekly Nesting',
                value: `**Pool size:** ${formatNumber(leaderboards.weekly_nesting_pool_size)} players`
                    + `\n**Total babies:** ${formatNumber(leaderboards.weekly_babies_total)}`
                    + `\n**Total points:** ${formatNumber(leaderboards.weekly_nest_points_total)}`
                    + `\n**Most-nested:** ${formatNumber(leaderboards.weekly_most_nested_count_total)}`,
                inline: true
            },
            {
                name: ':stopwatch: Weekly Playtime',
                value: `**Pool size:** ${formatNumber(leaderboards.weekly_playtime_pool_size)} players`
                    + `\n**Total playtime:** ${formatDuration(leaderboards.weekly_playtime_minutes_total)}`,
                inline: true
            },
            {
                name: ':cut_of_meat: Meat',
                value: `**Pool size:** ${formatNumber(leaderboards.meat_pool_size)} players`
                    + `\n**Total meat:** ${formatNumber(leaderboards.meat_total)}`,
                inline: true
            },
            {
                name: ':bone: Bones',
                value: `**Pool size:** ${formatNumber(leaderboards.bones_pool_size)} players`
                    + `\n**Total bones:** ${formatNumber(leaderboards.bones_total)}`,
                inline: true
            }
        ];
        const embed = new EmbedBuilder()
            .setColor(0x3498db)
            .setTitle('Database statistics')
            .addFields(
                {
                    name: ':pencil: Total notes',
                    value: formatNumber(stats.total_note_count),
                    inline: true
                },
                {
                    name: ':bust_in_silhouette: Players with notes',
                    value: formatNumber(stats.players_with_notes),
                    inline: true
                },
                {
                    name: ':inbox_tray: / :outbox_tray: notes',
                    value: `${formatNumber(stats.positive_note_count)} / ${formatNumber(stats.negative_note_count)}`,
                    inline: true
                },
                ...leaderboardFields
            );

        await interaction.editReply({
            embeds: [await addDatabaseFooter(embed, db)]
        });
    }
};

const {
    SlashCommandBuilder,
    InteractionContextType,
    EmbedBuilder,
    MessageFlags
} = require('discord.js');
const NerfApi = require('../utils/nerf_api.js');
const { addDatabaseFooter } = require('../utils/database_footer.js');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('refreshdb')
        .setDescription('Refresh the Nerf leaderboard database. Requires special permission.')
        .addStringOption(option => option
            .setName('leaderboard')
            .setDescription('Leaderboard to refresh. Omit to refresh every leaderboard.')
            .setRequired(false)
            .addChoices(
                { name: 'All-time Kills', value: 'kills' },
                { name: 'All-time Nests', value: 'nesting' },
                { name: 'All-time Playtime', value: 'playtime' },
                { name: 'Monthly Kills', value: 'monthly_kills' },
                { name: 'Weekly Nests', value: 'weekly_nesting' },
                { name: 'Weekly Playtime', value: 'weekly_playtime' },
                { name: 'Meat', value: 'meat' },
                { name: 'Bones', value: 'bones' }
            )
        )
        .setContexts(
            InteractionContextType.BotDM,
            InteractionContextType.PrivateChannel,
            InteractionContextType.Guild
        ),

    async execute(interaction) {
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        const db = interaction.client.db;
        const leaderboard = interaction.options.getString('leaderboard');
        const description = leaderboard
            ? `Fetching the ${leaderboard.replaceAll('_', ' ')} leaderboard source.`
            : 'Fetching all Nerf leaderboard sources.';
        await interaction.editReply({
            embeds: [
                await addDatabaseFooter(
                    new EmbedBuilder()
                        .setColor(0x3498db)
                        .setTitle('Database refresh started')
                        .setDescription(description),
                    db
                )
            ]
        });

        const result = await NerfApi.refreshDatabase(db, leaderboard);
        const embed = new EmbedBuilder()
            .setColor(result.failedSources.length ? 0xffa500 : 0x00ff00)
            .setTitle(result.failedSources.length ? 'Database refreshed with errors' : 'Database refreshed')
            .setDescription([
                `Updated: ${result.updatedSources.join(', ') || 'none'}`,
                `Players upserted: ${result.playerCount}`,
                ...(result.failedSources.length
                    ? [`Failed (will retry on a later command): ${result.failedSources.join(', ')}`]
                    : [])
            ].join('\n'));
        await interaction.editReply({
            embeds: [await addDatabaseFooter(embed, db)]
        });
    }
};

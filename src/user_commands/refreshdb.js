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
        .setDescription('Refresh the Nerf leaderboard database. Requires special permission!')
        .setContexts(
            InteractionContextType.BotDM,
            InteractionContextType.PrivateChannel,
            InteractionContextType.Guild
        ),

    async execute(interaction) {
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        const db = interaction.client.db;
        await interaction.editReply({
            embeds: [
                await addDatabaseFooter(
                    new EmbedBuilder()
                        .setColor(0x3498db)
                        .setTitle('Database refresh started')
                        .setDescription('Fetching all Nerf leaderboard sources.'),
                    db
                )
            ]
        });

        const result = await NerfApi.refreshDatabase(db);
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

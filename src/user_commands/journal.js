const {
    SlashCommandBuilder,
    InteractionContextType,
    EmbedBuilder,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    MessageFlags
} = require('discord.js');
const { createJournalEmbed } = require('../utils/journal_embed.js');
const { addDatabaseFooter } = require('../utils/database_footer.js');

function formatPlayerButtonLabel(player) {
    const discordName = player.discord_name || player.discord_id || 'Unknown';
    const shortenedDiscordName = discordName.length > 26
        ? `${discordName.slice(0, 23)}...`
        : discordName;
    const prefix = `D: ${shortenedDiscordName} | S: `;
    const totalPlaytimeHours = Math.floor(Number(player.playtime_minutes ?? 0) / 60)
        .toLocaleString('en-US');
    const playtimeSuffix = ` | PT: ${totalPlaytimeHours}h${player.playtime_stale ? '?' : ''}`;
    const staleNameSuffix = player.kills_stale ? '?' : '';
    const availableSteamNameLength = 80 - prefix.length
        - playtimeSuffix.length - staleNameSuffix.length;
    const steamName = player.steam_name.length > availableSteamNameLength
        ? `${player.steam_name.slice(0, availableSteamNameLength - 3)}...`
        : player.steam_name;
    return `${prefix}${steamName}${staleNameSuffix}${playtimeSuffix}`;
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName('journal')
        .setDescription('Look up a Nerf player and their notes.')
        .addStringOption(option => option
            .setName('player_name')
            .setDescription('Steam name, Steam ID, Discord name, or Discord ID.')
            .setRequired(true)
            .setMinLength(1)
            .setMaxLength(100)
        )
        .setContexts(
            InteractionContextType.BotDM,
            InteractionContextType.PrivateChannel,
            InteractionContextType.Guild
        ),

    async execute(interaction) {
        await interaction.deferReply();
        const db = interaction.client.db;

        const identifier = interaction.options.getString('player_name', true).trim();
        const exactMatches = await db.getPlayersByIdentifier(identifier);
        if (exactMatches.length === 1) {
            await interaction.editReply({
                embeds: [await createJournalEmbed(db, exactMatches[0], identifier)]
            });
            return;
        }

        if (exactMatches.length === 0) {
            const previousNotes = await db.getNotesForPlayer(null, identifier);
            if (previousNotes.length > 0) {
                await interaction.editReply({
                    embeds: [await createJournalEmbed(db, null, identifier)]
                });
                return;
            }
        }

        const hasMultipleMatches = exactMatches.length > 1;
        const suggestions = hasMultipleMatches
            ? exactMatches
            : await db.getPlayerSuggestions(identifier);
        const displayedSuggestions = suggestions.slice(0, hasMultipleMatches ? 20 : 5);
        const embed = new EmbedBuilder()
            .setColor(0xffa500)
            .setTitle(hasMultipleMatches ? 'Multiple players matched' : 'Player not found')
            .setDescription(
                (hasMultipleMatches
                    ? `More than one Nerf player matched \`${identifier.replace(/[`<>]/g, '')}\`.\n\n`
                    : `No Nerf player matched \`${identifier.replace(/[`<>]/g, '')}\`.\n\n`)
                + (hasMultipleMatches
                    ? 'Choose the correct player below to view their journal.'
                    : suggestions.length
                        ? 'Choose one of the closest matches below to view their journal.'
                        : 'No similar players were found.')
                + (suggestions.length > displayedSuggestions.length
                    ? '\n\nToo many exact matches to display. Search by Steam ID or Discord ID '
                        + 'to narrow the results.'
                    : '')
            );
        const suggestionRows = [];
        for (let index = 0; index < displayedSuggestions.length; index += 5) {
            suggestionRows.push(new ActionRowBuilder().addComponents(
                ...displayedSuggestions.slice(index, index + 5).map((candidate, offset) =>
                    new ButtonBuilder()
                        .setCustomId(`journal-player:${interaction.id}:${index + offset}`)
                        .setLabel(formatPlayerButtonLabel(candidate))
                        .setStyle(ButtonStyle.Primary)
                )
            ));
        }
        const abortRow = new ActionRowBuilder().addComponents(
            new ButtonBuilder()
                .setCustomId(`journal-abort:${interaction.id}`)
                .setLabel('Abort')
                .setStyle(ButtonStyle.Danger)
        );
        await interaction.editReply({
            embeds: [await addDatabaseFooter(embed, db)],
            components: [...suggestionRows, abortRow],
            flags: MessageFlags.Ephemeral
        });

        const message = await interaction.fetchReply();
        let selection;
        try {
            selection = await message.awaitMessageComponent({
                filter: component => component.user.id === interaction.user.id
                    && (
                        component.customId === `journal-abort:${interaction.id}`
                        || displayedSuggestions.some((_, index) =>
                            component.customId === `journal-player:${interaction.id}:${index}`
                        )
                    ),
                time: 60_000
            });
        } catch (error) {
            if (error.name !== 'InteractionCollectorError') throw error;
        }

        if (!selection) {
            await interaction.editReply({
                embeds: [
                    await addDatabaseFooter(
                        new EmbedBuilder()
                            .setColor(0xffa500)
                            .setDescription('Selection expired; no player was selected.'),
                        db
                    )
                ],
                components: [],
                flags: MessageFlags.Ephemeral
            });
            return;
        }

        if (selection.customId === `journal-abort:${interaction.id}`) {
            await selection.update({
                embeds: [
                    await addDatabaseFooter(
                        new EmbedBuilder()
                            .setColor(0x808080)
                            .setDescription('Player lookup cancelled.'),
                        db
                    )
                ],
                components: [],
                flags: MessageFlags.Ephemeral
            });
            return;
        }

        const selectedIndex = Number(selection.customId.split(':').at(-1));
        const selectedPlayer = displayedSuggestions[selectedIndex];
        await selection.deferUpdate();
        await interaction.editReply({
            embeds: [await createJournalEmbed(db, selectedPlayer, selectedPlayer.steam_name)],
            components: []
        });
    }
};

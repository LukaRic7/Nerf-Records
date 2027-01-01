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

async function addAndShowJournal(interaction, db, player, playerName, note, isGood) {
    try {
        await db.addNote({
            authorId: interaction.user.id,
            authorName: interaction.user.username,
            player,
            playerName,
            note,
            isGood
        });
    } catch (error) {
        if (error.code === 'NOTE_COOLDOWN') {
            await interaction.editReply({
                embeds: [
                    await addDatabaseFooter(
                        new EmbedBuilder()
                            .setColor(0xffa500)
                            .setDescription(error.message),
                        db
                    )
                ],
                components: [], flags: MessageFlags.Ephemeral
            });
            return;
        }
        throw error;
    }

    await interaction.editReply({
        embeds: [await createJournalEmbed(db, player, playerName)],
        components: []
    });
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName('note')
        .setDescription('Add a good or bad note about a player. Visible for all!')
        .addStringOption(option => option
            .setName('player_name')
            .setDescription('Steam name, Steam ID, Discord name, or Discord ID.')
            .setRequired(true)
            .setMinLength(1)
            .setMaxLength(100)
        )
        .addStringOption(option => option
            .setName('note')
            .setDescription("The message to add to this player's journal.")
            .setRequired(true)
            .setMinLength(5)
            .setMaxLength(100)
        )
        .addBooleanOption(option => option
            .setName('is_good')
            .setDescription('Whether this is a good note.')
            .setRequired(true)
        )
        .setContexts(
            InteractionContextType.BotDM,
            InteractionContextType.PrivateChannel,
            InteractionContextType.Guild
        ),

    async execute(interaction) {
        await interaction.deferReply();
        const db = interaction.client.db;

        const playerName = interaction.options.getString('player_name', true).trim();
        const note = interaction.options.getString('note', true);
        const isGood = interaction.options.getBoolean('is_good', true);
        const exactMatches = await db.getPlayersByIdentifier(playerName);
        if (exactMatches.length === 1) {
            await addAndShowJournal(interaction, db, exactMatches[0], playerName, note, isGood);
            return;
        }

        const hasMultipleMatches = exactMatches.length > 1;
        const suggestions = hasMultipleMatches
            ? exactMatches
            : await db.getPlayerSuggestions(playerName);
        const displayedSuggestions = suggestions.slice(0, hasMultipleMatches ? 20 : 5);
        const warning = new EmbedBuilder()
            .setColor(0xffa500)
            .setTitle(hasMultipleMatches
                ? 'Multiple players matched'
                : 'Player not found in the Nerf database')
            .setDescription(
                `The note you entered:\n> ${note.replace(/[\r\n]/g, ' ')}\n\n`
                + (hasMultipleMatches
                    ? 'Choose the correct player below to add the note to their journal.'
                    : suggestions.length
                    ? 'Choose a suggested player to add the note to them, or enter it for '
                        + 'the unmatched name.'
                    : 'Would you still like to enter this note for the unmatched name?')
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
                        .setCustomId(`note-player:${interaction.id}:${index + offset}`)
                        .setLabel(formatPlayerButtonLabel(candidate))
                        .setStyle(ButtonStyle.Primary)
                )
            ));
        }
        const actionRows = hasMultipleMatches
            ? []
            : [new ActionRowBuilder().addComponents(
                new ButtonBuilder()
                    .setCustomId(`note-continue:${interaction.id}`)
                    .setLabel('Yes, enter note')
                    .setStyle(ButtonStyle.Success)
            )];
        const abortRow = new ActionRowBuilder().addComponents(
            new ButtonBuilder()
                .setCustomId(`note-abort:${interaction.id}`)
                .setLabel('Abort')
                .setStyle(ButtonStyle.Danger)
        );
        await interaction.editReply({
            embeds: [await addDatabaseFooter(warning, db)],
            components: [...suggestionRows, ...actionRows, abortRow],
            flags: MessageFlags.Ephemeral
        });

        const message = await interaction.fetchReply();
        let confirmation;
        try {
            confirmation = await message.awaitMessageComponent({
                filter: component => component.user.id === interaction.user.id
                    && (
                        [`note-continue:${interaction.id}`, `note-abort:${interaction.id}`]
                            .includes(component.customId)
                        || suggestions.some((_, index) =>
                            component.customId === `note-player:${interaction.id}:${index}`
                        )
                    ),
                time: 60_000
            });
        } catch (error) {
            if (error.name !== 'InteractionCollectorError') throw error;
        }

        if (!confirmation) {
            await interaction.editReply({
                embeds: [
                    await addDatabaseFooter(
                        new EmbedBuilder()
                            .setColor(0xffa500)
                            .setDescription('Confirmation expired; no note was added.'),
                        db
                    )
                ],
                components: [], flags: MessageFlags.Ephemeral
            });
            return;
        }
        if (confirmation.customId === `note-abort:${interaction.id}`) {
            await confirmation.update({
                embeds: [
                    await addDatabaseFooter(
                        new EmbedBuilder()
                            .setColor(0x808080)
                            .setDescription('Note cancelled.'),
                        db
                    )
                ],
                components: [], flags: MessageFlags.Ephemeral
            });
            return;
        }

        await confirmation.deferUpdate();
        if (confirmation.customId.startsWith(`note-player:${interaction.id}:`)) {
            const selectedIndex = Number(confirmation.customId.split(':').at(-1));
            const selectedPlayer = suggestions[selectedIndex];
            await addAndShowJournal(
                interaction,
                db,
                selectedPlayer,
                selectedPlayer.steam_name,
                note,
                isGood
            );
            return;
        }
        await addAndShowJournal(interaction, db, null, playerName, note, isGood);
    }
};

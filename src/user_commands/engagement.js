const {
    SlashCommandBuilder,
    InteractionContextType,
    EmbedBuilder,
    AttachmentBuilder
} = require('discord.js');
const { createEngagementGraph } = require('../utils/engagement_graph.js');

const PERIODS = {
    '1d': { label: '1 day', milliseconds: 24 * 60 * 60 * 1000 },
    '7d': { label: '7 days', milliseconds: 7 * 24 * 60 * 60 * 1000 },
    '1m': { label: '1 month', milliseconds: 30 * 24 * 60 * 60 * 1000 },
    '6m': { label: '6 months', milliseconds: 180 * 24 * 60 * 60 * 1000 },
    '1y': { label: '1 year', milliseconds: 365 * 24 * 60 * 60 * 1000 },
    alltime: { label: 'All time', milliseconds: null }
};

function formatPlayers(value) {
    return Number(value).toLocaleString('en-US', {
        maximumFractionDigits: 1
    });
}

function getMedian(values) {
    const ordered = [...values].sort((left, right) => left - right);
    const middle = Math.floor(ordered.length / 2);
    return ordered.length % 2
        ? ordered[middle]
        : (ordered[middle - 1] + ordered[middle]) / 2;
}

async function getEngagementExtremes(db, since) {
    if (typeof db.getEngagementExtremes === 'function') {
        return db.getEngagementExtremes(since);
    }

    const samples = await db.getEngagementSamples(since, null);
    return samples.reduce((extremes, sample) => {
        const count = Number(sample.player_count);
        extremes.low = extremes.low === null ? count : Math.min(extremes.low, count);
        extremes.peak = extremes.peak === null ? count : Math.max(extremes.peak, count);
        return extremes;
    }, { low: null, peak: null });
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName('engagement')
        .setDescription('Show server player activity over a selected period.')
        .addStringOption(option => option
            .setName('period')
            .setDescription('How far back the graph should go.')
            .setRequired(true)
            .addChoices(...Object.keys(PERIODS).map(value => ({
                name: PERIODS[value].label,
                value
            })))
        )
        .setContexts(
            InteractionContextType.BotDM,
            InteractionContextType.PrivateChannel
        ),

    async execute(interaction) {
        await interaction.deferReply();
        const periodKey = interaction.options.getString('period', true);
        const period = PERIODS[periodKey];
        if (!period) throw new Error(`Unsupported engagement period: ${periodKey}`);

        const db = interaction.client.db;
        const now = Date.now();
        const rangeStart = period.milliseconds === null
            ? null
            : now - period.milliseconds;
        const samples = await db.getEngagementSamples(
            rangeStart === null ? null : new Date(rangeStart).toISOString()
        );
        const recentSamples = await db.getEngagementSamples(
            new Date(now - 24 * 60 * 60 * 1000).toISOString(),
            null
        );
        if (typeof db.getEngagementExtremes !== 'function') {
            console.warn(
                '[Engagement] Database extrema query is unavailable; deriving extrema from raw samples.'
            );
        }
        const [allTimeExtremes, periodExtremes] = await Promise.all([
            getEngagementExtremes(db, null),
            getEngagementExtremes(
                db,
                rangeStart === null ? null : new Date(rangeStart).toISOString()
            )
        ]);
        const recentCounts = recentSamples.map(sample => Number(sample.player_count));
        const statsDescription = [
            recentCounts.length
                ? `**24-hour average:** ${formatPlayers(
                    recentCounts.reduce((total, count) => total + count, 0) / recentCounts.length
                )} players\n**24-hour median:** ${formatPlayers(
                    getMedian(recentCounts)
                )} players`
                : 'No player samples have been collected in the last 24 hours.',
            `**All-time peak:** ${allTimeExtremes.peak === null
                ? 'N/A'
                : `${formatPlayers(allTimeExtremes.peak)} players`}`,
            `**${period.label} peak:** ${periodExtremes.peak === null
                ? 'N/A'
                : `${formatPlayers(periodExtremes.peak)} players`}`,
            `**All-time low:** ${allTimeExtremes.low === null
                ? 'N/A'
                : `${formatPlayers(allTimeExtremes.low)} players`}`,
            `**${period.label} low:** ${periodExtremes.low === null
                ? 'N/A'
                : `${formatPlayers(periodExtremes.low)} players`}`
        ].join('\n');
        const graphStart = rangeStart ?? (
            samples.length ? Date.parse(samples[0].sampled_at) : now
        );
        const graph = createEngagementGraph(samples, graphStart, now);
        const attachment = new AttachmentBuilder(graph, { name: 'engagement.png' });
        const embed = new EmbedBuilder()
            .setColor(0x3498db)
            .setTitle('Server player engagement')
            .setDescription(
                `${statsDescription}\n\n**Graph period:** ${period.label}`
                + `\n**Samples shown:** ${samples.length}`
            )
            .setImage('attachment://engagement.png');

        await interaction.editReply({
            embeds: [embed],
            files: [attachment]
        });
    }
};

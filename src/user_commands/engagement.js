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

function formatPlayerGain(value) {
    if (value === null) return 'N/A';
    const sign = value > 0 ? '+' : '';
    return `${sign}${formatPlayers(value)} players`;
}

async function getPlayerGain(db, now, milliseconds) {
    const rangeStart = new Date(now - milliseconds).toISOString();
    const samples = await db.getEngagementSamples(rangeStart, null);
    if (samples.length < 2) return null;

    const buckets = new Map();
    for (const sample of samples) {
        const timestamp = Date.parse(sample.sampled_at);
        const dayStart = Math.floor(timestamp / (24 * 60 * 60 * 1000))
            * 24 * 60 * 60 * 1000;
        const bucket = buckets.get(dayStart) ?? { timestamp: dayStart, total: 0, count: 0 };
        bucket.total += Number(sample.player_count);
        bucket.count++;
        buckets.set(dayStart, bucket);
    }
    const points = [...buckets.values()].map(bucket => ({
        timestamp: bucket.timestamp,
        count: bucket.total / bucket.count
    }));
    if (points.length < 2) return null;

    const start = points[0].timestamp;
    const meanTime = points.reduce(
        (total, point) => total + point.timestamp - start, 0
    ) / points.length;
    const meanCount = points.reduce((total, point) => total + point.count, 0)
        / points.length;
    let covariance = 0;
    let timeVariance = 0;

    for (const point of points) {
        const timeOffset = point.timestamp - start - meanTime;
        covariance += timeOffset * (point.count - meanCount);
        timeVariance += timeOffset * timeOffset;
    }

    if (timeVariance === 0) return null;
    return covariance / timeVariance * milliseconds;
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
            InteractionContextType.PrivateChannel,
            InteractionContextType.Guild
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
        const periodSamples = await db.getEngagementSamples(
            rangeStart === null ? null : new Date(rangeStart).toISOString(),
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
        const [weeklyGain, monthlyGain, yearlyGain] = await Promise.all([
            getPlayerGain(db, now, 7 * 24 * 60 * 60 * 1000),
            getPlayerGain(db, now, 30 * 24 * 60 * 60 * 1000),
            getPlayerGain(db, now, 365 * 24 * 60 * 60 * 1000)
        ]);
        const periodCounts = periodSamples.map(sample => Number(sample.player_count));
        const graphStart = rangeStart ?? (
            samples.length ? Date.parse(samples[0].sampled_at) : now
        );
        const graph = createEngagementGraph(samples, graphStart, now, periodKey);
        const attachment = new AttachmentBuilder(graph, { name: 'engagement.png' });
        const embed = new EmbedBuilder()
            .setColor(0x3498db)
            .setTitle('Server player engagement')
            .setFields(
                {
                    name: 'All-time peak',
                    value: allTimeExtremes.peak === null ? 'N/A' : `${formatPlayers(allTimeExtremes.peak)} players`,
                    inline: true
                },
                {
                    name: `${period.label} average`,
                    value: periodCounts.length
                        ? `${formatPlayers(periodCounts.reduce((total, count) => total + count, 0) / periodCounts.length)} players`
                        : 'N/A',
                    inline: true
                },
                {
                    name: `${period.label} peak`,
                    value: periodExtremes.peak === null ? 'N/A' : `${formatPlayers(periodExtremes.peak)} players`,
                    inline: true
                },
                {
                    name: 'All-time low',
                    value: allTimeExtremes.low === null ? 'N/A' : `${formatPlayers(allTimeExtremes.low)} players`,
                    inline: true
                },
                {
                    name: `${period.label} median`,
                    value: periodCounts.length
                        ? `${formatPlayers(getMedian(periodCounts))} players`
                        : 'N/A',
                    inline: true
                },
                {
                    name: `${period.label} low`,
                    value: periodExtremes.low === null ? 'N/A' : `${formatPlayers(periodExtremes.low)} players`,
                    inline: true
                },
                {
                    name: 'Weekly player gain trend',
                    value: formatPlayerGain(weeklyGain),
                    inline: true
                },
                {
                    name: 'Monthly player gain trend',
                    value: formatPlayerGain(monthlyGain),
                    inline: true
                },
                {
                    name: 'Yearly player gain trend',
                    value: formatPlayerGain(yearlyGain),
                    inline: true
                }
            )
            .setDescription(`**Graph period:** ${period.label}\n**Samples shown:** ${samples.length}`)
            .setImage('attachment://engagement.png');

        await interaction.editReply({
            embeds: [embed],
            files: [attachment]
        });
    },
    getPlayerGain
};

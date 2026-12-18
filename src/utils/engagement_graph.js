const zlib = require('node:zlib');

const WIDTH = 1000;
const HEIGHT = 500;
const Y_MAXIMUM = 50*13;
const SIX_HOURS_MS = 6 * 60 * 60 * 1000;
const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000;
const PLOT = { left: 66, right: 40, top: 24, bottom: 54 };
const GLYPHS = {
    '0': ['111', '101', '101', '101', '111'],
    '1': ['010', '110', '010', '010', '111'],
    '2': ['111', '001', '111', '100', '111'],
    '3': ['111', '001', '111', '001', '111'],
    '4': ['101', '101', '111', '001', '001'],
    '5': ['111', '100', '111', '001', '111'],
    '6': ['111', '100', '111', '101', '111'],
    '7': ['111', '001', '010', '010', '010'],
    '8': ['111', '101', '111', '101', '111'],
    '9': ['111', '101', '111', '001', '111'],
    '/': ['001', '001', '010', '100', '100'],
    ':': ['000', '010', '000', '010', '000'],
    A: ['010', '101', '111', '101', '101'],
    D: ['110', '101', '101', '101', '110'],
    E: ['111', '100', '110', '100', '111'],
    G: ['011', '100', '101', '101', '011'],
    H: ['101', '101', '111', '101', '101'],
    N: ['101', '111', '111', '111', '101'],
    R: ['110', '101', '110', '101', '101'],
    T: ['111', '010', '010', '010', '010'],
    V: ['101', '101', '101', '101', '010']
};
const CRC_TABLE = new Uint32Array(256);

for (let index = 0; index < CRC_TABLE.length; index++) {
    let value = index;
    for (let bit = 0; bit < 8; bit++) {
        value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }
    CRC_TABLE[index] = value >>> 0;
}

function crc32(buffer) {
    let crc = 0xffffffff;
    for (const byte of buffer) {
        crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
    }
    return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
    const name = Buffer.from(type, 'ascii');
    const chunk = Buffer.alloc(12 + data.length);
    chunk.writeUInt32BE(data.length, 0);
    name.copy(chunk, 4);
    data.copy(chunk, 8);
    chunk.writeUInt32BE(crc32(Buffer.concat([name, data])), 8 + data.length);
    return chunk;
}

function getPeriodMarkerTimestamps(periodKey, rangeStart, rangeEnd) {
    const markers = [];
    const hour = 60 * 60 * 1000;
    const day = 24 * hour;

    if (periodKey === '1d') {
        let timestamp = Math.ceil(rangeStart / hour) * hour;
        while (timestamp <= rangeEnd) {
            markers.push(timestamp);
            timestamp += hour;
        }
        return markers;
    }
    if (periodKey === '7d') {
        const startDate = new Date(rangeStart);
        startDate.setUTCHours(0, 0, 0, 0);
        let timestamp = startDate.getTime();
        if (timestamp < rangeStart) timestamp += day;
        while (timestamp <= rangeEnd) {
            markers.push(timestamp);
            timestamp += day;
        }
        return markers;
    }
    if (periodKey === '1m' || periodKey === '6m') {
        const startDate = new Date(rangeStart);
        startDate.setUTCHours(0, 0, 0, 0);
        let timestamp = startDate.getTime();
        const daysUntilMonday = (1 - startDate.getUTCDay() + 7) % 7;
        timestamp += daysUntilMonday * day;
        if (timestamp < rangeStart) timestamp += 7 * day;
        while (timestamp <= rangeEnd) {
            markers.push(timestamp);
            timestamp += 7 * day;
        }
        return markers;
    }

    const startDate = new Date(rangeStart);
    const monthStart = Date.UTC(startDate.getUTCFullYear(), startDate.getUTCMonth(), 1);
    let timestamp = monthStart < rangeStart
        ? Date.UTC(startDate.getUTCFullYear(), startDate.getUTCMonth() + 1, 1)
        : monthStart;
    while (timestamp <= rangeEnd) {
        const date = new Date(timestamp);
        markers.push(timestamp);
        timestamp = Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1);
    }
    return markers;
}

function createEngagementGraph(samples, rangeStart, rangeEnd = Date.now(), periodKey = 'alltime') {
    const pixels = Buffer.alloc(WIDTH * HEIGHT * 4);
    for (let offset = 0; offset < pixels.length; offset += 4) {
        pixels[offset] = 255;
        pixels[offset + 1] = 255;
        pixels[offset + 2] = 255;
        pixels[offset + 3] = 255;
    }

    const setPixel = (x, y, color) => {
        if (x < 0 || x >= WIDTH || y < 0 || y >= HEIGHT) return;
        const offset = (y * WIDTH + x) * 4;
        pixels[offset] = color[0];
        pixels[offset + 1] = color[1];
        pixels[offset + 2] = color[2];
        pixels[offset + 3] = 255;
    };
    const drawLine = (x0, y0, x1, y1, color, thickness = 1) => {
        let dx = Math.abs(x1 - x0);
        let sx = x0 < x1 ? 1 : -1;
        let dy = -Math.abs(y1 - y0);
        let sy = y0 < y1 ? 1 : -1;
        let error = dx + dy;
        while (true) {
            for (let offset = -Math.floor(thickness / 2);
                offset <= Math.floor(thickness / 2); offset++) {
                setPixel(x0, y0 + offset, color);
            }
            if (x0 === x1 && y0 === y1) break;
            const doubledError = 2 * error;
            if (doubledError >= dy) {
                error += dy;
                x0 += sx;
            }
            if (doubledError <= dx) {
                error += dx;
                y0 += sy;
            }
        }
    };
    const drawNumber = (text, x, y, color) => {
        for (const character of text) {
            const glyph = GLYPHS[character];
            if (glyph) {
                for (let row = 0; row < glyph.length; row++) {
                    for (let column = 0; column < glyph[row].length; column++) {
                        if (glyph[row][column] === '1') {
                            setPixel(x + column, y + row, color);
                        }
                    }
                }
            }
            x += 4;
        }
    };
    const formatDateTime = timestamp => {
        const date = new Date(timestamp);
        const pad = value => String(value).padStart(2, '0');
        return `${pad(date.getUTCDate())}/${pad(date.getUTCMonth() + 1)}`
            + `/${date.getUTCFullYear()} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}`;
    };

    const plotWidth = WIDTH - PLOT.left - PLOT.right;
    const plotHeight = HEIGHT - PLOT.top - PLOT.bottom;
    const gridColor = [225, 230, 235];
    const labelColor = [100, 110, 120];

    for (let value = 0; value <= Y_MAXIMUM; value += 50) {
        const y = HEIGHT - PLOT.bottom - Math.round(plotHeight * value / Y_MAXIMUM);
        drawLine(PLOT.left, y, WIDTH - PLOT.right, y, gridColor);
        const label = String(value);
        drawNumber(label, PLOT.left - 8 - label.length * 4, y - 2, labelColor);
    }
    const dataColor = [46, 135, 205];
    const sixHourAverageColor = [40, 160, 100];
    const dayAverageColor = [145, 90, 190];
    const trendColor = [220, 90, 70];
    const drawLegendEntry = (label, x, color) => {
        drawLine(x, 11, x + 16, 11, color, 2);
        drawNumber(label, x + 21, 8, labelColor);
    };
    drawLegendEntry('DATA', 620, dataColor);
    drawLegendEntry('6H AVG', 675, sixHourAverageColor);
    drawLegendEntry('24H AVG', 745, dayAverageColor);
    drawLegendEntry('TREND', 830, trendColor);

    drawLine(PLOT.left, PLOT.top, PLOT.left, HEIGHT - PLOT.bottom, labelColor);
    drawLine(
        PLOT.left, HEIGHT - PLOT.bottom,
        WIDTH - PLOT.right, HEIGHT - PLOT.bottom,
        labelColor
    );

    const rangeDuration = Math.max(1, rangeEnd - rangeStart);
    for (let tick = 0; tick <= 4; tick++) {
        const x = PLOT.left + Math.round(plotWidth * tick / 4);
        const timestamp = rangeStart + rangeDuration * tick / 4;
        const label = formatDateTime(timestamp);
        drawLine(x, HEIGHT - PLOT.bottom, x, HEIGHT - PLOT.bottom + 4, labelColor);
        drawNumber(
            label,
            x - Math.floor(label.length * 4 / 2),
            HEIGHT - PLOT.bottom + 8,
            labelColor
        );
    }

    const markerColor = [185, 195, 205];
    for (const timestamp of getPeriodMarkerTimestamps(periodKey, rangeStart, rangeEnd)) {
        const x = PLOT.left + Math.round(
            plotWidth * Math.max(0, Math.min(1, (timestamp - rangeStart) / rangeDuration))
        );
        drawLine(
            x,
            PLOT.top,
            x,
            HEIGHT - PLOT.bottom,
            markerColor,
            1
        );
    }

    const plottedSamples = samples.map(sample => ({
        timestamp: Date.parse(sample.sampled_at),
        playerCount: Number(sample.player_count)
    }));
    const getX = timestamp => PLOT.left + Math.round(plotWidth * Math.max(
        0,
        Math.min(1, (timestamp - rangeStart) / rangeDuration)
    ));
    const getY = value => HEIGHT - PLOT.bottom - Math.round(
        plotHeight * Math.max(0, Math.min(Y_MAXIMUM, value)) / Y_MAXIMUM
    );
    const points = plottedSamples.map(sample => ({
        x: getX(sample.timestamp),
        y: getY(sample.playerCount)
    }));

    const getRollingAverages = windowDuration => {
        let rollingStart = 0;
        let rollingSum = 0;
        return plottedSamples.map((sample, index) => {
            while (rollingStart < index
                && plottedSamples[rollingStart].timestamp < sample.timestamp - windowDuration) {
                rollingSum -= plottedSamples[rollingStart].playerCount;
                rollingStart++;
            }
            rollingSum += sample.playerCount;
            return rollingSum / (index - rollingStart + 1);
        });
    };
    const sixHourAverages = getRollingAverages(SIX_HOURS_MS);
    const dayAverages = getRollingAverages(TWENTY_FOUR_HOURS_MS);

    for (let index = 1; index < points.length; index++) {
        drawLine(
            points[index - 1].x, points[index - 1].y,
            points[index].x, points[index].y,
            dataColor, 3
        );
    }
    for (const point of points) {
        for (let y = -3; y <= 3; y++) {
            for (let x = -3; x <= 3; x++) {
                if (x * x + y * y <= 9) setPixel(point.x + x, point.y + y, dataColor);
            }
        }
    }
    for (let index = 1; index < sixHourAverages.length; index++) {
        drawLine(
            getX(plottedSamples[index - 1].timestamp), getY(sixHourAverages[index - 1]),
            getX(plottedSamples[index].timestamp), getY(sixHourAverages[index]),
            sixHourAverageColor, 3
        );
    }
    for (let index = 1; index < dayAverages.length; index++) {
        drawLine(
            getX(plottedSamples[index - 1].timestamp), getY(dayAverages[index - 1]),
            getX(plottedSamples[index].timestamp), getY(dayAverages[index]),
            dayAverageColor, 3
        );
    }
    if (plottedSamples.length > 0) {
        const trendPoints = plottedSamples.map((sample, index) => ({
            timestamp: sample.timestamp,
            average: dayAverages[index]
        }));
        const trendStart = trendPoints[0].timestamp;
        const meanTime = trendPoints.reduce(
            (total, point) => total + point.timestamp - trendStart, 0
        ) / trendPoints.length;
        const meanAverage = trendPoints.reduce(
            (total, point) => total + point.average, 0
        ) / trendPoints.length;
        let covariance = 0;
        let timeVariance = 0;
        for (const point of trendPoints) {
            const timeOffset = point.timestamp - trendStart - meanTime;
            covariance += timeOffset * (point.average - meanAverage);
            timeVariance += timeOffset * timeOffset;
        }
        const slope = timeVariance === 0 ? 0 : covariance / timeVariance;
        const intercept = meanAverage - slope * meanTime;
        const startAverage = intercept + slope * (
            rangeStart - trendStart
        );
        const endAverage = intercept + slope * (
            rangeEnd - trendStart
        );
        drawLine(
            PLOT.left, getY(startAverage),
            WIDTH - PLOT.right, getY(endAverage),
            trendColor, 2
        );
    }

    const scanlines = Buffer.alloc((WIDTH * 4 + 1) * HEIGHT);
    for (let y = 0; y < HEIGHT; y++) {
        const scanlineOffset = y * (WIDTH * 4 + 1);
        pixels.copy(scanlines, scanlineOffset + 1, y * WIDTH * 4, (y + 1) * WIDTH * 4);
    }

    const header = Buffer.alloc(13);
    header.writeUInt32BE(WIDTH, 0);
    header.writeUInt32BE(HEIGHT, 4);
    header[8] = 8;
    header[9] = 6;

    return Buffer.concat([
        Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
        pngChunk('IHDR', header),
        pngChunk('IDAT', zlib.deflateSync(scanlines)),
        pngChunk('IEND', Buffer.alloc(0))
    ]);
}

module.exports = { createEngagementGraph, getPeriodMarkerTimestamps };

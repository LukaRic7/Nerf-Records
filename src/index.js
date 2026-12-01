const { Client, GatewayIntentBits, Collection, MessageFlags, EmbedBuilder } = require('discord.js');
const fs = require('node:fs');
const path = require('path');
 
const CommandDeployer = require('./utils/deploy_commands.js');
const DatabaseManager = require('./utils/database.js');
const NerfApi = require('./utils/nerf_api.js');
const { addDatabaseFooter } = require('./utils/database_footer.js');
const { startEngagementSampling } = require('./utils/engagement_sampler.js');

const REFRESH_COMMAND_USER_ID = '1212173699281592360';
const WHITELISTED_USER_IDS = [
    '1212173699281592360', // Luka
    '542648116315291648',  // Wilh
    '821629433601327104',  // Frey
]

// Create the client instance
const client = new Client({ intents: [GatewayIntentBits.Guilds] });

// Load commands into a collection
client.commands = new Collection();
for (const filePath of fs.readdirSync(path.join(__dirname, "user_commands"))) {
	const command = require(`./user_commands/${filePath}`);
	client.commands.set(command.data.name, command);
}

// Log when the client is ready
client.once('clientReady', async () => {
    const db = new DatabaseManager(path.join(__dirname, '../data/database.db'));
    await db.init();
    client.db = db;
    startEngagementSampling(db);

    console.log(`[Bot] Logged in as: "${client.user.tag}"`);
});

// Handle bot interactions
client.on('interactionCreate', async (interaction) => {
    if (!interaction.isChatInputCommand()) return;

    // Log the entire slash command used
    const optionValues = interaction.options.data.map(option => option.value).join(' | ');
    const username = interaction.user.username;
    const stringCommand = `/${interaction.commandName} ${optionValues}`;
    console.log(`[Commands] "${username}" => "${stringCommand}"`);

    // Grab the command data from the collection
    const command = interaction.client.commands.get(interaction.commandName);
    if (!command) return;

    try {
        if (command.data.name === 'refreshdb') {
            const isRefreshUser = interaction.user.id === REFRESH_COMMAND_USER_ID;
            const applicationOwnerId = isRefreshUser
                ? null
                : (await interaction.client.application.fetch()).owner?.id;
            if (!isRefreshUser && interaction.user.id !== applicationOwnerId) {
                const embed = new EmbedBuilder()
                    .setColor(0xff0000)
                    .setTitle('Access denied')
                    .setDescription('You are not authorized to refresh the database.');
                await interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
                return;
            }
        } else if (!WHITELISTED_USER_IDS.includes(interaction.user.id)) {
            const embed = new EmbedBuilder()
                .setColor(0xff0000)
                .setDescription('You are not internally whitelisted to use this bot.');
            await interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
            return;
        }

        await command.execute(interaction);
    } catch (error) {
        console.error(`[Commands] /${interaction.commandName} failed:`, error);

        const embed = new EmbedBuilder()
            .setColor(0xff0000)
            .setDescription('The command could not be completed. Please try again later.');

        const replyEmbeds = interaction.client.db
            ? [await addDatabaseFooter(embed, interaction.client.db)]
            : [embed];

        if (interaction.deferred || interaction.replied) {
            await interaction.editReply({
                embeds: replyEmbeds, components: [], flags: MessageFlags.Ephemeral
            });
        } else {
            await interaction.reply({ embeds: replyEmbeds, flags: MessageFlags.Ephemeral });
        }
    }
});

// Uncomment to deploy/unload global slash commands
CommandDeployer.deploySlashCommandsGlobally();

// Launch off!
const token = process.env.DISCORD_TOKEN;
if (!token) {
    console.error('Missing DISCORD_TOKEN environment variable.');
    process.exit(1);
}

client.login(token);
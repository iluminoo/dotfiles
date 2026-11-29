(() => {
    const { Api, Util, Webpack, Plugins, Settings } = Vencord;
    const { PluginManager } = Api;
    const { definePluginSettings } = Api.Settings;
    const { Logger } = Util;
    const { findByPropsLazy } = Webpack;
    const { ChannelStore, UserStore, VoiceStateStore } = Webpack.Common;

    const logger = new Logger("FakeDeafen", "#faa61a");
    const GatewayModule = findByPropsLazy("getSocket");
    const MediaEngineStore = findByPropsLazy("isMute", "isDeaf");
    const SelectedChannelStore = findByPropsLazy("getVoiceChannelId");

    const settings = definePluginSettings({
        fakeMute: {
            type: 3,
            description: "Aparecer como mutado para os outros (continua falando)",
            default: false
        },
        fakeDeaf: {
            type: 3,
            description: "Aparecer como ensurdecido para os outros (continua ouvindo)",
            default: false
        }
    });

    let originalSend = null;
    let wrappedSocket = null;

    function getSocket() {
        try {
            return GatewayModule?.getSocket?.() ?? null;
        } catch (error) {
            logger.error("Failed to get gateway socket", error);
            return null;
        }
    }

    function installInterceptor() {
        const socket = getSocket();
        if (!socket || typeof socket.send !== "function") return;
        if (socket.send.__fakeDeafen) return;

        const original = socket.send.bind(socket);
        const wrapped = function (op, data, sync) {
            if (op === 4 && data && typeof data === "object") {
                const { fakeMute, fakeDeaf } = settings.store;
                if (fakeMute || fakeDeaf) data.self_mute = true;
                if (fakeDeaf) data.self_deaf = true;
            }
            return original(op, data, sync);
        };

        wrapped.__fakeDeafen = true;
        originalSend = original;
        wrappedSocket = socket;
        socket.send = wrapped;
    }

    function uninstallInterceptor() {
        if (wrappedSocket && originalSend && wrappedSocket.send?.__fakeDeafen) {
            wrappedSocket.send = originalSend;
        }
        originalSend = null;
        wrappedSocket = null;
    }

    function refreshVoiceState() {
        const socket = getSocket();
        const channelId = SelectedChannelStore?.getVoiceChannelId?.();
        if (!socket || !channelId) return;

        const channel = ChannelStore.getChannel(channelId);
        const meId = UserStore.getCurrentUser()?.id;
        const selfVideo = meId ? !!VoiceStateStore.getVoiceStateForUser(meId)?.selfVideo : false;

        socket.send(4, {
            guild_id: channel?.guild_id ?? null,
            channel_id: channelId,
            self_mute: !!MediaEngineStore?.isMute?.(),
            self_deaf: !!MediaEngineStore?.isDeaf?.(),
            self_video: selfVideo,
            flags: 0
        });
    }

    function toggleFakeMute() {
        installInterceptor();
        settings.store.fakeMute = !settings.store.fakeMute;
        logger.info(`Fake mute: ${settings.store.fakeMute}`);
        refreshVoiceState();
    }

    function toggleFakeDeaf() {
        installInterceptor();
        settings.store.fakeDeaf = !settings.store.fakeDeaf;
        logger.info(`Fake deaf: ${settings.store.fakeDeaf}`);
        refreshVoiceState();
    }

    const plugin = {
        name: "FakeDeafen",
        description: "Aparece como mutado/ensurdecido para os outros, mas continua falando/ouvindo.",
        tags: ["Voice", "Utility"],
        settings,
        toolboxActions: {
            "FakeDeafen: Toggle mute": toggleFakeMute,
            "FakeDeafen: Toggle deaf": toggleFakeDeaf,
            "FakeDeafen: Re-broadcast": refreshVoiceState
        },
        start() {
            installInterceptor();
            logger.info("Plugin started");
        },
        stop() {
            uninstallInterceptor();
            setTimeout(refreshVoiceState, 80);
        }
    };

    const pluginSettings = (Settings.plugins[plugin.name] ??= {});
    if (typeof pluginSettings.enabled !== "boolean") pluginSettings.enabled = true;
    if (typeof pluginSettings.fakeMute !== "boolean") pluginSettings.fakeMute = false;
    if (typeof pluginSettings.fakeDeaf !== "boolean") pluginSettings.fakeDeaf = false;
    settings.pluginName = plugin.name;

    Plugins.plugins[plugin.name] = plugin;

    Webpack.onceReady().then(() => {
        if (PluginManager.isPluginEnabled(plugin.name) && !plugin.started) {
            PluginManager.startPlugin(plugin);
        }
    }).catch(error => logger.error("Failed to start after webpack ready", error));
})();

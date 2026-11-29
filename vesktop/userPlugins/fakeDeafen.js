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
    let patchedStore = null;
    let originalIsMute = null;
    let originalIsDeaf = null;

    function patchMediaEngineStore() {
        if (patchedStore) return;
        try {
            const store = Webpack.findByProps("isMute", "isDeaf");
            if (!store || store.__fakeDeafen) return;
            originalIsMute = store.isMute;
            originalIsDeaf = store.isDeaf;
            store.isMute = function () {
                return settings.store.fakeMute || originalIsMute.call(this);
            };
            store.isDeaf = function () {
                return settings.store.fakeDeaf || originalIsDeaf.call(this);
            };
            store.__fakeDeafen = true;
            patchedStore = store;
        } catch (error) {
            logger.error("Failed to patch MediaEngineStore", error);
        }
    }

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

    function notify(text) {
        try {
            Api.Notices.showNotice(text, "OK", () => {});
            return;
        } catch (error) {
            logger.warn("Notice falhou, tentando toast", error);
        }
        try {
            Webpack.Common.showToast({ text, variant: "success" });
        } catch {
            logger.info(text);
        }
    }

    function emitStoreChange() {
        try {
            patchedStore?.emitChange?.();
        } catch (error) {
            logger.warn("Falha ao emitir mudança no store", error);
        }
    }

    let indicator = null;

    function renderIndicator() {
        try {
            if (!indicator || !indicator.isConnected) {
                indicator = document.createElement("div");
                indicator.id = "vc-fakedeafen-indicator";
                Object.assign(indicator.style, {
                    position: "fixed",
                    top: "8px",
                    right: "8px",
                    zIndex: "2147483647",
                    padding: "8px 12px",
                    borderRadius: "8px",
                    font: "600 13px sans-serif",
                    color: "#fff",
                    boxShadow: "0 4px 12px rgba(0,0,0,.5)",
                    pointerEvents: "none"
                });
                document.body.appendChild(indicator);
            }
            const muted = !!settings.store.fakeMute;
            const deaf = !!settings.store.fakeDeaf;
            indicator.textContent = deaf
                ? "FakeDeafen: 🎧 DEAF (visual)"
                : muted
                    ? "FakeDeafen: 🎤 MUTADO (visual)"
                    : "FakeDeafen: ✅ MIC LIVRE (visual)";
            indicator.style.background = deaf ? "#d83c3e" : muted ? "#faa61a" : "#3ba55c";
        } catch (error) {
            logger.warn("Falha ao renderizar indicador", error);
        }
    }

    function toggleFakeMute() {
        installInterceptor();
        patchMediaEngineStore();
        settings.store.fakeMute = !settings.store.fakeMute;
        logger.info(`Fake mute: ${settings.store.fakeMute}`);
        refreshVoiceState();
        emitStoreChange();
        renderIndicator();
        notify(`Mic ${settings.store.fakeMute ? "mutado" : "ativado"} (visual)`);
    }

    function toggleFakeDeaf() {
        installInterceptor();
        patchMediaEngineStore();
        settings.store.fakeDeaf = !settings.store.fakeDeaf;
        logger.info(`Fake deaf: ${settings.store.fakeDeaf}`);
        refreshVoiceState();
        emitStoreChange();
        renderIndicator();
        notify(`Fone ${settings.store.fakeDeaf ? "ensurdecido" : "ativado"} (visual)`);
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
            patchMediaEngineStore();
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

    function setFake(key, value) {
        settings.store[key] = value;
        const plain = Settings.plugins[plugin.name];
        if (plain && plain[key] !== value) plain[key] = value;
        renderIndicator();
    }

    function toggleFakeMuteSafe() {
        try {
            const next = !settings.store.fakeMute;
            setFake("fakeMute", next);
            installInterceptor();
            patchMediaEngineStore();
            refreshVoiceState();
            emitStoreChange();
            notify(`Mic ${next ? "mutado" : "ativado"} (visual)`);
        } catch (error) {
            logger.error("toggleFakeMute falhou", error);
        }
    }

    function toggleFakeDeafSafe() {
        try {
            const next = !settings.store.fakeDeaf;
            setFake("fakeDeaf", next);
            installInterceptor();
            patchMediaEngineStore();
            refreshVoiceState();
            emitStoreChange();
            notify(`Fone ${next ? "ensurdecido" : "ativado"} (visual)`);
        } catch (error) {
            logger.error("toggleFakeDeaf falhou", error);
        }
    }

    plugin.toolboxActions["FakeDeafen: Toggle mute"] = toggleFakeMuteSafe;
    plugin.toolboxActions["FakeDeafen: Toggle deaf"] = toggleFakeDeafSafe;

    // Indicador independente do clique: aparece no load e acompanha o estado sozinho.
    renderIndicator();
    setInterval(renderIndicator, 500);

    Webpack.onceReady().then(() => {
        if (PluginManager.isPluginEnabled(plugin.name) && !plugin.started) {
            PluginManager.startPlugin(plugin);
        }
        patchMediaEngineStore();
        emitStoreChange();
        renderIndicator();
    }).catch(error => logger.error("Failed to start after webpack ready", error));
})();

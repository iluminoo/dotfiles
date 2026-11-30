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
        },
        showIndicator: {
            type: 3,
            description: "Mostrar o indicador flutuante do estado",
            default: true
        },
        useTray: {
            type: 3,
            description: "Mostrar o tray ao lado da Inbox",
            default: true
        }
    });

    let originalSend = null;
    let wrappedSocket = null;
    let patchedStore = null;
    const patchedVoiceStores = new Set();
    const fakeStateCache = new WeakMap();

    function fakeVoiceState(state, userId) {
        if (!state || typeof state.set !== "function") return state;
        const meId = UserStore.getCurrentUser()?.id;
        if (!meId || userId !== meId) return state;
        const { fakeMute, fakeDeaf } = settings.store;
        if (!fakeMute && !fakeDeaf) return state;

        let cached = fakeStateCache.get(state);
        if (cached && cached.fakeMute === fakeMute && cached.fakeDeaf === fakeDeaf) {
            return cached.state;
        }

        let next = state;
        if (fakeMute) next = next.set("selfMute", true);
        if (fakeDeaf) next = next.set("selfDeaf", true);
        fakeStateCache.set(state, { fakeMute, fakeDeaf, state: next });
        return next;
    }

    function wrapVoiceGetter(store, name, userIdIndex) {
        const original = store[name];
        if (typeof original !== "function") return;
        store[name] = function (...args) {
            return fakeVoiceState(original.apply(this, args), args[userIdIndex]);
        };
    }

    function wrapVoiceList(store, name) {
        const original = store[name];
        if (typeof original !== "function") return;
        store[name] = function (...args) {
            const records = original.apply(this, args);
            const meId = UserStore.getCurrentUser()?.id;
            if (!records || typeof records !== "object" || !meId || !records[meId]) return records;
            const patched = fakeVoiceState(records[meId], meId);
            if (patched === records[meId]) return records;
            return { ...records, [meId]: patched };
        };
    }

    function patchVoiceStateStore() {
        const candidates = [
            Webpack.Common?.VoiceStateStore,
            Webpack.findByProps("getVoiceStateForUser")
        ].filter(Boolean);
        for (const store of candidates) {
            if (patchedVoiceStores.has(store) || store.__fakeDeafenVoice) continue;
            wrapVoiceGetter(store, "getVoiceStateForUser", 0);
            wrapVoiceGetter(store, "getVoiceState", 1);
            wrapVoiceGetter(store, "getVoiceStateForChannel", 1);
            wrapVoiceGetter(store, "getDiscoverableVoiceState", 1);
            wrapVoiceGetter(store, "getDiscoverableVoiceStateForUser", 0);
            wrapVoiceGetter(store, "getVoiceStateForSession", 0);
            wrapVoiceList(store, "getVoiceStates");
            wrapVoiceList(store, "getVoiceStatesForChannel");
            store.__fakeDeafenVoice = true;
            patchedVoiceStores.add(store);
            logger.info("VoiceStateStore patched (ícone da call reflete o estado visual)");
        }
    }

    function patchMediaEngineStore() {
        try {
            const candidates = [
                Webpack.Common?.MediaEngineStore,
                Webpack.findByProps("isMute", "isDeaf")
            ].filter(Boolean);
            const seen = new Set();
            for (const store of candidates) {
                if (seen.has(store) || store.__fakeDeafen) continue;
                if (typeof store.isMute !== "function" || typeof store.isDeaf !== "function") continue;
                seen.add(store);
                const originalMute = store.isMute;
                const originalDeaf = store.isDeaf;
                store.isMute = function () {
                    return settings.store.fakeMute || originalMute.call(this);
                };
                store.isDeaf = function () {
                    return settings.store.fakeDeaf || originalDeaf.call(this);
                };
                store.__fakeDeafen = true;
                if (!patchedStore) patchedStore = store;
                logger.info("MediaEngineStore patched");
            }
        } catch (error) {
            logger.error("Failed to patch MediaEngineStore", error);
        }
        patchVoiceStateStore();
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
            self_mute: !!settings.store.fakeMute || !!MediaEngineStore?.isMute?.(),
            self_deaf: !!settings.store.fakeDeaf || !!MediaEngineStore?.isDeaf?.(),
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
        for (const store of [patchedStore, ...patchedVoiceStores]) {
            try {
                store?.emitChange?.();
            } catch (error) {
                logger.warn("Falha ao emitir mudança no store", error);
            }
        }
    }

    let indicator = null;
    let expanded = false;

    function indicatorIcon() {
        if (settings.store.fakeDeaf) return "🎧";
        if (settings.store.fakeMute) return "🎤";
        return "✅";
    }

    function indicatorLabel() {
        if (settings.store.fakeDeaf) return "DEAF (visual)";
        if (settings.store.fakeMute) return "MUTADO (visual)";
        return "MIC LIVRE (visual)";
    }

    function renderIndicator() {
        try {
            if (!settings.store.showIndicator) {
                if (indicator) {
                    indicator.remove();
                    indicator = null;
                }
                return;
            }

            if (!indicator || !indicator.isConnected) {
                indicator = document.createElement("button");
                indicator.id = "vc-fakedeafen-indicator";
                Object.assign(indicator.style, {
                    position: "fixed",
                    bottom: "72px",
                    right: "12px",
                    zIndex: "2147483647",
                    display: "flex",
                    alignItems: "center",
                    gap: "6px",
                    minWidth: expanded ? "auto" : "28px",
                    height: "28px",
                    justifyContent: "center",
                    padding: expanded ? "0 10px" : "0",
                    border: "none",
                    borderRadius: "14px",
                    font: "600 12px sans-serif",
                    color: "#fff",
                    opacity: "0.9",
                    boxShadow: "0 4px 12px rgba(0,0,0,.5)",
                    cursor: "pointer"
                });
                indicator.addEventListener("click", event => {
                    event.stopPropagation();
                    expanded = !expanded;
                    indicator.style.minWidth = expanded ? "auto" : "28px";
                    indicator.style.padding = expanded ? "0 10px" : "0";
                    renderIndicator();
                });
                indicator.addEventListener("contextmenu", event => {
                    event.preventDefault();
                    event.stopPropagation();
                    settings.store.showIndicator = false;
                    renderIndicator();
                });
                document.body.appendChild(indicator);
            }

            const deaf = !!settings.store.fakeDeaf;
            indicator.textContent = expanded
                ? `${indicatorIcon()} FakeDeafen: ${indicatorLabel()}`
                : indicatorIcon();
            indicator.title = `FakeDeafen: ${indicatorLabel()} — clique para expandir, botão direito para esconder`;
            indicator.style.background = deaf ? "#d83c3e" : settings.store.fakeMute ? "#faa61a" : "#3ba55c";
        } catch (error) {
            logger.warn("Falha ao renderizar indicador", error);
        }
    }

    function toggleIndicator() {
        settings.store.showIndicator = !settings.store.showIndicator;
        renderIndicator();
        notify(`Indicador ${settings.store.showIndicator ? "visível" : "escondido"}`);
    }

    let trayButton = null;
    let trayPopup = null;
    let trayOpen = false;

    function trayIcon() {
        const muted = !!settings.store.fakeMute;
        const deaf = !!settings.store.fakeDeaf;
        if (muted && deaf) return "🎤🎧";
        if (deaf) return "🎧";
        if (muted) return "🎤";
        return "✅";
    }

    function findInboxButton() {
        const selectors = [
            '[aria-label="Inbox"]',
            '[aria-label*="Inbox"]',
            '[data-tooltip*="Inbox"]',
            'button[aria-label*="inbox" i]'
        ];
        for (const selector of selectors) {
            try {
                const el = document.querySelector(selector);
                if (el) return el;
            } catch {}
        }
        return null;
    }

    function makeTrayRow(label, state, onClick) {
        const row = document.createElement("button");
        Object.assign(row.style, {
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            width: "100%",
            padding: "8px 10px",
            margin: "2px 0",
            border: "none",
            borderRadius: "4px",
            background: state ? "#404249" : "transparent",
            color: "#f2f3f5",
            font: "13px sans-serif",
            textAlign: "left",
            cursor: "pointer"
        });
        const text = document.createElement("span");
        text.textContent = label;
        const status = document.createElement("span");
        status.textContent = state ? "● ON" : "○ OFF";
        status.style.color = state ? "#23a559" : "#949ba4";
        row.append(text, status);
        row.addEventListener("click", event => {
            event.stopPropagation();
            onClick();
            renderTray();
        });
        return row;
    }

    function renderTray() {
        try {
            if (!settings.store.useTray) {
                trayButton?.remove();
                trayPopup?.remove();
                trayButton = null;
                trayPopup = null;
                return;
            }

            const inbox = findInboxButton();
            if (!inbox || !inbox.parentElement) return;

            if (!trayButton || !trayButton.isConnected) {
                trayButton = document.createElement("button");
                Object.assign(trayButton.style, {
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    width: "32px",
                    height: "32px",
                    margin: "0 4px",
                    border: "none",
                    borderRadius: "8px",
                    background: "transparent",
                    color: "#fff",
                    fontSize: "15px",
                    cursor: "pointer"
                });
                trayButton.title = "FakeDeafen — clique para ver o estado";
                trayButton.addEventListener("click", event => {
                    event.stopPropagation();
                    trayOpen = !trayOpen;
                    renderTray();
                });
                inbox.parentElement.insertBefore(trayButton, inbox);
            }
            trayButton.textContent = trayIcon();

            if (!trayOpen) {
                trayPopup?.remove();
                trayPopup = null;
                return;
            }

            if (!trayPopup || !trayPopup.isConnected) {
                trayPopup = document.createElement("div");
                document.body.appendChild(trayPopup);
            }
            const rect = trayButton.getBoundingClientRect();
            Object.assign(trayPopup.style, {
                position: "fixed",
                top: `${rect.bottom + 6}px`,
                left: `${Math.max(8, rect.left - 60)}px`,
                zIndex: "2147483647",
                width: "230px",
                padding: "8px",
                borderRadius: "8px",
                background: "#313338",
                border: "1px solid #1e1f22",
                boxShadow: "0 8px 24px rgba(0,0,0,.6)",
                font: "13px sans-serif"
            });
            const title = document.createElement("div");
            title.textContent = `FakeDeafen: ${indicatorLabel()}`;
            Object.assign(title.style, {
                padding: "4px 10px 8px",
                color: "#b5bac1",
                fontWeight: "600",
                borderBottom: "1px solid #3f4147",
                marginBottom: "4px"
            });
            trayPopup.replaceChildren(
                title,
                makeTrayRow("🎤 Mute (visual)", !!settings.store.fakeMute, toggleFakeMuteSafe),
                makeTrayRow("🎧 Deaf (visual)", !!settings.store.fakeDeaf, toggleFakeDeafSafe),
                makeTrayRow("👁 Indicador", !!settings.store.showIndicator, toggleIndicator)
            );
        } catch (error) {
            logger.warn("Falha no tray", error);
        }
    }

    function toggleTray() {
        settings.store.useTray = !settings.store.useTray;
        trayOpen = false;
        renderTray();
        notify(`Tray ${settings.store.useTray ? "visível" : "escondido"}`);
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
        toolboxActions: {},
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
    if (typeof pluginSettings.showIndicator !== "boolean") pluginSettings.showIndicator = true;
    if (typeof pluginSettings.useTray !== "boolean") pluginSettings.useTray = true;
    settings.pluginName = plugin.name;

    Plugins.plugins[plugin.name] = plugin;

    function setFake(key, value) {
        settings.store[key] = value;
        const plain = Settings.plugins[plugin.name];
        if (plain && plain[key] !== value) plain[key] = value;
        renderIndicator();
        renderTray();
        refreshToolbox();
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

    function refreshToolbox() {
        plugin.toolboxActions = {
            [`📊 Estado: ${indicatorIcon()} ${indicatorLabel()}`]: () => {},
            [`🎤 Toggle mute — ${settings.store.fakeMute ? "ON" : "OFF"}`]: toggleFakeMuteSafe,
            [`🎧 Toggle deaf — ${settings.store.fakeDeaf ? "ON" : "OFF"}`]: toggleFakeDeafSafe,
            "🔁 Re-broadcast (reanunciar estado)": refreshVoiceState,
            [`👁 Indicador — ${settings.store.showIndicator ? "visível" : "escondido"}`]: toggleIndicator,
            [`🗂 Tray ao lado da Inbox — ${settings.store.useTray ? "ON" : "OFF"}`]: toggleTray
        };
    }

    refreshToolbox();

    // Indicador/tray independentes do clique: aparecem no load e acompanham o estado sozinhos.
    renderIndicator();
    renderTray();
    setInterval(() => {
        renderIndicator();
        renderTray();
    }, 500);

    Webpack.onceReady().then(() => {
        if (PluginManager.isPluginEnabled(plugin.name) && !plugin.started) {
            PluginManager.startPlugin(plugin);
        }
        patchMediaEngineStore();
        emitStoreChange();
        renderIndicator();
    }).catch(error => logger.error("Failed to start after webpack ready", error));
})();

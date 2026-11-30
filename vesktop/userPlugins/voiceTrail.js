/*
 * VoiceTrail — Vencord user plugin (Vesktop)
 *
 * Notifies voice channel joins, leaves and moves. Includes the source channel
 * and guild name on moves/joins, plus a vanity invite when one exists.
 * Events are read from the local VOICE_STATE_UPDATES flux action, so nothing
 * is sent to Discord and no bot is involved.
 */
(() => {
    const { Api, Settings, Util, Webpack, Plugins } = Vencord;
    const { PluginManager } = Api;
    const { definePluginSettings } = Api.Settings;
    const { Logger } = Util;
    // Common stores are assigned asynchronously by Vencord. Refresh the local
    // references instead of capturing them once at user-plugin load time.
    let AuthenticationStore, ChannelRouter, ChannelStore, GuildMemberStore,
        GuildStore, IconUtils, SelectedChannelStore, UserStore, VoiceStateStore;

    function syncCommon() {
        ({
            AuthenticationStore,
            ChannelRouter,
            ChannelStore,
            GuildMemberStore,
            GuildStore,
            IconUtils,
            SelectedChannelStore,
            UserStore,
            VoiceStateStore
        } = Webpack.Common);
    }
    syncCommon();

    const NAME = "VoiceTrail";
    const logger = new Logger(NAME, "#23a55a");

    const settings = definePluginSettings({
        onlyMyCall: {
            type: 3,
            description: "Só avisar sobre a call em que você está (desligado = monitora todas as calls)",
            default: false
        },
        notifyLeave: {
            type: 3,
            description: "Notificar quando alguém sai da call",
            default: true
        },
        notifyMove: {
            type: 3,
            description: "Notificar quando alguém vai para outra call",
            default: true
        },
        notifyJoin: {
            type: 3,
            description: "Notificar quando alguém entra na call",
            default: true
        },
        includeSelf: {
            type: 3,
            description: "Notificar suas próprias entradas, saídas e mudanças",
            default: false
        },
        showOrigin: {
            type: 3,
            description: "Mostrar de qual call a pessoa veio ao entrar",
            default: true
        },
        originWindowMinutes: {
            type: 1,
            description: "Janela (em minutos) para considerar uma saída recente como origem",
            default: 10
        },
        vanityInvite: {
            type: 3,
            description: "Incluir o invite personalizado (discord.gg/...) quando o servidor tiver um",
            default: true
        }
    });

    // userId -> last known voice channel. Kept after leaving so a later join
    // can report where the person came from.
    const lastSeen = new Map();
    const lastNoticeAt = new Map();
    let myLastChannelId;
    let eventCount = 0;
    let lastEvent = "none";
    let lastResolved = "none";

    function myVoiceChannelId() {
        syncCommon();
        const me = UserStore?.getCurrentUser?.();
        const fromVoiceStore = me?.id && VoiceStateStore?.getVoiceStateForUser?.(me.id)?.channelId;
        const fromSelected = SelectedChannelStore?.getVoiceChannelId?.();
        return fromVoiceStore || fromSelected || null;
    }

    function channelInfo(channelId) {
        if (!channelId) return null;
        syncCommon();
        try {
            let channel = ChannelStore?.getChannel?.(channelId);
            let guild = channel?.guild_id ? GuildStore?.getGuild?.(channel.guild_id) : null;

            if (!channel) {
                // Voice channels from another guild are not always in ChannelStore.
                const guilds = GuildStore?.getGuilds?.() || {};
                for (const candidate of Object.values(guilds)) {
                    const found = candidate?.channels?.find?.(c => c?.id === channelId);
                    if (found) {
                        channel = found;
                        guild = candidate;
                        break;
                    }
                }
            }

            if (!channel) {
                return { id: channelId, name: `canal ${String(channelId).slice(-4)}`, guildName: "", guildId: null };
            }

            return {
                id: channelId,
                name: channel.name || "canal sem nome",
                guildName: guild?.name || "",
                guildId: channel.guild_id || guild?.id || null
            };
        } catch (error) {
            logger.warn("Failed to resolve channel", error);
            return null;
        }
    }

    function formatChannel(info) {
        if (!info) return "uma call";
        return info.guildName ? `#${info.name} (${info.guildName})` : `#${info.name}`;
    }

    function displayName(userId, guildId) {
        const user = UserStore.getUser(userId);
        if (!user) return "Alguém";
        try {
            const nick = guildId ? GuildMemberStore.getNick(guildId, userId) : null;
            if (nick) return nick;
        } catch {}
        return user.globalName || user.username || "Alguém";
    }

    function inviteSuffix(guildId) {
        if (!settings.store.vanityInvite || !guildId) return "";
        try {
            const code = GuildStore.getGuild(guildId)?.vanityURLCode;
            return code ? ` · discord.gg/${code}` : "";
        } catch {
            return "";
        }
    }

    function remember(userId, channelId, guildId) {
        lastSeen.set(userId, { channelId, guildId, at: Date.now() });
    }

    function recentOrigin(userId, currentChannelId) {
        const entry = lastSeen.get(userId);
        if (!entry || entry.channelId === currentChannelId) return null;
        const windowMs = Math.max(0, Number(settings.store.originWindowMinutes) || 0) * 60000;
        if (Date.now() - entry.at > windowMs) return null;
        return channelInfo(entry.channelId);
    }

    function notify({ title, body, color, userId, channelId }) {
        syncCommon();
        const now = Date.now();
        if (userId && now - (lastNoticeAt.get(userId) || 0) < 1500) return;
        if (userId) lastNoticeAt.set(userId, now);

        let icon;
        try {
            const user = userId && UserStore.getUser(userId);
            if (user) icon = IconUtils.getUserAvatarURL(user, true);
        } catch {}

        const data = {
            title,
            body,
            color,
            icon,
            onClick: channelId
                ? () => {
                    try {
                        ChannelRouter.transitionToChannel(channelId);
                    } catch {}
                }
                : undefined
        };

        try {
            if (typeof Api.Notifications?.showNotification === "function") {
                Api.Notifications.showNotification(data).catch(error =>
                    logger.warn("Failed to show notification", error)
                );
            } else {
                Webpack.Common.showToast({ text: `${title} — ${body}` });
            }
        } catch (error) {
            logger.warn("Failed to show notification", error);
        }
    }

    // Discord reports channelId === oldChannelId for the local user when moving,
    // so the previous channel has to be tracked manually (same workaround VcNarrator uses).
    function getChange(state, isMe) {
        let { channelId, oldChannelId } = state;
        if (isMe && channelId !== myLastChannelId) {
            oldChannelId = myLastChannelId;
            myLastChannelId = channelId;
        }
        if (channelId !== oldChannelId) {
            if (channelId) return { type: oldChannelId ? "move" : "join", to: channelId, from: oldChannelId };
            if (oldChannelId) return { type: "leave", to: null, from: oldChannelId };
        }
        return null;
    }

    function handleState(state) {
        try {
            syncCommon();
            const myId = UserStore.getCurrentUser()?.id;
            const isMe = state.userId === myId;

            const sessionId = AuthenticationStore?.getSessionId?.();
            if (isMe && sessionId && state.sessionId && state.sessionId !== sessionId) return;

            // Always track the local channel so toggling self-notifications on
            // later cannot misclassify the first event as a join.
            const change = getChange(state, isMe);
            if (!change) return;
            lastEvent = `${change.type} user=${state.userId} from=${change.from || "-"} to=${change.to || "-"}`;
            if (isMe && !settings.store.includeSelf) return;

            if (settings.store.onlyMyCall && !isMe) {
                const myVoiceId = myVoiceChannelId();
                if (change.to !== myVoiceId && change.from !== myVoiceId) return;
            }

            const toInfo = channelInfo(change.to);
            const fromInfo = channelInfo(change.from);
            lastResolved = `from=${formatChannel(fromInfo)} to=${formatChannel(toInfo)}`;
            const guildId = toInfo?.guildId || fromInfo?.guildId || null;
            const who = displayName(state.userId, guildId);
            const store = settings.store;

            if (change.type === "leave") {
                if (!store.notifyLeave) return;
                remember(state.userId, change.from, fromInfo?.guildId);
                notify({
                    title: `🔉 ${who} saiu da call`,
                    body: `Saiu de ${formatChannel(fromInfo)}${inviteSuffix(fromInfo?.guildId)}`,
                    color: "#faa61a",
                    userId: state.userId,
                    channelId: change.from
                });
                return;
            }

            if (change.type === "move") {
                if (!store.notifyMove) return;
                remember(state.userId, change.to, toInfo?.guildId);
                notify({
                    title: `↪️ ${who} mudou de call`,
                    body: `${formatChannel(fromInfo)} → ${formatChannel(toInfo)}${inviteSuffix(toInfo?.guildId)}`,
                    color: "#5865f2",
                    userId: state.userId,
                    channelId: change.to
                });
                return;
            }

            if (!store.notifyJoin) return;
            const origin = fromInfo || (store.showOrigin ? recentOrigin(state.userId, change.to) : null);
            remember(state.userId, change.to, toInfo?.guildId);
            notify({
                title: `🔊 ${who} entrou na call`,
                body: `Entrou em ${formatChannel(toInfo)}${origin ? ` · veio de ${formatChannel(origin)}` : ""}${inviteSuffix(toInfo?.guildId)}`,
                color: "#23a55a",
                userId: state.userId,
                channelId: change.to
            });
        } catch (error) {
            logger.error("Failed to handle voice state", error);
        }
    }

    const plugin = {
        name: NAME,
        description: "Notifica quem entrou, saiu ou mudou de call, mostrando de onde veio e para onde foi.",
        tags: ["Voice", "Utility"],
        settings,

        flux: {
            VOICE_STATE_UPDATES(data) {
                const states = data?.voiceStates;
                if (!Array.isArray(states)) return;
                eventCount += states.length;
                for (const state of states) handleState(state);
            }
        },

        start() {
            logger.info("watching voice state updates");
        },

        toolboxActions: {
            "VoiceTrail: diagnóstico": () => {
                syncCommon();
                const info = [
                    `enabled=${PluginManager.isPluginEnabled(NAME)}`,
                    `started=${!!plugin.started}`,
                    `events=${eventCount}`,
                    `last=${lastEvent}`,
                    `names=${lastResolved}`,
                    `myCall=${myVoiceChannelId() || "none"}`,
                    `selStore=${typeof SelectedChannelStore?.getVoiceChannelId}`,
                    `voiceStore=${typeof VoiceStateStore?.getVoiceStateForUser}`,
                    `onlyMyCall=${settings.store.onlyMyCall}`,
                    `notifyLeave=${settings.store.notifyLeave}`,
                    `notifyMove=${settings.store.notifyMove}`,
                    `notifyJoin=${settings.store.notifyJoin}`,
                    `notifApi=${typeof Api.Notifications?.showNotification}`
                ].join(" | ");
                logger.info(info);
                Webpack.Common.showToast({ text: info });
            },
            "VoiceTrail: testar notificação": () => notify({
                title: "🔊 VoiceTrail",
                body: "Notificação de teste — plugin ativo.",
                color: "#23a55a"
            }),
            "VoiceTrail: só minha call (toggle)": () => {
                settings.store.onlyMyCall = !settings.store.onlyMyCall;
            },
            "VoiceTrail: incluir a mim (toggle)": () => {
                settings.store.includeSelf = !settings.store.includeSelf;
            }
        }
    };

    Plugins.plugins[NAME] = plugin;

    // User plugins are loaded after Vencord's settings init pass, so bind the
    // settings object and seed defaults manually. Without this, settings.store
    // is empty and every notification toggle reads as undefined.
    settings.pluginName = NAME;
    const cfg = (Settings.plugins[NAME] ??= {});
    for (const [key, def] of Object.entries(settings.def)) {
        if (cfg[key] === undefined && "default" in def) cfg[key] = def.default;
    }

    Webpack.onceReady.then(() => {
        try {
            if (PluginManager.isPluginEnabled(NAME) && !plugin.started) {
                PluginManager.startPlugin(plugin);
            }
            // startPlugin only subscribes flux when the global subscription
            // pass already ran. Force it here; duplicate calls are ignored.
            const dispatcher = Webpack.Common.FluxDispatcher;
            if (dispatcher) PluginManager.subscribePluginFluxEvents?.(plugin, dispatcher);
        } catch (error) {
            logger.warn("Failed to start plugin", error);
        }
    }).catch(error => logger.error("Webpack never became ready", error));
})();

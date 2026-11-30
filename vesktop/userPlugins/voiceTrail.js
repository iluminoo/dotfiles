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
        GuildStore, IconUtils, RestAPI, SelectedChannelStore, UserStore, VoiceStateStore;

    function syncCommon() {
        ({
            AuthenticationStore,
            ChannelRouter,
            ChannelStore,
            GuildMemberStore,
            GuildStore,
            IconUtils,
            RestAPI,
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
            description: "Só avisar sobre a sua call (desligado = monitora todas as calls)",
            default: true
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

    // Own-call detection must be explicit: callers need to know whether the id
    // is real or unknown, otherwise a null id silently disables filtering.
    function resolveMyCall() {
        syncCommon();
        const me = UserStore?.getCurrentUser?.();
        const fromVoiceStore = me?.id ? VoiceStateStore?.getVoiceStateForUser?.(me.id)?.channelId : null;
        if (fromVoiceStore) return { id: fromVoiceStore, source: "voiceStore" };
        const fromSelected = SelectedChannelStore?.getVoiceChannelId?.();
        if (fromSelected) return { id: fromSelected, source: "selectedStore" };
        // Tracked by getChange() for the local user, survives store gaps.
        if (myLastChannelId) return { id: myLastChannelId, source: "tracked" };
        return { id: null, source: "unknown" };
    }

    // Channels from guilds the user is not in never reach the local stores.
    // Persist every name we do learn and try Discord's public guild data as a
    // last resort, so notifications still name channels in foreign servers.
    const CACHE_KEY = "vc-voicetrail-channel-cache";
    let channelCache = new Map();
    try {
        const raw = localStorage.getItem(CACHE_KEY);
        if (raw) channelCache = new Map(JSON.parse(raw));
    } catch {}

    function persistChannelCache() {
        try {
            localStorage.setItem(CACHE_KEY, JSON.stringify(Array.from(channelCache.entries()).slice(-800)));
        } catch {}
    }

    function cacheChannel(info) {
        // DM names depend on live recipients; caching them would let a stale
        // entry render as a guild channel later.
        if (!info?.id || !info.name || info.isDm) return;
        channelCache.set(info.id, {
            name: info.name,
            guildName: info.guildName || "",
            guildId: info.guildId || null,
            at: Date.now()
        });
        persistChannelCache();
    }

    // "DM com Fulano" for 1:1 DMs and group DMs. Recipients may be hydrated
    // user objects or raw ids depending on the store shape.
    function dmChannelName(channel) {
        syncCommon();
        const recipients = channel?.recipients;
        const list = Array.isArray(recipients)
            ? recipients
            : recipients && typeof recipients === "object"
                ? Object.values(recipients)
                : [];
        for (const entry of list) {
            const user = typeof entry === "string" ? UserStore?.getUser?.(entry) : entry;
            const name = user?.globalName || user?.username;
            if (name) return `DM com ${name}`;
        }
        return "DM";
    }

    function channelInfo(channelId) {
        if (!channelId) return null;
        syncCommon();
        const cached = channelCache.get(channelId);
        try {
            let channel = ChannelStore?.getChannel?.(channelId);
            let guild = channel?.guild_id ? GuildStore?.getGuild?.(channel.guild_id) : null;

            if (!channel) {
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

            // DM (type 1), group DM (type 3) or any recipient-bearing channel.
            // These have no guild, so guild widget/preview lookups never apply.
            const isDm = !!channel && (
                channel.type === 1 ||
                channel.type === 3 ||
                Array.isArray(channel.recipients) ||
                !channel.guild_id
            );
            if (isDm) {
                return {
                    id: channelId,
                    name: dmChannelName(channel),
                    guildName: "",
                    guildId: null,
                    needsRemote: false,
                    isDm: true
                };
            }

            const name = channel?.name || cached?.name || "";
            const guildId = channel?.guild_id || guild?.id || cached?.guildId || null;
            const info = {
                id: channelId,
                name: name || "canal sem nome",
                guildName: guild?.name || cached?.guildName || "",
                guildId,
                needsRemote: !name
            };
            if (name) cacheChannel(info);
            return info;
        } catch (error) {
            logger.warn("Failed to resolve channel", error);
            return cached
                ? { id: channelId, name: cached.name, guildName: cached.guildName || "", guildId: cached.guildId || null, needsRemote: false }
                : null;
        }
    }

    const guildDataCache = new Map();
    const guildInflight = new Map();

    async function fetchGuildData(guildId) {
        if (!guildId) return null;
        if (guildDataCache.has(guildId)) return guildDataCache.get(guildId);
        if (guildInflight.has(guildId)) return guildInflight.get(guildId);

        const promise = (async () => {
            for (const url of [`/guilds/${guildId}/widget.json`, `/guilds/${guildId}/preview`]) {
                try {
                    const res = await RestAPI.get({ url });
                    const body = res?.body;
                    if (body?.channels) {
                        return { name: body.name || "", channels: body.channels, invite: body.instant_invite || "" };
                    }
                } catch {}
            }
            return null;
        })();

        guildInflight.set(guildId, promise);
        const result = await promise;
        guildInflight.delete(guildId);
        guildDataCache.set(guildId, result);
        return result;
    }

    async function resolveChannelInfo(channelId, preferredGuildId) {
        const info = channelInfo(channelId);
        if (!info || !info.needsRemote) return info;

        const guildId = info.guildId || preferredGuildId;
        // No guild anywhere: an unhydrated DM/group DM call.
        if (!guildId) {
            return { id: info.id, name: "DM", guildName: "", guildId: null, needsRemote: false, isDm: true };
        }

        const guild = await fetchGuildData(guildId);
        const remoteChannel = guild?.channels?.find?.(c => c?.id === channelId);
        if (remoteChannel?.name) {
            const resolved = {
                id: channelId,
                name: remoteChannel.name,
                guildName: guild.name || info.guildName || "",
                guildId,
                needsRemote: false
            };
            cacheChannel(resolved);
            return resolved;
        }
        return info;
    }

    function formatChannel(info) {
        if (!info) return "uma call";
        if (info.isDm) return info.name || "DM";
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

    function inviteSuffix(info) {
        if (!settings.store.vanityInvite || !info || info.isDm) return "";
        const guildId = info.guildId;
        if (!guildId) return "";
        try {
            const code = GuildStore.getGuild(guildId)?.vanityURLCode;
            if (code) return ` · discord.gg/${code}`;
            const invite = guildDataCache.get(guildId)?.invite;
            if (invite) {
                return ` · ${String(invite).replace(/^https?:\/\/(discord\.gg|discord\.com\/invite)\//i, "discord.gg/")}`;
            }
        } catch {}
        return "";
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
                const myCall = resolveMyCall();
                // No known own channel: cannot prove the event touches our
                // call, so stay silent instead of leaking other servers.
                if (!myCall.id) return;
                if (change.to !== myCall.id && change.from !== myCall.id) return;
            }

            void notifyChange(change, state);
        } catch (error) {
            logger.error("Failed to handle voice state", error);
        }
    }

    async function notifyChange(change, state) {
        try {
            syncCommon();
            const preferredGuildId = state.guildId || VoiceStateStore?.getVoiceStateForUser?.(state.userId)?.guildId;
            const previousGuildId = lastSeen.get(state.userId)?.guildId;
            const toInfo = await resolveChannelInfo(change.to, preferredGuildId);
            const fromInfo = await resolveChannelInfo(change.from, previousGuildId || preferredGuildId);
            lastResolved = `from=${formatChannel(fromInfo)} to=${formatChannel(toInfo)}`;

            const guildId = toInfo?.guildId || fromInfo?.guildId || preferredGuildId || null;
            const who = displayName(state.userId, guildId);
            const store = settings.store;

            if (change.type === "leave") {
                if (!store.notifyLeave) return;
                remember(state.userId, change.from, fromInfo?.guildId || preferredGuildId);
                notify({
                    title: `🔉 ${who} saiu da call`,
                    body: `Saiu de ${formatChannel(fromInfo)}${inviteSuffix(fromInfo)}`,
                    color: "#faa61a",
                    userId: state.userId,
                    channelId: change.from
                });
                return;
            }

            if (change.type === "move") {
                if (!store.notifyMove) return;
                remember(state.userId, change.to, toInfo?.guildId || preferredGuildId);
                notify({
                    title: `↪️ ${who} mudou de call`,
                    body: `${formatChannel(fromInfo)} → ${formatChannel(toInfo)}${inviteSuffix(toInfo)}`,
                    color: "#5865f2",
                    userId: state.userId,
                    channelId: change.to
                });
                return;
            }

            if (!store.notifyJoin) return;
            const origin = fromInfo || (store.showOrigin ? recentOrigin(state.userId, change.to) : null);
            remember(state.userId, change.to, toInfo?.guildId || preferredGuildId);
            notify({
                title: `🔊 ${who} entrou na call`,
                body: `Entrou em ${formatChannel(toInfo)}${origin ? ` · veio de ${formatChannel(origin)}` : ""}${inviteSuffix(toInfo)}`,
                color: "#23a55a",
                userId: state.userId,
                channelId: change.to
            });
        } catch (error) {
            logger.error("Failed to notify voice change", error);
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
                const myCall = resolveMyCall();
                const info = [
                    `enabled=${PluginManager.isPluginEnabled(NAME)}`,
                    `started=${!!plugin.started}`,
                    `events=${eventCount}`,
                    `last=${lastEvent}`,
                    `names=${lastResolved}`,
                    `myCall=${myCall.id || "none"}`,
                    `myCallSource=${myCall.source}`,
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
    // Older installs saved onlyMyCall=false from the fallback debugging pass.
    if (cfg.scopedToMyCall !== true) {
        cfg.onlyMyCall = true;
        cfg.scopedToMyCall = true;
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

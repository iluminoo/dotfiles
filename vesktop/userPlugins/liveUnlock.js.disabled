(() => {
    const { Api, Util, Webpack, Plugins, Settings } = Vencord;
    const { Logger } = Util;
    const { PluginManager } = Api;

    const logger = new Logger("LiveUnlock", "#5865f2");

    const VIDEO_GUARD_PATCH = {
        find: "\"2026-08-video-guard\"",
        replacement: {
            match: /(?<=name:"2026-08-video-guard".{0,100}?)variations:\{.{0,120}?\}\}(?=\}\))/,
            replace: "variations:{}"
        }
    };

    let registered = false;
    try {
        if (typeof Plugins.addPatch === "function") {
            Plugins.addPatch(VIDEO_GUARD_PATCH, "LiveUnlock");
        } else {
            VIDEO_GUARD_PATCH.plugin = "LiveUnlock";
            Vencord.WebpackPatcher.patches.push(VIDEO_GUARD_PATCH);
        }
        registered = true;
        logger.info("video-guard variations patch registered");
    } catch (error) {
        logger.error("Failed to register video-guard patch", error);
    }

    function diagnose() {
        const patches = Vencord.WebpackPatcher.patches.filter(p => p.plugin === "LiveUnlock");
        const lines = [
            `patch registrado: ${registered}`,
            `patches ativos no WebpackPatcher: ${patches.length}`,
            `webpack pronto: ${Webpack.cache ? "sim" : "aguardando"}`
        ];
        const text = lines.join(" | ");
        logger.info(text);
        try {
            Webpack.Common.showToast({ text: `LiveUnlock: ${text}`, variant: registered ? "success" : "critical" });
        } catch {
            logger.info(text);
        }
    }

    const plugin = {
        name: "LiveUnlock",
        description: "Libera Go Live/câmera removendo as variações do experimento 2026-08-video-guard.",
        tags: ["Voice", "Utility"],
        toolboxActions: {
            "LiveUnlock: status do patch": diagnose
        },
        start() {
            logger.info("LiveUnlock started");
        }
    };

    const pluginSettings = (Settings.plugins[plugin.name] ??= {});
    if (typeof pluginSettings.enabled !== "boolean") pluginSettings.enabled = true;

    Plugins.plugins[plugin.name] = plugin;

    Webpack.onceReady().then(() => {
        if (PluginManager.isPluginEnabled(plugin.name) && !plugin.started) {
            PluginManager.startPlugin(plugin);
        }
    }).catch(error => logger.error("Failed to start after webpack ready", error));
})();

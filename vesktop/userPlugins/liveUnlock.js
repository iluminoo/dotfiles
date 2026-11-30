(() => {
    const { Api, Util, Webpack, Plugins, Settings } = Vencord;
    const { Logger } = Util;

    const logger = new Logger("LiveUnlock", "#5865f2");
    const REGIONS = ["", "us-east", "us-west", "europe", "brazil", "singapore", "australia"];

    const cfg = (Settings.plugins.LiveUnlock ??= {});
    if (typeof cfg.streamRegion !== "string") cfg.streamRegion = "";
    if (cfg.streamRegion === "brazil" && cfg.regionMigratedAutomatic !== true) {
        cfg.streamRegion = "";
        cfg.regionMigratedAutomatic = true;
    }

    function regionLabel() {
        return cfg.streamRegion || "automático (mesmo da call)";
    }

    function pickStreamRegion(fallback) {
        return typeof cfg.streamRegion === "string" && cfg.streamRegion.length > 0
            ? cfg.streamRegion
            : fallback;
    }

    function notify(text) {
        try {
            Webpack.Common.showToast({ text: `LiveUnlock: ${text}`, variant: "success" });
        } catch {
            logger.info(text);
        }
    }

    function cycleRegion() {
        const index = REGIONS.indexOf(cfg.streamRegion);
        cfg.streamRegion = REGIONS[(index + 1) % REGIONS.length];
        notify(`região de stream: ${regionLabel()} — recoloque a tela se já estava transmitindo`);
    }

    function diagnose() {
        const patches = Vencord.WebpackPatcher.patches.filter(p => p.plugin === "LiveUnlock");
        const text = `patches=${patches.length}/2 | região=${regionLabel()}`;
        logger.info(text);
        notify(text);
    }

    const plugin = {
        name: "LiveUnlock",
        description: "Libera Go Live/câmera no Brasil e escolhe a região da stream.",
        tags: ["Voice", "Utility"],
        pickStreamRegion,
        toolboxActions: {
            "LiveUnlock: status": diagnose,
            "LiveUnlock: trocar região de stream": cycleRegion
        }
    };

    const VIDEO_GUARD_PATCH = {
        find: "\"2026-08-video-guard\"",
        replacement: {
            match: /(?<=name:"2026-08-video-guard".{0,100}?)variations:\{.{0,120}?\}\}(?=\}\))/,
            replace: "variations:{}"
        }
    };

    const STREAM_REGION_PATCH = {
        find: ".STREAM_CREATE,{type:",
        replacement: {
            match: /(?<=\.STREAM_CREATE,\{.{0,80}?preferred_region:)\i/,
            replace: "$self.pickStreamRegion($&)"
        }
    };

    Plugins.plugins[plugin.name] = plugin;

    for (const patch of [VIDEO_GUARD_PATCH, STREAM_REGION_PATCH]) {
        try {
            if (typeof Plugins.addPatch === "function") {
                Plugins.addPatch(patch, plugin.name);
            } else {
                patch.plugin = plugin.name;
                Vencord.WebpackPatcher.patches.push(patch);
            }
        } catch (error) {
            logger.error("Falha ao registrar patch", error);
        }
    }
})();

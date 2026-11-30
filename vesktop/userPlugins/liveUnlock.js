(() => {
    const { Api, Util, Webpack, Plugins, Settings } = Vencord;
    const { PluginManager } = Api;
    const { Logger } = Util;

    const logger = new Logger("LiveUnlock", "#5865f2");
    const REGIONS = ["us-east", "us-west", "europe", "singapore", "australia", ""];

    const cfg = (Settings.plugins.LiveUnlock ??= {});
    if (typeof cfg.streamRegion !== "string") cfg.streamRegion = "us-east";

    let registeredPatches = 0;
    const runtimePatches = { apex: false, media: false, region: false };

    function regionLabel() {
        return cfg.streamRegion || "automático (mesmo da call)";
    }

    function pickStreamRegion(fallback) {
        const region = cfg.streamRegion;
        return typeof region === "string" && region.length > 0 ? region : fallback;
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

    const plugin = {
        name: "LiveUnlock",
        description: "Libera Go Live/câmera no Brasil e força a região de stream usada pelo GoLiveBypass.",
        tags: ["Voice", "Utility"],
        pickStreamRegion,
        toolboxActions: {
            "LiveUnlock: status": diagnose,
            "LiveUnlock: trocar região de stream": cycleRegion
        },
        start() {
            applyRuntimePatches();
            logger.info("LiveUnlock started");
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

    function registerPatch(patch) {
        try {
            if (typeof Plugins.addPatch === "function") {
                Plugins.addPatch(patch, plugin.name);
            } else {
                patch.plugin = plugin.name;
                Vencord.WebpackPatcher.patches.push(patch);
            }
            registeredPatches++;
        } catch (error) {
            logger.error("Falha ao registrar patch", error);
        }
    }

    registerPatch(VIDEO_GUARD_PATCH);
    registerPatch(STREAM_REGION_PATCH);
    Plugins.plugins[plugin.name] = plugin;

    function applyRuntimePatches() {
        try {
            const apex = Webpack.findByProps("getServerAssignment");
            if (apex && typeof apex.getServerAssignment === "function" && !apex.__liveUnlock) {
                const original = apex.getServerAssignment;
                apex.getServerAssignment = function (kind, unitId, name, ...rest) {
                    if (name === "2026-08-video-guard") return null;
                    return original.call(this, kind, unitId, name, ...rest);
                };
                apex.__liveUnlock = true;
                runtimePatches.apex = true;
            }
        } catch (error) {
            logger.warn("Falha no patch do ApexExperimentStore", error);
        }

        try {
            const media = Webpack.findByProps("supportsInApp", "supports");
            if (media && typeof media.supportsInApp === "function" && !media.__liveUnlock) {
                const originalInApp = media.supportsInApp;
                const originalSupports = media.supports;
                media.supportsInApp = function (kind, ...rest) {
                    if (kind === "VIDEO" || kind === "DESKTOP_CAPTURE") return true;
                    return originalInApp.call(this, kind, ...rest);
                };
                if (typeof originalSupports === "function") {
                    media.supports = function (kind, ...rest) {
                        if (kind === "VIDEO" || kind === "DESKTOP_CAPTURE") return true;
                        return originalSupports.call(this, kind, ...rest);
                    };
                }
                media.__liveUnlock = true;
                runtimePatches.media = true;
            }
        } catch (error) {
            logger.warn("Falha no patch do MediaEngineStore", error);
        }

        try {
            const regionStore = Webpack.findByProps("getPreferredRegion", "getPreferredRegions");
            if (regionStore && !regionStore.__liveUnlock) {
                const saved = {
                    getPreferredRegion: regionStore.getPreferredRegion,
                    getPreferredRegions: regionStore.getPreferredRegions,
                    shouldIncludePreferredRegion: regionStore.shouldIncludePreferredRegion
                };
                if (
                    typeof saved.getPreferredRegion === "function" &&
                    typeof saved.getPreferredRegions === "function"
                ) {
                    regionStore.getPreferredRegion = function () {
                        return cfg.streamRegion || saved.getPreferredRegion.call(this);
                    };
                    regionStore.getPreferredRegions = function () {
                        if (!cfg.streamRegion) return saved.getPreferredRegions.call(this);
                        return [cfg.streamRegion, ...(saved.getPreferredRegions.call(this) ?? []).filter(r => r !== cfg.streamRegion)];
                    };
                    if (typeof saved.shouldIncludePreferredRegion === "function") {
                        regionStore.shouldIncludePreferredRegion = function () {
                            return Boolean(cfg.streamRegion) || saved.shouldIncludePreferredRegion.call(this);
                        };
                    }
                    regionStore.__liveUnlock = true;
                    runtimePatches.region = true;
                }
            }
        } catch (error) {
            logger.warn("Falha no patch de região", error);
        }
    }

    function diagnose() {
        const patches = Vencord.WebpackPatcher.patches.filter(p => p.plugin === "LiveUnlock");
        const text = [
            `patches=${registeredPatches}/${2}`,
            `ativos=${patches.length}`,
            `apex=${runtimePatches.apex}`,
            `media=${runtimePatches.media}`,
            `região=${runtimePatches.region}`,
            `stream=${regionLabel()}`
        ].join(" | ");
        logger.info(text);
        notify(text);
    }

    Webpack.onceReady().then(() => {
        applyRuntimePatches();
        if (PluginManager.isPluginEnabled(plugin.name) && !plugin.started) {
            PluginManager.startPlugin(plugin);
        }
    }).catch(error => logger.error("Falha ao iniciar LiveUnlock", error));
})();

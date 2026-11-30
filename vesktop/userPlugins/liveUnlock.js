(() => {
    const { Util, Webpack, Plugins, Settings } = Vencord;
    const { Logger } = Util;

    const logger = new Logger("LiveUnlock", "#5865f2");
    const REGIONS = ["argentina", "us-east", "us-west", "europe", "brazil", "singapore", "australia"];

    // Discord nao expoe um region id "argentina". O rotulo existe só na toolbox e
    // é resolvido para us-east, o menor caminho funcional para o Sul do Brasil.
    const REGION_IDS = {
        argentina: "us-east",
        europe: "europe",
        brazil: "brazil"
    };

    const cfg = (Settings.plugins.LiveUnlock ??= {});
    if (typeof cfg.blockBrazil !== "boolean") cfg.blockBrazil = true;
    if (cfg.streamRegion !== "argentina" && cfg.regionMigratedArgentina !== true) {
        cfg.streamRegion = "argentina";
        cfg.regionMigratedArgentina = true;
    }

    let effectiveRegion = "us-east";

    function label(region) {
        return region || "automático (mesmo da call)";
    }

    function resolveRegion(value) {
        if (typeof value !== "string") return "";
        return REGION_IDS[value] ?? value.trim();
    }

    function blockRegion(id) {
        return cfg.blockBrazil && id === "brazil" ? "us-east" : id;
    }

    function pickStreamRegion(fallback) {
        const configured = blockRegion(resolveRegion(cfg.streamRegion));
        const chosen = configured || blockRegion(resolveRegion(fallback)) || "us-east";
        effectiveRegion = chosen;
        return chosen;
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
        notify(`região: ${label(cfg.streamRegion)} → envia ${pickStreamRegion("brazil")} — recoloque a tela se já estava transmitindo`);
    }

    function toggleBlockBrazil() {
        cfg.blockBrazil = !cfg.blockBrazil;
        notify(`bloqueio Brazil: ${cfg.blockBrazil ? "ON" : "OFF"} — envia ${pickStreamRegion("brazil")}`);
    }

    function diagnose() {
        const patches = Vencord.WebpackPatcher.patches.filter(p => p.plugin === "LiveUnlock");
        pickStreamRegion("brazil");
        const text = `patches=${patches.length}/2 | região=${label(cfg.streamRegion)} | envia=${effectiveRegion} | bloqueia Brazil=${cfg.blockBrazil ? "ON" : "OFF"}`;
        logger.info(text);
        notify(text);
    }

    const plugin = {
        name: "LiveUnlock",
        description: "Libera Go Live/câmera e mantém a stream fora da região Brazil.",
        tags: ["Voice", "Utility"],
        pickStreamRegion,
        toolboxActions: {
            "LiveUnlock: status": diagnose,
            "LiveUnlock: trocar região de stream": cycleRegion,
            "LiveUnlock: bloquear Brazil (toggle)": toggleBlockBrazil,
            "LiveUnlock: dica erro 2012": () => notify("2012 = timeout de vídeo de quem assiste. Peça 720p/30fps, pare e reopen a stream; aqui dá Ctrl+R antes.")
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

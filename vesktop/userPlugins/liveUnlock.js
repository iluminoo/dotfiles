(() => {
    const { Webpack, Util } = Vencord;
    const { Logger } = Util;

    const logger = new Logger("LiveUnlock", "#5865f2");
    let applied = false;

    function forceVideoEnabled() {
        if (applied) return;

        const guard = Webpack.findByCode("2026-08-video-guard");
        const flag = guard?.k;
        if (!flag || typeof flag.getConfig !== "function") {
            logger.error("Video guard flag not found");
            return;
        }

        const originalGetConfig = flag.getConfig.bind(flag);
        flag.getConfig = options => {
            const config = originalGetConfig(options) ?? {};
            return { ...config, videoEnabled: true };
        };

        applied = true;
        logger.info("Forced videoEnabled=true for 2026-08-video-guard");
    }

    Webpack.onceReady().then(forceVideoEnabled).catch(error => {
        logger.error("Failed to apply video unlock", error);
    });
})();

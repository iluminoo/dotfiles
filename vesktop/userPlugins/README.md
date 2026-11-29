# Vesktop user plugins

Drop `.js` or `.cjs` files here and restart Vesktop. Each file runs in the Discord renderer after Vencord loads.

A plugin file can register itself with:

```js
Vencord.Plugins.plugins.MyPlugin = {
    name: "MyPlugin",
    description: "What it does",
    start() {},
    stop() {}
};
```

Use `Vencord.Api`, `Vencord.Util`, `Vencord.Webpack`, `Vencord.Plugins` and `Vencord.Settings` to access Vencord APIs. The `FakeDeafen.js` file is an example.

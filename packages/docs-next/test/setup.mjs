// Node --import preload that registers the CSS-ignoring loader hook (see
// ./ignore-css.mjs) before the test files import the source modules. Registered
// after tsx so the hook chain intercepts `.css` first and delegates TS/TSX to
// tsx.
import { register } from "node:module";

register("./ignore-css.mjs", import.meta.url);
register("./mock-next-navigation.mjs", import.meta.url);
register("./bundler-env.mjs", import.meta.url);

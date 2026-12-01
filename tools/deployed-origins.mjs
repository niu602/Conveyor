// The origins this repository is currently switched to, for tests.
//
// A test that hard-codes http://localhost:8085 passes before the deploy switch and fails
// after it, which would make the deployed source look broken. Reading deploy.json instead
// keeps the assertion real — the code's literals must still match the one source of truth —
// while letting the same suite run before and after `deploy-origins.mjs --apply`.
import { readFile } from "node:fs/promises";

const config = JSON.parse(await readFile(new URL("../deploy.json", import.meta.url), "utf8"));

/** The deployed origins: pizza, courier and desk. */
export const ORIGINS = config.origins;

/** The two model routers: the site's own gateway and the visitor's own-key endpoint. */
export const ROUTERS = config.routers;
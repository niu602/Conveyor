// Pages Functions entry — the primary deployment form of the counter-worker desk.
//
// Advanced mode: a directory named _worker.js with this index.js is what Cloudflare
// Pages serves as the project's Functions. The desk answers under /api; everything else
// falls through to the static bundle (ASSETS). This mirrors the Conveyor courier site's
// packed _worker.js, which is the form the live desk runs on.
import desk from "../worker/index.js";

export default {
  /**
   * :param request: The incoming request.
   * :param env: The bindings: ASSETS (the static bundle), and the desk's env (vars and
   *   secrets — RECEIPT_PRIVATE_KEY among them, never committed).
   * :param ctx: The execution context, passed through untouched.
   * :return: A promise of the response.
   */
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";
    if (path === "/api" || path.startsWith("/api/")) {
      return desk.fetch(request, env, ctx);
    }
    return env.ASSETS.fetch(request);
  },
};

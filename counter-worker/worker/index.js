// The desk's HTTP surface: quote, idempotent dispatch, outcome read-back, jobs, the
// delivered transition and its completion receipt, and the published receipt keys. One
// router, no site state beyond the store.
//
// Interface discipline with @niuzisen/counter-kit, demonstrated here:
//   - the worker imports the kit; the kit imports nothing from this project;
//   - idempotency keys are derived here, on the desk side, and reach the kit as opaque
//     strings (requestDigest and the read-back are the kit's; the key itself is not);
//   - signing is the kit's WebCrypto code, the private key only in the environment.
import { deskFetch } from "./desk.js";

/**
 * :param request: The incoming request.
 * :param env: The bindings (store, signer env, ASSETS passthrough).
 * :param ctx: The execution context, passed through untouched.
 * :return: A promise of the response.
 */
export async function fetch(request, env, ctx) {
  return deskFetch(request, env, ctx);
}

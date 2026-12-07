// Idempotent writes with an unknown-outcome state machine.
//
// Pure decision logic, zero dependencies. The kit never computes or interprets an
// idempotency key: the integrating site derives the key (it names one transaction) and
// passes it through as an opaque string. What the kit owns is the reading of answers:
// one read settles into recorded / absent / unknown, and the read-back loop keeps the
// three endings apart until the checking budget runs out.
//
// Ported from the Conveyor courier site's DispatchWindow.settle / confirmOutcome and
// CourierDesk.requestDigest (docs/m2-unknown.md): same three outcomes, same
// consecutive-absent rule, same read-back delays. The network read itself is injected
// by the caller, so this module stays pure and testable.

/** The read-back budget: one read now, then these waits before the next. */
export const POLL_DELAYS = [5000, 10000, 15000, 15000];

/** Consecutive "nothing recorded" reads that confirm an absence. */
export const ABSENT_READS = 2;

/**
 * Fingerprint the transaction a dispatch names, so a replay under a key that already
 * landed can be told apart from a second, different transaction under the same key.
 *
 * :param args: The dispatch arguments.
 * :return: The digest string.
 */
export function requestDigest(args) {
  const fee = args?.expectedFeeCents ?? args?.feeCents ?? "";
  return [
    String(args?.quoteId || ""),
    String(args?.pizzaOrderRef || ""),
    String(args?.dropZone || ""),
    String(args?.parcelSize || ""),
    String(args?.itemCount ?? ""),
    String(fee),
  ].join("|");
}

/**
 * Settle one read of a dispatch's outcome.
 *
 * A refusal or a lost read is not an answer about the job: it means the read did not
 * settle it, so it stays unknown. "recorded" must be an explicit boolean — a body that
 * leaves it out has not said whether the job landed, and guessing "absent" would
 * invite a second send.
 *
 * :param answer: The desk's read answer, or null when the read failed.
 * :return: {outcome: "recorded"|"absent"|"unknown", job?}.
 */
export function settleOutcome(answer) {
  if (!answer || answer.ok !== true) {
    return { outcome: "unknown" };
  }
  if (typeof answer.recorded !== "boolean") {
    return { outcome: "unknown" };
  }
  if (answer.recorded === false) {
    return { outcome: "absent" };
  }
  return { outcome: "recorded", job: answer };
}

/**
 * Read the desk back until the outcome is settled or the checking budget runs out.
 *
 * The three endings are kept apart: the job is on the desk, the desk has said twice
 * that nothing is recorded, or the budget ran out without a settled answer. The key is
 * opaque to this module — it is handed to readFn unchanged, never parsed.
 *
 * :param readFn: An async function (key) => the desk's read answer. Owned by the caller.
 * :param key: The opaque idempotency key the dispatch was sent with.
 * :param options: pollDelays, absentReads, wait (ms => promise), onTick(attempt, total).
 * :return: A promise of {outcome: "recorded"|"absent"|"unknown", job?}.
 */
export async function confirmOutcome(readFn, key, {
  pollDelays = POLL_DELAYS,
  absentReads = ABSENT_READS,
  wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  onTick,
} = {}) {
  const total = pollDelays.length + 1;
  let absent = 0;
  for (let attempt = 1; attempt <= total; attempt += 1) {
    if (attempt > 1) {
      await wait(pollDelays[attempt - 2]);
    }
    const settled = settleOutcome(await readFn(key));
    if (settled.outcome === "recorded") {
      return settled;
    }
    absent = settled.outcome === "absent" ? absent + 1 : 0;
    if (absent >= absentReads) {
      return settled;
    }
    onTick?.(attempt, total);
  }
  return { outcome: "unknown" };
}

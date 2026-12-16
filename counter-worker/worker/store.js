// The desk's store. This template ships an in-memory Map so it runs with zero setup;
// for production swap in D1 (or any KV) by replacing this file only — desk.js talks to
// the store through the six methods below and nothing else.
//
//   - putQuote / getQuote
//   - putJob / getJob / getJobByKey
//   - markDelivered(jobId, at, completion): move a job to delivered, once, hanging the
//     completion signature on it
//   - receipt(job): the job's public shape, with the signatures and never the details

export class DeskStore {
  constructor() {
    this.quotes = new Map();
    this.jobs = new Map();
    this.byKey = new Map();
  }

  putQuote(quote) {
    this.quotes.set(quote.quoteId, { ...quote });
    return { ...quote };
  }

  getQuote(quoteId) {
    const quote = this.quotes.get(quoteId);
    return quote ? { ...quote } : null;
  }

  putJob(job) {
    const first = this.byKey.get(job.idempotencyKey);
    if (first) {
      return { ...this.jobs.get(first) };
    }
    this.jobs.set(job.jobId, { ...job });
    this.byKey.set(job.idempotencyKey, job.jobId);
    return { ...job };
  }

  getJob(jobId) {
    const job = this.jobs.get(jobId);
    return job ? { ...job } : null;
  }

  getJobByKey(key) {
    const jobId = this.byKey.get(key);
    return jobId ? this.getJob(jobId) : null;
  }

  /**
   * Move one job to delivered and hang its completion signature on it. A job already
   * delivered is returned untouched, so a retry never re-signs.
   *
   * :param jobId: The job's id.
   * :param at: The deliveredAt moment.
   * :param completion: The signed {kid, alg, signature}, or null when no key is set.
   * :return: The updated job, or null when no such job exists.
   */
  markDelivered(jobId, at, completion = null) {
    const job = this.jobs.get(jobId);
    if (!job) return null;
    const updated = {
      ...job,
      status: "delivered",
      updatedAt: at,
      deliveredAt: job.deliveredAt || at,
      ...(completion ? {
        completionKid: completion.kid,
        completionAlg: completion.alg,
        completionSig: completion.signature,
      } : {}),
    };
    this.jobs.set(jobId, updated);
    return { ...updated };
  }

  /**
   * The job's public receipt shape: the signed fields, the signatures, the kids. Never
   * the visitor's name, phone or address.
   *
   * :param job: The stored job.
   * :return: The receipt as served.
   */
  receipt(job) {
    return {
      jobId: job.jobId,
      quoteId: job.quoteId,
      pizzaOrderRef: job.pizzaOrderRef,
      itemSummary: job.itemSummary,
      dropZone: job.dropZone,
      parcelSize: job.parcelSize,
      itemCount: job.itemCount,
      feeCents: job.feeCents,
      feeText: `$${(job.feeCents / 100).toFixed(2)}`,
      etaMinutes: job.etaMinutes,
      createdAt: job.createdAt,
      status: job.status,
      updatedAt: job.updatedAt,
      ...(job.kid ? { kid: job.kid, alg: job.alg, signature: job.signature } : {}),
      // Completion receipt: when the job is delivered, the desk signs that fact
      // separately, over {jobId, pizzaOrderRef, feeCents, status, deliveredAt}.
      ...(job.completionSig
        ? { completion: { kid: job.completionKid, alg: job.completionAlg, signature: job.completionSig, deliveredAt: job.deliveredAt } }
        : {}),
    };
  }
}

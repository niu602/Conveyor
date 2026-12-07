// The desk's store. This template ships an in-memory Map so it runs with zero setup;
// for production swap in D1 (or any KV) by replacing this file only — desk.js talks to
// the store through the five methods below and nothing else.
//
//   - putQuote / getQuote
//   - putJob / getJob / getJobByKey
//   - receipt(job): the job's public shape, with the signature and never the details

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
   * The job's public receipt shape: the signed fields, the signature, the kid. Never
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
    };
  }
}

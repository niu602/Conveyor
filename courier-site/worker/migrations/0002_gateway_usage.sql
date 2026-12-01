-- The model gateway's daily counters, added for M3.
--
-- The gateway's URL is public in agent-manifest.json, so its caps have to be enforced
-- server-side and shared across isolates. One row per UTC day per bucket: a bucket is
-- either a visitor's pseudonym (the first 8 bytes of SHA-256 of their address, never the
-- address itself) or the literal 'TOTAL' for the whole site.
--
-- refusals is counted separately so the allowance can be reported honestly: a refused call
-- costs the site nothing and must not eat a visitor's quota.
--
-- No prompt, reply, key or address is stored here.

CREATE TABLE IF NOT EXISTS gateway_usage (
  day TEXT NOT NULL,
  bucket TEXT NOT NULL,
  calls INTEGER NOT NULL DEFAULT 0,
  refusals INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, bucket)
);
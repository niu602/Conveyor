-- The completion receipt: when a job reaches delivered, the desk signs that fact
-- separately from the booking receipt. Same key, same kid scheme; the payload is the
-- delivery step (job, amount, status, moment), not the booking.
ALTER TABLE jobs ADD COLUMN completion_kid TEXT NOT NULL DEFAULT '';
ALTER TABLE jobs ADD COLUMN completion_alg TEXT NOT NULL DEFAULT '';
ALTER TABLE jobs ADD COLUMN completion_sig TEXT NOT NULL DEFAULT '';
ALTER TABLE jobs ADD COLUMN delivered_at TEXT NOT NULL DEFAULT '';

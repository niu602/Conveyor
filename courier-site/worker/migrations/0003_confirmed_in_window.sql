-- Whether the job came through the visitor-confirmed window on the courier site.
--
-- 1: the dispatch arrived from the partner window path (source "partner"): the visitor saw
--    the fee and typed their own name, phone and address in the courier's window and
--    confirmed there. 0: not recorded as such (for example the desk's own demo job, or a
--    row written before this column existed).
-- The flag is a read field on the job; it is not part of the signed receipt payload.
ALTER TABLE jobs ADD COLUMN confirmed_in_window INTEGER NOT NULL DEFAULT 0;

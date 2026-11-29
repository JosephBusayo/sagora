-- Tracking a payout Monime is carrying out, for releases sent through its API rather than by hand.
--
-- Deliberately not a new `release.status`: the status column has a CHECK constraint, and widening
-- it in SQLite means rebuilding the table. An approved payout that carries a payout_id is one
-- Monime has in flight, which is all the extra state needed and reads the same in both drivers.
ALTER TABLE release ADD COLUMN payout_id TEXT NOT NULL DEFAULT '';
ALTER TABLE release ADD COLUMN payout_status TEXT NOT NULL DEFAULT '';
ALTER TABLE release ADD COLUMN payout_failure TEXT NOT NULL DEFAULT '';

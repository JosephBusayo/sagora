-- Which mobile money network a payout goes to.
--
-- Sagora asked only for the number, which is enough for a person making the transfer by hand and
-- not enough for Monime: a payout destination carries a providerId naming the network, and
-- guessing it from a phone prefix would be a guess about where somebody's money goes. Empty on
-- every existing row, which reads as "not recorded" and keeps those payouts manual until the
-- provider says.
ALTER TABLE payout_destination ADD COLUMN network TEXT NOT NULL DEFAULT '';

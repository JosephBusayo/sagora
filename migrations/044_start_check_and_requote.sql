-- Two farming disruptions (Joseph, 11 Dec 2026).
--
-- A missed start date: on the day work is due to start, the farmer is asked whether the provider
-- has started. Their answer, or a coordinator recording it for them after a phone call, is kept on
-- the job. A job due today with no answer and no start from the provider shows in Sagora's queue.
ALTER TABLE job ADD COLUMN start_confirmed_at TEXT NOT NULL DEFAULT '';
ALTER TABLE job ADD COLUMN start_confirmed_by TEXT NOT NULL DEFAULT '';

-- A change of land size before payment reopens pricing. requote_at marks the request as waiting
-- for a new quote because of that change, so Sagora's queue can show it; sending a quote clears it.
ALTER TABLE service_request ADD COLUMN requote_at TEXT NOT NULL DEFAULT '';
ALTER TABLE service_request ADD COLUMN requote_reason TEXT NOT NULL DEFAULT '';

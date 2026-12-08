-- A cancelled request owes nothing and holds nothing (QA-01, 8 Dec 2026).
--
-- Cancelling from the admin screen marked the request cancelled but left its job live and its
-- machine reserved, so SG-1051 still asked the farmer for Le220 and still sat on the machine's
-- Schedule. The code now cancels all three together; this puts right the rows already left behind.
-- Work that has started is left alone: that goes through Sagora, not a sweep.
UPDATE job SET status = 'cancelled', updated_at = '2026-12-08T00:00:00.000Z'
 WHERE status IN ('unscheduled', 'scheduled')
   AND request_id IN (SELECT id FROM service_request WHERE status = 'cancelled');

UPDATE resource_hold SET status = 'released', released_at = '2026-12-08T00:00:00.000Z',
       release_reason = 'Request was cancelled'
 WHERE status IN ('held', 'converted')
   AND request_id IN (SELECT id FROM service_request WHERE status = 'cancelled');

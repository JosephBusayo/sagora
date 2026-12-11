-- A withdrawn request has no open quotes and holds nothing (R-01, 9 Dec 2026).
--
-- A farmer withdrawing a request before accepting a quote marked only the request, so its quotes
-- went on waiting for an answer and their machines stayed reserved (SG-1053). The code now closes
-- both in the same step; this puts right the rows already left behind. Running it twice changes
-- nothing the second time.
UPDATE quote SET status = 'withdrawn'
 WHERE status = 'sent'
   AND request_id IN (SELECT id FROM service_request WHERE status = 'cancelled');

UPDATE resource_hold SET status = 'released', released_at = '2026-12-11T00:00:00.000Z',
       release_reason = 'Farmer withdrew the request'
 WHERE status = 'held'
   AND request_id IN (SELECT id FROM service_request WHERE status = 'cancelled');

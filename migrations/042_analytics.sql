-- Admin analytics and the optional reminder to providers who stopped half-way (Joseph, 8 Dec 2026).
--
-- page_view is written only for visitors who accepted analytics cookies. visitor_id is a random id
-- kept in that visitor's own cookie: no name, email or phone is stored here, and the user id is
-- only set when the visitor is signed in to their own account. Paths are stored with ids replaced,
-- so a request number or a person's id never lands in this table.
CREATE TABLE IF NOT EXISTS page_view (
  id TEXT PRIMARY KEY,
  visitor_id TEXT NOT NULL,
  user_id TEXT,
  audience TEXT NOT NULL DEFAULT 'public',
  path TEXT NOT NULL,
  device TEXT NOT NULL DEFAULT 'desktop',
  entered_at TEXT NOT NULL,
  seconds INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS page_view_entered ON page_view (entered_at);
CREATE INDEX IF NOT EXISTS page_view_visitor ON page_view (visitor_id, entered_at);

-- Who signed in, and when: a security record, kept whatever the cookie choice, as sign-in itself
-- needs a cookie. The sign-in library deletes its own session rows on sign-out, so it cannot
-- answer "who signed in last week" by itself.
CREATE TABLE IF NOT EXISTS sign_in_event (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  at TEXT NOT NULL,
  device TEXT NOT NULL DEFAULT 'desktop'
);
CREATE INDEX IF NOT EXISTS sign_in_event_at ON sign_in_event (at);

-- When a provider who stopped setting up was reminded, so nobody is reminded twice.
ALTER TABLE provider_business ADD COLUMN reminder_sent_at TEXT NOT NULL DEFAULT '';

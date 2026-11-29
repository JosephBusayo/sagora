-- Where a voice note came from, so the same caller cannot run up the transcription bill.
--
-- Transcribing is the one thing an unauthenticated visitor can do that costs Sagora money per
-- attempt: it reaches a paid third party. The size of a recording was capped; how many a caller
-- could send was not. Empty on existing rows, which simply never count towards anybody's limit.
ALTER TABLE voice_intake ADD COLUMN ip TEXT NOT NULL DEFAULT '';
CREATE INDEX IF NOT EXISTS voice_intake_ip ON voice_intake (ip, created_at);

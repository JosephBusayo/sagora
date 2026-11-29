-- A machine's variant, and what it can take on the back (Karim's list, 28 November 2026).
--
-- Karim sent the machines Sagora actually deals in: 2, 3 and 4-disc ploughs; 14 and 16-disc
-- harrows; trailers at 3, 5, 8-10 and 15 tons; a front blade and a multipurpose rear blade; a
-- post hole digger, a ridger, a rotavator, a power tiller, an FM World combine.
--
-- Nearly all of those are sizes of something the register already knows. A 3-disc plough is a
-- plough; the kind stays, and the size becomes `variant`. That keeps every pairing, every
-- service rule and every machine already registered working exactly as it did, and it puts the
-- detail where a farmer and a reviewer can both read it. A new kind per size would have meant
-- thirty kinds the catalogue would then have to be taught about one by one.
--
-- `attachments` is the other half: which implements a power unit can take. It is a claim the
-- provider makes about their own tractor, and deliberately not the same thing as `asset_pairing`,
-- which is one named plough behind one named tractor, judged by a person, for one service. This
-- says "this tractor takes a plough"; that says "this plough fits that tractor". Both are useful
-- and neither substitutes for the other.

ALTER TABLE equipment ADD COLUMN variant TEXT NOT NULL DEFAULT '';

-- A JSON array of kind ids, the same shape as the other list columns on this database.
ALTER TABLE equipment ADD COLUMN attachments TEXT NOT NULL DEFAULT '[]';

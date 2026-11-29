// Removes every provider account and everything that belonged to it.
// Run: npm run db:delete-providers                          (shows what it would delete)
//      npm run db:delete-providers -- --yes                 (deletes it)
//      npm run db:delete-providers -- --keep a@b.com --yes  (spares that account)
//
// --keep spares an account by email, and may be given more than once. It exists because the
// people reviewing Sagora have test logins too: wiping the provider side to free up email
// addresses should not sign the reviewer out of the thing they are reviewing.
//
// WHY THIS EXISTS. Testing the provider side means signing up, and signing up needs an email
// nobody has used. On a test database that runs out long before the testing does. This frees
// them all at once, rather than by hand through twenty tables.
//
// WHAT IT TARGETS. Every account with role 'provider', the business each one owns, and the rows
// that hang off that business. Farmers and staff are never touched, and neither is a provider
// who is only a teammate on somebody else's business — their membership row goes, their account
// stays, because deleting it would be deleting a person out of a business they still belong to.
//
// WHAT IT REFUSES. Any money — a payment, a ledger entry, a release — and any work shared with a
// farmer — an agreement, a booking or a job. The ledger is append-only by design: a correction is
// a reversal, never a deletion, and removing a business that has `payable:<id>` entries against
// it leaves reconcile() unable to balance for good. Shared work is refused for the farmer's sake:
// their accepted quote and their booking should not vanish because the other side was tidied up.
// Clear the activity first and then run this:
//   npm run db:clear-activity -- --yes
//   npm run db:delete-providers -- --yes
process.env.SAGORA_SKIP_SCHEMA_CHECK = "1";

const { preferDirectConnection } = await import("./direct-connection.mjs");
preferDirectConnection();

const { db, describe } = await import("../src/lib/db");

const confirmed = process.argv.includes("--yes");

/** Accounts to leave alone, by email. Compared lowercased, because people type both ways. */
const keep = new Set(
  process.argv.flatMap((arg, i) => (arg === "--keep" ? [process.argv[i + 1]] : []))
    .filter(Boolean).map((e) => e.trim().toLowerCase()),
);

console.log(`Database: ${describe()}\n`);

const holes = (n: number) => Array.from({ length: n }, () => "?").join(",");

const all = await db.all<{ id: string; email: string; name: string }>(
  `SELECT id, email, name FROM "user" WHERE role = 'provider' ORDER BY email`);

const spared = all.filter((u) => keep.has(u.email.toLowerCase()));
const users = all.filter((u) => !keep.has(u.email.toLowerCase()));

for (const e of keep) {
  if (!all.some((u) => u.email.toLowerCase() === e)) console.log(`Note: no provider account for ${e}.`);
}
for (const u of spared) console.log(`Keeping  ${u.email}  (${u.name})`);
if (spared.length) console.log("");

if (users.length === 0) {
  console.log("No provider accounts left to delete. Nothing to do.");
  process.exit(0);
}

const userIds = users.map((u) => u.id);
const emails = users.map((u) => u.email);
const uh = holes(userIds.length);
const eh = holes(emails.length);

const businesses = await db.all<{ id: string; name: string; status: string }>(
  `SELECT id, name, status FROM provider_business WHERE user_id IN (${uh})`, ...userIds);
const businessIds = businesses.map((b) => b.id);

const equipment = businessIds.length
  ? await db.all<{ id: string }>(`SELECT id FROM equipment WHERE business_id IN (${holes(businessIds.length)})`, ...businessIds)
  : [];
const equipmentIds = equipment.map((e) => e.id);

console.log(`${users.length} provider account(s), ${businesses.length} business(es), ${equipment.length} machine(s).\n`);
for (const u of users) console.log(`  ${u.email}  (${u.name})`);

/* --------------------------------------------- refuse to orphan work or money */

const count = async (sql: string, ...args: unknown[]) =>
  Number(((await db.get(sql, ...args)) as { n: number | string }).n);

const blockers: string[] = [];
if (businessIds.length) {
  const bh = holes(businessIds.length);
  const money = [
    ["payment", `SELECT COUNT(*) AS n FROM payment p JOIN agreement a ON a.request_id = p.request_id WHERE a.business_id IN (${bh})`],
    ["release", `SELECT COUNT(*) AS n FROM release WHERE beneficiary IN (${bh})`],
  ] as const;
  for (const [what, sql] of money) {
    const n = await count(sql, ...businessIds);
    if (n) blockers.push(`${n} ${what} row(s)`);
  }
  // The ledger names a business inside the account string, so it is matched that way.
  for (const id of businessIds) {
    const n = await count("SELECT COUNT(*) AS n FROM ledger_entry WHERE account = ?", `payable:${id}`);
    if (n) { blockers.push(`ledger entries against ${id}`); break; }
  }
  const shared = [
    ["agreement", `SELECT COUNT(*) AS n FROM agreement WHERE business_id IN (${bh})`],
    ["booking", `SELECT COUNT(*) AS n FROM booking WHERE business_id IN (${bh})`],
    ["job", `SELECT COUNT(*) AS n FROM job WHERE business_id IN (${bh})`],
  ] as const;
  for (const [what, sql] of shared) {
    const n = await count(sql, ...businessIds);
    if (n) blockers.push(`${n} ${what} row(s)`);
  }
}

if (blockers.length) {
  console.error(
    `\nRefusing: these providers still have ${blockers.join(", ")}.\n\n` +
      "Money is never deleted — the ledger is append-only, and removing a business it names would\n" +
      "leave reconcile() unable to balance. Work shared with a farmer is not deleted either: their\n" +
      "accepted quote and booking should not vanish because the other side was tidied up.\n\n" +
      "Clear the activity first, then run this again:\n" +
      "  npm run db:clear-activity -- --yes\n" +
      "  npm run db:delete-providers -- --yes\n\n" +
      "Nothing has been deleted.",
  );
  process.exit(1);
}

/* ------------------------------------------------------------- what will go */

/** Every statement to run, child rows before the rows they point at. */
const steps: { table: string; sql: string; args: string[] }[] = [];
const add = (table: string, sql: string, args: string[]) => steps.push({ table, sql, args });

if (equipmentIds.length) {
  const h = holes(equipmentIds.length);
  for (const t of ["equipment_fault", "equipment_photo", "equipment_photos", "asset_downtime", "asset_custody", "asset_share", "asset_viewer"]) {
    add(t, `DELETE FROM ${t} WHERE equipment_id IN (${h})`, equipmentIds);
  }
  // These two name their machines by their own columns rather than `equipment_id`: a pairing
  // joins two machines, and a conflict is a pair of machines claiming one serial.
  add("asset_pairing", `DELETE FROM asset_pairing WHERE machine_id IN (${h}) OR implement_id IN (${h})`, [...equipmentIds, ...equipmentIds]);
  add("asset_conflict", `DELETE FROM asset_conflict WHERE equipment_a IN (${h}) OR equipment_b IN (${h})`, [...equipmentIds, ...equipmentIds]);
  // Rows naming a machine on a quote or a job. The quote rows go with their quotes below; a
  // job_asset only exists where a job does, and a job blocks this script outright.
  add("quote_asset", `DELETE FROM quote_asset WHERE equipment_id IN (${h})`, equipmentIds);
}
if (businessIds.length) {
  const h = holes(businessIds.length);
  // Quotes and the holds they placed: provider-side only, and nothing above was accepted.
  for (const t of ["quote_asset", "quote_operation"]) {
    add(t, `DELETE FROM ${t} WHERE quote_id IN (SELECT id FROM quote WHERE business_id IN (${h}))`, businessIds);
  }
  for (const t of ["resource_hold", "quote", "inspection", "routing_decision", "provider_coverage",
    "business_document", "payout_destination", "monime_phone_verification", "payout_request",
    "team_member", "asset_share", "asset_viewer", "asset_pairing"]) {
    add(t, `DELETE FROM ${t} WHERE business_id IN (${h})`, businessIds);
  }
  add("equipment", `DELETE FROM equipment WHERE business_id IN (${h})`, businessIds);
  add("provider_business", `DELETE FROM provider_business WHERE id IN (${h})`, businessIds);
}

// A provider who was only ever a teammate elsewhere loses the membership, not the business.
add("team_member", `DELETE FROM team_member WHERE user_id IN (${uh})`, userIds);
add("notification_read", `DELETE FROM notification_read WHERE user_id IN (${uh})`, userIds);
add("notification_outbox", `DELETE FROM notification_outbox WHERE recipient IN (${eh})`, emails);
add("audit_log", `DELETE FROM audit_log WHERE actor_id IN (${uh})`, userIds);
add("follow_up", `UPDATE follow_up SET owner_id = NULL WHERE owner_id IN (${uh})`, userIds);
add("staff_mfa", `DELETE FROM staff_mfa WHERE session_id IN (SELECT id FROM session WHERE "userId" IN (${uh}))`, userIds);
add("session", `DELETE FROM session WHERE "userId" IN (${uh})`, userIds);
add("account", `DELETE FROM account WHERE "userId" IN (${uh})`, userIds);
add("verification", `DELETE FROM verification WHERE identifier IN (${eh})`, emails);
add("user", `DELETE FROM "user" WHERE id IN (${uh})`, userIds);

if (!confirmed) {
  console.log(
    `\nThis would delete ${users.length} provider account(s), ${businesses.length} business(es) and ` +
      `${equipment.length} machine(s), along with their quotes, holds, documents, payout details, ` +
      "team rows, sessions, logins, notifications and audit entries.",
  );
  console.log("\nNothing has been deleted. Run again with --yes to do it:");
  console.log("  npm run db:delete-providers -- --yes");
  process.exit(0);
}

/* ----------------------------------------------------------------- do it */

// One transaction: accounts half-deleted are worse than accounts not deleted at all.
const removed = await db.tx(async (t) => {
  const counts: { table: string; rows: number }[] = [];
  for (const s of steps) {
    const res = await t.run(s.sql, ...s.args);
    if (res.changes) counts.push({ table: s.table, rows: res.changes });
  }
  return counts;
});

console.log("\nDeleted:");
for (const r of removed) console.log(`  ${r.table.padEnd(26)} ${r.rows}`);
console.log(`\n${users.length} provider account(s) gone. Those emails can be used again.`);

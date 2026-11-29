# What to collect when Monime access is back

Five things are missing, and every one of them is a value to paste into `.env.local` (and into
Vercel's environment variables for the deployed site). No code changes are waiting on any of this —
the software is built and switched off, and each setting switches a piece of it on.

Order matters: 1 and 2 can be done in any order, 3 needs 1, 4 needs 2 and 3, 5 is independent. See
the note below first — it moves most of this off the pre-launch list.

---

> **Karim, 29 November 2026: Sagora pays providers by hand for now.**
>
> Nothing has to be undone — automatic payouts have always been switched off, so paying by hand
> *is* what the software does today. What changes is the order. Steps 2 and 3 are no longer
> needed before launch; they are what switching automation on later will take. Step 1 still
> matters, because it is about where farmers money lands coming in, not how it goes out — but
> read the question added to it before creating the account. Everything already built stays: the
> payout code is inert until MONIME_PAYOUTS=on, and the network recorded against a payout
> destination is still worth having, because whoever sends the money by hand needs to know which
> network the number is on.

## 1. The segregated funds account → `MONIME_FUNDS_ACCOUNT_ID`

**What it is for.** Farmers' money currently lands in Sagora's main Monime balance, mixed with
Sagora's own income. A Financial Account is Monime's own way of keeping a balance apart. Once this
is set, every checkout Sagora opens collects into that account instead, and payouts are sent out of
it, so "money being held for jobs" is a number you can actually look at.

**One question to ask before you create it.** Sagora now pays providers by hand, which means
somebody has to be able to take money *out* of this account — by transfer from the Monime
dashboard, or by moving it back to the main balance first. A Financial Account that can only be
paid into would separate the money and then trap it, which is worse than not separating it. So:

> We intend to collect customer payments into a separate Financial Account and pay our providers
> manually for now. Can we transfer out of that account from the dashboard, or sweep it to our
> main balance? If not, what is the supported way to pay out of it by hand?

If the answer is no, leave `MONIME_FUNDS_ACCOUNT_ID` unset: everything collects into the main
account exactly as it does today, and the segregation can wait for the automated payouts that
would empty the account on their own.

**In the Monime dashboard**

1. Sign in and find **Financial Accounts** (Monime also calls these sub-accounts or balances).
2. Create one. Name it something unambiguous — *Sagora client funds* — not *Payouts* or *Main*.
3. Currency **SLE**.
4. Copy its **id**. It looks like `fac-…` or similar.

**If the dashboard has no such section**, ask Monime support directly:

> We hold farmers' payments for a short period before paying providers, and need those balances
> kept separate from our own operating balance. Can you enable a second Financial Account on our
> space, and confirm that checkout sessions can collect into it via `financialAccountId` and that
> payouts can be sourced from it?

**Then.** Put the id in `.env.local` as `MONIME_FUNDS_ACCOUNT_ID=…`, and add the same variable in
Vercel. Nothing else changes; if it is ever unset the system reverts to the main account exactly as
it behaves today.

**How to check it worked.** Take one real payment and confirm the balance appears on that account
in Monime, not the main one. Sagora's own cross-check is the funds reconciliation figure on the
staff payments screen — it counts only money that went through Monime, so it should match.

---

## 2. The provider codes — *not needed until payouts are automated* → `MONIME_PAYOUT_PROVIDERS`

**What it is for.** To send money, Monime needs a code for the receiving bank or network —
`slb001` and the like. Sagora stores the bank name a provider typed and, since migration 039, which
mobile money network they are on. Neither is a Monime code, and guessing one would be guessing
where somebody's money goes, so nothing is assumed: until this map is filled in, every payout stays
manual.

**Ask Monime for two things**

> 1. Please send the full list of payout provider codes for Sierra Leone — every bank and every
>    mobile money network, with the code and the institution's full name.
> 2. Your docs show `m17` as Orange Money SL and `m18` without a name. Which network is `m18`? Is
>    Afrimoney reachable for payouts, and under which code?

Question 2 matters because Afrimoney is one of the two networks Sagora offers providers. If Monime
cannot reach it, that is worth knowing before a provider picks it.

**Then.** Write it as one line of JSON, keyed by **the name Sagora shows**, lowercased:

```
MONIME_PAYOUT_PROVIDERS={"sierra leone commercial bank":"slb001","rokel commercial bank":"slb004","orange money":"m17","afrimoney":"m18"}
```

Two rules about the keys:

- **Mobile money keys must be exactly `orange money` and `afrimoney`** — those are the two labels
  Sagora offers, so those are the names it will look up.
- **Bank names are typed free-hand by providers**, so cover every bank on Monime's list, and spell
  each one the way a provider would. A provider who types "SLCB" when the key says "sierra leone
  commercial bank" gets a manual payout, not a wrong one — the system refuses rather than guesses —
  but it is one more thing done by hand.

---

## 3. One capped live payout — *not needed until payouts are automated* → proves it before `MONIME_PAYOUTS=on`

**Why.** Monime refuses test mode on checkout outright ("Test mode is not supported for this
endpoint"). Whether it accepts a test payout is undocumented. So the only honest proof is a small
real one.

**Do this with payouts still switched off**, so Sagora is not involved:

1. In the Monime dashboard, send **one payout of about Le 1** to a number or account you control —
   ideally yours, on each network a provider might use.
2. Confirm it arrives, and that the code you used in step 2 was the right one for that network.

If the dashboard will not send a payout, Monime support can confirm whether the account is enabled
for payouts at all — some accounts are collection-only until asked.

**Then.** Set `MONIME_PAYOUTS=on`. From that moment an approved payout is sent by Monime instead of
by a person. Everything above it is unchanged: the ledger still decides what is owed, two people
still approve each release, and a release is only marked paid once Monime reports the payout
completed. If a destination cannot be addressed or a send fails, the release stays approved with the
reason recorded and somebody sends it by hand — the old behaviour, untouched.

---

## 4. Migration 040 on the production database

Unrelated to Monime, but on the same list. `040_voice_intake_address.sql` adds the column that
rate-limits voice notes per address. It is applied locally and not on Neon.

```powershell
npm run db:migrate
```

That needs `DATABASE_URL` uncommented in `.env.local` while it runs, and commented again straight
after. Say the word and I will run it — deliberately this time.

---

## 5. Two questions for Karim, neither of them software

**Escrow.** Sagora records what has been received against each job and releases it on the stated
rules. Where the balance actually sits in between, and under whose protection, is an arrangement
between Sagora and Monime — a Financial Account separates the money operationally, but whether that
amounts to client funds held in trust is a question for Monime and whoever advises Sagora on
licensing. The terms page currently names this as outstanding rather than claiming escrow, which is
the only honest thing it can say until there is an answer. **Needed before launch**, because the
terms page is a promise to farmers.

**The cancellation scale after a deposit.** Handled case by case today. What is returned at what
notice, and what a provider keeps once they have already travelled, needs agreeing as a fixed scale
— it is fairer to both sides than a judgement call, and the terms page says so plainly rather than
inventing one.

---

## Where every value goes

| Setting | Source | Switches on |
|---|---|---|
| `MONIME_FUNDS_ACCOUNT_ID` | Monime dashboard, step 1 | Collecting farmers' money into a separate balance |
| `MONIME_PAYOUT_PROVIDERS` | Monime support, step 2 | Destinations resolving to something sendable |
| `MONIME_PAYOUTS=on` | After the live test, step 3 | Sending approved payouts automatically |

All three go in `.env.local` **and** in Vercel's environment variables for the deployed site.
`.env.local` is gitignored and must stay that way. None of these values should come to me in chat —
a token or key pasted into a conversation is compromised and has to be rotated. Set them yourself,
and I can verify they are loaded without ever seeing them.

Already set and working: `MONIME_ACCESS_TOKEN`, `MONIME_SPACE_ID`, `MONIME_WEBHOOK_SECRET`.

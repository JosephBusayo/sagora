import type { Metadata } from "next";
import Link from "next/link";
import { whatsappLink } from "@/lib/contact";
import { DEPOSIT_POLICY } from "@/lib/payments";
import { FEE_POLICY } from "@/lib/fee";
import { RESPONSE_HOURS, PAYMENT_HOURS } from "@/lib/quotes";
import { HOLD_HOURS } from "@/lib/settlement";

export const metadata: Metadata = {
  title: "Terms and conditions · Sagora",
  description:
    "What Sagora, farmers and providers each agree to: requests and quotes, deposits, job completion, holding periods, refunds, cancellations and disputes.",
};

const UPDATED = "10 December 2026";

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="legal__section">
      <h2>{title}</h2>
      {children}
    </section>
  );
}

/**
 * Written from what the application actually does.
 *
 * Every figure on this page is read from the module that enforces it — the deposit percentage
 * from lib/payments, the fee from lib/fee, the two 48-hour windows from lib/quotes, the holding
 * period from lib/settlement — so the terms cannot drift away from the behaviour while somebody
 * edits one and forgets the other. If a rule changes, this page changes with it.
 *
 * Two things are deliberately **not** claimed here, because the code does not do them and a term
 * that is not true is worse than no term:
 *
 *  - That Sagora holds money in escrow. Sagora records payments against a job in its own ledger
 *    and releases a payout once the farmer has confirmed the work. Whether the money is sitting
 *    in a regulated account under the farmer's protection in the meantime is a question about
 *    the payment provider and the account arrangements, not about this software, and it is
 *    marked below as needing confirmation before launch.
 *  - What happens when a farmer never answers. There is a defined process — it goes to Sagora's
 *    staff — and deliberately no automatic release, because nobody has agreed one.
 */
export default function Page() {
  const whatsapp = whatsappLink("Hello Sagora, I have a question about the terms and conditions.");

  return (
    <main className="legal">
      <Link href="/" className="legal__back">← Back to Sagora</Link>
      <h1>Terms and conditions</h1>
      <p className="legal__updated">Last updated {UPDATED}</p>

      <p className="legal__lead">
        These terms cover using Sagora to ask for farm work, to offer it, and to pay for it. They
        describe what the platform actually does. Plain words are used on purpose: if something
        here is unclear, ask us before you agree to it.
      </p>

      <Section title="Who the three parties are">
        <p>
          <strong>The farmer</strong> asks for work and pays for it. <strong>The provider</strong>{" "}
          is the business that owns the machines and does the work. <strong>Sagora</strong> is the
          platform that puts the two in touch, keeps the record of what was agreed, and handles
          the money that passes between them.
        </p>
        <p>
          Sagora does not plough, plant or harvest anything. The work itself is a contract between
          the farmer and the provider, on the terms of the quote the farmer accepted.
        </p>
      </Section>

      <Section title="What Sagora is responsible for">
        <ul>
          <li>Showing a request to approved providers who cover that district and that service.</li>
          <li>Keeping an accurate record of every quote, agreement, payment and job.</li>
          <li>Checking a provider&rsquo;s business documents before they can receive requests.</li>
          <li>Checking each machine a provider registers before it can be put on a farmer&rsquo;s work.</li>
          <li>Recording the farmer&rsquo;s payment against the job, and releasing it to nobody until the farmer confirms the work.</li>
          <li>Looking into a concern when one is raised, and deciding it.</li>
        </ul>
        <p>
          Sagora does not guarantee the quality of a provider&rsquo;s work, the accuracy of what a
          provider says about their machines, or that any request will attract a quote at all.
        </p>
      </Section>

      <Section title="What a farmer agrees to">
        <ul>
          <li>Describing the land and the work honestly, including access and anything on the ground.</li>
          <li>Being reachable on the number given, and letting the provider onto the land on the agreed days.</li>
          <li>Paying the agreed amount through Sagora, not directly to the provider.</li>
          <li>Confirming the work, or raising a concern, once the provider says it is finished.</li>
        </ul>
      </Section>

      <Section title="What a provider agrees to">
        <ul>
          <li>Registering only machines they actually own or lease, with true details and a real serial number.</li>
          <li>Quoting only for work they can do, with equipment that is free on the dates quoted.</li>
          <li>Doing the work described in the quote, on the days agreed, or telling the farmer as soon as that changes.</li>
          <li>Not asking a farmer to pay outside Sagora.</li>
        </ul>
      </Section>

      <Section title="Requests and quotes">
        <p>
          A request is not a booking. It is shown to approved providers covering that district and
          service, and any of them may send a quote. A quote names the price, the days, the
          machines and the operator.
        </p>
        <p>
          A quote can be accepted for <strong>{RESPONSE_HOURS} hours</strong>, or until the day the
          work was due to start, whichever comes first. Sending a quote reserves the machines and
          the operator on it for those dates; if the quote is not accepted in time, the
          reservation is released and the machines are free for other work.
        </p>
        <p>
          A provider may replace their own quote with a new version at any time before it is
          accepted. The farmer keeps seeing the version they were sent until the new one arrives.
        </p>
      </Section>

      <Section title="Accepting a quote">
        <p>
          Accepting fixes the price, the dates, the machines and the terms at the version
          accepted. The provider cannot change them afterwards, and neither can Sagora.
        </p>
        <p>
          The total a farmer pays is the provider&rsquo;s price plus Sagora&rsquo;s service fee of{" "}
          <strong>{FEE_POLICY.percent}%</strong> of that price. The fee is added to the farmer&rsquo;s
          total and is never taken out of the provider&rsquo;s price: a provider who quotes Le 2,000
          receives Le 2,000, and the farmer pays Le 2,200. The fee is fixed onto the agreement at
          the moment of acceptance, so a later change to the percentage never alters a total
          somebody has already agreed.
        </p>
        <p>
          After accepting, the farmer has <strong>{PAYMENT_HOURS} hours</strong> to pay the deposit.
          If nothing is paid by then, the machines are released for other work and the agreement
          stays in place — the farmer may still pay, but the original dates may no longer be
          available.
        </p>
      </Section>

      <Section title="Deposits and part payments">
        <p>
          A booking confirms once <strong>{DEPOSIT_POLICY.percent}% of the provider&rsquo;s price
          and all of Sagora&rsquo;s service fee</strong> have been received. The provider is the
          one waiting for the rest, so it is their price that is split; the service fee is not
          part of that arrangement and is charged in full either way. A farmer may pay that,
          more, or the whole amount.
        </p>
        <p>
          What has been paid and what is still owed is shown on the request throughout. The
          balance stays owed until it is paid; Sagora does not currently set a deadline for it,
          and will tell both sides before it ever does.
        </p>
      </Section>

      <Section title="Doing the work, and finishing it">
        <p>
          The provider schedules the work, carries it out, and then marks it as finished. Marking
          it finished is the provider saying so — it is not the end of the matter.
        </p>
        <p>
          The farmer is then asked to confirm the work or raise a concern. Nothing is paid out to
          the provider until the farmer confirms. If the farmer does not answer, the job goes to
          Sagora&rsquo;s staff to follow up with both sides. <strong>No payment is ever released
          automatically because a farmer went quiet.</strong>
        </p>
      </Section>

      <Section title="When a provider is paid">
        <p>After the farmer confirms the work:</p>
        <ul>
          <li>
            A holding period of <strong>{HOLD_HOURS} hours</strong> begins, measured from the moment the
            farmer confirmed. It gives either side time to raise something that only became
            apparent afterwards.
          </li>
          <li>
            After that, the provider&rsquo;s price for that job becomes available for them to
            withdraw. Sagora&rsquo;s fee was added to the farmer&rsquo;s total, so nothing is taken
            from the provider&rsquo;s price.
          </li>
          <li>
            Each job stands alone. A completed and confirmed job can be withdrawn even while the
            provider has other jobs unfinished, and an unfinished job never unlocks another
            job&rsquo;s money.
          </li>
          <li>
            A withdrawal is requested by the provider and sent by Sagora to the payout details on
            their account. Two people at Sagora are involved in approving and sending it.
          </li>
        </ul>
        <p>
          Money against a job that is unfinished, unconfirmed or disputed cannot be withdrawn, by
          any route.
        </p>
      </Section>

      <Section title="Cancellations">
        <p>
          A farmer may withdraw a request at any time before they accept a quote, and nothing is
          owed. After accepting but before paying, the agreement can simply be left: the
          reservation lapses on its own.
        </p>
        <p>
          After paying, a farmer can still cancel, from their request, until the work starts. They
          get back everything they paid except Sagora&rsquo;s service fee, which is not refunded.
          The provider is told, and the dates and machines held for the job are freed. The refund
          is prepared and approved by Sagora like any other.
        </p>
        <p>
          Once the work has started, a cancellation is handled by Sagora&rsquo;s staff, and so is any
          cancellation by the provider. What is returned then depends on what the provider has
          already done. Each provider states their own cancellation terms, and Sagora follows them
          in those cases.
        </p>
      </Section>

      <Section title="Refunds">
        <p>
          A refund is paid from the money still held against that job, back to the farmer. It is
          prepared and approved by Sagora, never issued automatically, and the reason is recorded
          against the job.
        </p>
        <p>
          Where a refund is caused by a particular machine — one that broke and left half the
          field undone — it is recorded against that machine, so a provider&rsquo;s record shows
          where the problem was.
        </p>
      </Section>

      <Section title="Concerns and disputes">
        <p>
          A farmer who is not satisfied raises a concern instead of confirming the work. That
          freezes the money against that job: nothing can be paid out and nothing withdrawn while
          it is open.
        </p>
        <p>
          Sagora reviews what both sides say, and decides either that the work stands and the
          provider is paid, or that the farmer is refunded in whole or in part. The decision and
          the reason are recorded and sent to both sides.
        </p>
      </Section>

      <Section title="If a provider abandons a job">
        <p>
          A farmer who has paid and whose provider has not turned up should raise a concern on the
          request, or contact Sagora directly. The money stays held against that job and the
          provider cannot withdraw it. Sagora will arrange a refund or another provider.
        </p>
        <p>
          A provider who repeatedly fails to do work they have been paid for can have their
          account suspended, which stops any further requests reaching them.
        </p>
      </Section>

      <Section title="Fees">
        <ul>
          <li>Farmers pay Sagora&rsquo;s service fee of {FEE_POLICY.percent}%, added to the provider&rsquo;s price.</li>
          <li>Providers pay no subscription and no platform charge during the pilot.</li>
          <li>
            A payment provider or bank may charge its own fee for moving the money. That is not
            Sagora&rsquo;s fee and Sagora does not receive it.
          </li>
        </ul>
      </Section>

      <Section title="Things still to be confirmed">
        <p>
          One point on this page describes a business arrangement rather than software, and it
          needs confirming by Sagora before launch. It is named here rather than glossed over:
        </p>
        <ul>
          <li>
            <strong>Where the money sits between payment and payout.</strong> Sagora records what
            has been received against each job and releases it on the rules above. The account
            arrangements behind that — who holds the balance in the meantime, and under whose
            protection — are a matter for Sagora and its payment provider.
          </li>
        </ul>
      </Section>

      <Section title="Changes to these terms">
        <p>
          These terms may change. Anything already agreed — an accepted quote, a confirmed booking
          — keeps the terms it was agreed under. The date at the top of this page says when it was
          last changed.
        </p>
      </Section>

      <Section title="Getting in touch">
        <p>
          Questions about anything here, or about a particular job, go to Sagora directly.{" "}
          {whatsapp ? <a href={whatsapp} target="_blank" rel="noopener">Message us on WhatsApp</a> : "Contact the Sagora team."}
        </p>
      </Section>
    </main>
  );
}

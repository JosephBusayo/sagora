import { WhatsAppButton } from "@/components/contact/WhatsAppButton";
import { PendingButton } from "@/components/app/PendingButton";
import type { Metadata } from "next";
import Image from "next/image";
import { redirect } from "next/navigation";
import { BUSINESS_TYPES, DISTRICTS, OPERATING_DISTRICTS, PRICING_BASES, SERVICES, ensureBusiness, getBusinessForUser, offeredBusinessTypes, optionLabel, type BusinessStatus } from "@/lib/business";
import { documentKindLabel, listDocuments } from "@/lib/business-documents";
import { DocumentsSection } from "@/components/setup/DocumentsSection";
import { requireProvider } from "@/lib/session";
import { endSessions, membershipFor, removedFrom } from "@/lib/team";
import { SetupForm } from "@/components/setup/SetupForm";
import { signOut } from "../actions";
import { randomUUID } from "node:crypto";
import { AVAILABILITY, SERIAL_STATES, listAssets, kindLabel } from "@/lib/equipment";
import { offerableServices } from "@/lib/pairing";
import { MachinesStep } from "@/components/setup/MachinesStep";
import { categoryOf } from "@/lib/catalogue";
import Link from "next/link";
import { ModalShell } from "@/components/app/ModalShell";
import { DestinationForm } from "@/components/payments/DestinationForm";
import { saveSetupDestination } from "../(app)/payments/actions";
import { destinationFor, networkLabel } from "@/lib/settlement";

export const metadata: Metadata = { title: "Set up your business" };

// Specific states, never a vague "Pending" (brief rule).
const STATUS: Record<Exclude<BusinessStatus, "draft">, { title: string; body: string }> = {
  submitted: {
    title: "Waiting for Sagora to review your business",
    body: "We have your details. A Sagora coordinator will check them and email you the result. You can't edit while the review is open.",
  },
  changes_requested: {
    title: "Sagora needs a few changes",
    body: "Update your details below and submit again.",
  },
  approved: {
    title: "Your business is approved",
    body: "You can now receive requests.",
  },
  rejected: {
    title: "We couldn't approve your business",
    body: "See the reason below. If you think this is a mistake, contact Sagora.",
  },
};

export default async function Page({ searchParams }: { searchParams: Promise<{ payout?: string }> }) {
  const sp = await searchParams;
  const user = await requireProvider();
  // A teammate who accepted an invite has no business of their own: send them to the workspace.
  const owned = await getBusinessForUser(user.id);
  if (!owned && await membershipFor(user.id)) redirect("/provider/dashboard");
  if (!owned && await removedFrom(user.id)) {
    await endSessions(user.id);
    redirect("/provider/sign-in?removed=1");
  }
  const b = owned ?? await ensureBusiness(user);
  if (b.status === "approved") redirect("/provider/dashboard");
  const editable = b.status === "draft" || b.status === "changes_requested";
  const info = b.status === "draft" ? null : STATUS[b.status];
  const docs = await listDocuments(b.id);
  // What the business already has, and which services those machines make possible. The form
  // offers only those, and the action checks the same thing again on submit. Judged on what is
  // owned, not on Sagora's approval: nothing is approved yet while somebody is still applying.
  const assets = await listAssets(b.id);
  const readiness = await offerableServices(b.id, SERVICES.map((x) => x.id));
  // Where Sagora sends the money. Asked for before the application goes, so an approved provider
  // is never owed money with nowhere to send it (Joseph, 2 Dec 2026).
  const destination = await destinationFor(b.id);
  const payoutName = destination ? (destination.method === "bank" ? destination.bank || "Bank account" : networkLabel(destination.network) || "Mobile money") : "";

  return (
    <main className="setup">
      <div className="setup__card">
        {/* Centred, as the sign-in screens and the Add machine window both are. */}
        <div className="setup__head">
          <Image src="/brand/logo-wordmark.png" alt="Sagora" width={150} height={36} />
          <h1 className="auth__title setup__title">{editable ? "Set up your business" : b.name}</h1>
          {b.status === "draft" ? (
            <p className="auth__subtitle">Tell us about your business. Sagora reviews it before you can receive requests.</p>
          ) : null}
        </div>

        {info ? (
          <section className={`setup__status setup__status--${b.status}`} aria-live="polite">
            <h2>{info.title}</h2>
            <p>{info.body}</p>
            {b.reviewNote ? <p className="setup__note"><strong>Note from Sagora:</strong> {b.reviewNote}</p> : null}
            <p className="setup__help">Questions about your application? <WhatsAppButton inline /></p>
          </section>
        ) : null}

        {editable ? (
          <>
          <SetupForm
            initial={{ name: b.name, phone: b.phone, email: b.email, district: b.district, town: b.town,
              officeAddress: b.officeAddress, operatingDistricts: b.operatingDistricts,
              services: b.services, description: b.description,
              businessType: b.businessType, authorisedName: b.authorisedName, authorisedRole: b.authorisedRole, pricingBasis: b.pricingBasis,
              includedCosts: b.includedCosts, depositTerms: b.depositTerms, cancellationTerms: b.cancellationTerms }}
            districts={DISTRICTS}
            operatingDistricts={OPERATING_DISTRICTS}
            services={SERVICES.map((x) => {
              const r = readiness.find((y) => y.service === x.id);
              return { id: x.id, label: x.label, ready: r?.ready ?? false, summary: r?.summary ?? x.label };
            })}
            businessTypes={offeredBusinessTypes().map((t) => ({ id: t.id, label: t.label }))}
            pricingBases={PRICING_BASES}
            machineCount={assets.filter((a) => categoryOf(a.kind) === "machine").length}
            documents={
              <DocumentsSection docs={docs.map((d) => ({ id: d.id, kind: d.kind, kindLabel: documentKindLabel(d.kind), fileName: d.fileName }))} />
            }
            payout={
              <section className="setup__payout" id="payout" aria-labelledby="payout-title">
                <h3 className="field__label" id="payout-title">Where Sagora pays you</h3>
                {destination ? (
                  <p className="field__helper">
                    {payoutName}, {destination.accountRef}, in the name of {destination.accountName}.{" "}
                    <Link href="/provider/setup?payout=change#payout">Change</Link>
                  </p>
                ) : (
                  <>
                    <p className="field__helper">The bank account or mobile money number your earnings are sent to. You need this before you can send your application.</p>
                    <Link href="/provider/setup?payout=change#payout" className="button button--soft button--inline">Add payout account</Link>
                  </>
                )}
                {sp.payout === "saved" ? <p className="notice notice--success" role="status">Payout account saved.</p> : null}
              </section>
            }
            machines={
              <>
                {(["machine", "equipment"] as const).map((category) => (
                  <MachinesStep
                    key={category}
                    category={category}
                    items={assets.filter((a) => categoryOf(a.kind) === category)
                      .map((a) => ({ id: a.id, name: a.name, kindLabel: kindLabel(a.kind), variant: a.variant }))}
                    machines={assets.filter((a) => categoryOf(a.kind) === "machine").map((a) => ({ id: a.id, name: a.name, kind: a.kind }))}
                    services={SERVICES.map((x) => ({ id: x.id, label: x.label }))}
                    availability={AVAILABILITY.map((a) => ({ ...a }))}
                    serialStates={SERIAL_STATES.map((x) => ({ ...x }))}
                    submissionKey={randomUUID()}
                  />
                ))}
              </>
            }
          />
          </>
        ) : (
          <dl className="setup__summary">
            <dt>Phone</dt><dd>{b.phone}</dd>
            <dt>Email</dt><dd>{b.email}</dd>
            <dt>Office</dt><dd>{[b.officeAddress, b.town, b.district].filter(Boolean).join(", ")}</dd>
            <dt>Districts you work in</dt><dd>{b.operatingDistricts.join(", ") || "None chosen yet"}</dd>
            <dt>Services</dt><dd>{b.services.map((s) => SERVICES.find((x) => x.id === s)?.label ?? s).join(", ")}</dd>
            {b.description ? (<><dt>About</dt><dd>{b.description}</dd></>) : null}
            {b.businessType ? (<><dt>Kind of business</dt><dd>{optionLabel(BUSINESS_TYPES, b.businessType)}</dd></>) : null}
            {b.authorisedName ? (<><dt>Person in charge</dt><dd>{b.authorisedName}, {b.authorisedRole}</dd></>) : null}
            {b.pricingBasis ? (<><dt>Prices</dt><dd>{optionLabel(PRICING_BASES, b.pricingBasis)}. Includes: {b.includedCosts}</dd></>) : null}
            {b.depositTerms ? (<><dt>Deposit</dt><dd>{b.depositTerms}</dd></>) : null}
            {b.cancellationTerms ? (<><dt>Cancellation</dt><dd>{b.cancellationTerms}</dd></>) : null}
            {docs.length ? (<><dt>Documents</dt><dd>{docs.map((d) => documentKindLabel(d.kind)).join(", ")}</dd></>) : null}
          </dl>
        )}

        {editable && sp.payout === "change" ? (
          <ModalShell closeHref="/provider/setup#payout" label="Add payment method" className="modal--asset">
            <DestinationForm
              cancelHref="/provider/setup#payout"
              changing={Boolean(destination)}
              action={saveSetupDestination}
              initial={{
                method: destination?.method ?? "",
                accountName: destination?.accountName ?? b.name,
                accountRef: destination?.accountRef ?? "",
                bank: destination?.bank ?? "",
                network: destination?.network ?? "",
              }}
            />
          </ModalShell>
        ) : null}

        <form action={signOut} className="setup__signout">
          <PendingButton className="resend__button">Sign out</PendingButton>
        </form>
      </div>
    </main>
  );
}

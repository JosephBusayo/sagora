import type { Metadata } from "next";
import Link from "next/link";
import { PageHead } from "@/components/app/Shell";
import { StaffShell } from "@/components/staff/StaffShell";
import { report, remindersOn, STALL_DAYS, type Report } from "@/lib/analytics";
import { requireAdmin } from "@/lib/session";
import "./analytics.css";

export const metadata: Metadata = { title: "Analytics" };
export const dynamic = "force-dynamic";

const PERIODS = [
  { days: 7, label: "Last 7 days" },
  { days: 30, label: "Last 30 days" },
  { days: 90, label: "Last 90 days" },
] as const;

const count = (n: number) => n.toLocaleString("en-GB");
const day = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Freetown" });
const duration = (s: number) => (s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`);
const pct = (part: number, whole: number) => (whole ? Math.round((part / whole) * 100) : 0);

/** One series over days. The heading names it, so there is no legend; each bar says its value on hover or focus. */
function Columns({ rows, unit }: { rows: { day: string; value: number }[]; unit: string }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <figure style={{ margin: 0 }}>
      <div className="an__cols" role="img" aria-label={`${unit} per day, highest ${max}`}>
        <span className="an__max">{count(max)}</span>
        {rows.map((r) => (
          <span key={r.day} className={`an__col${r.value ? "" : " an__col--zero"}`} tabIndex={0} aria-label={`${day(r.day)}: ${r.value} ${unit}`}>
            <i style={{ height: `${(r.value / max) * 100}%` }} />
            <span className="an__tip">{day(r.day)}: {count(r.value)} {unit}</span>
          </span>
        ))}
      </div>
      <div className="an__axis"><span>{day(rows[0].day)}</span><span>{day(rows[rows.length - 1].day)}</span></div>
      <details className="disclosure">
        <summary>Show as a table</summary>
        <div className="an__wrap">
          <table className="an__table">
            <thead><tr><th>Day</th><th className="n">{unit[0].toUpperCase() + unit.slice(1)}</th></tr></thead>
            <tbody>{[...rows].reverse().map((r) => <tr key={r.day}><td>{day(r.day)}</td><td className="n">{count(r.value)}</td></tr>)}</tbody>
          </table>
        </div>
      </details>
    </figure>
  );
}

/** Each step as a bar against the first, with how many stopped between it and the step before. */
function Funnel({ steps }: { steps: Report["providerFunnel"] }) {
  const top = Math.max(1, steps[0]?.people ?? 0);
  return (
    <ol className="an__bars">
      {steps.map((s, i) => {
        const lost = i ? Math.max(0, steps[i - 1].people - s.people) : 0;
        return (
          <li key={s.step} className="an__bar">
            <span>{s.step}</span>
            <span className="an__track"><i style={{ width: `${(s.people / top) * 100}%` }} /></span>
            <span className="an__num">{count(s.people)}</span>
            {i > 0 && lost > 0 && <span className="an__drop">{count(lost)} stopped before this step ({pct(lost, steps[i - 1].people)}%)</span>}
          </li>
        );
      })}
    </ol>
  );
}

export default async function Page({ searchParams }: { searchParams: Promise<{ days?: string }> }) {
  const staff = await requireAdmin();
  const { days: d } = await searchParams;
  const chosen = PERIODS.find((p) => String(p.days) === d) ?? PERIODS[1];
  const r = await report(chosen.days);

  const views = r.visitorsByDay.reduce((n, x) => n + x.views, 0);
  const signIns = r.signInsByDay.reduce((n, x) => n + x.signIns, 0);
  const devTotal = r.devices.reduce((n, x) => n + x.visitors, 0);
  const deviceLabel: Record<string, string> = { mobile: "Phone", tablet: "Tablet", desktop: "Computer" };

  return (
    <StaffShell staff={staff} crumb={{ label: "Analytics", icon: "reports" }}>
      <PageHead title="Analytics" subtitle="Visits, sign-ins and how far people get through registering. Visits are counted only for people who accepted analytics cookies." />
      <nav className="queue-nav" aria-label="Period">
        {PERIODS.map((p) => (
          <Link key={p.days} href={`/staff/analytics?days=${p.days}`} aria-current={p.days === chosen.days ? "page" : undefined}>{p.label}</Link>
        ))}
      </nav>

      <div className="an__kpis">
        <div className="an__kpi"><b>{count(r.consented)}</b><span>Visitors who accepted cookies</span></div>
        <div className="an__kpi"><b>{count(views)}</b><span>Screens viewed</span></div>
        <div className="an__kpi"><b>{count(signIns)}</b><span>Sign-ins</span></div>
        <div className="an__kpi"><b>{count(r.stalled.length)}</b><span>Set-ups stopped for {STALL_DAYS}+ days</span></div>
      </div>

      <div className="an__grid2">
        <section className="staff__item">
          <h2>Visitors per day</h2>
          <Columns rows={r.visitorsByDay.map((x) => ({ day: x.day, value: x.visitors }))} unit="visitors" />
        </section>
        <section className="staff__item">
          <h2>Sign-ins per day</h2>
          <Columns rows={r.signInsByDay.map((x) => ({ day: x.day, value: x.signIns }))} unit="sign-ins" />
        </section>
      </div>

      <div className="an__grid2">
        <section className="staff__item">
          <h2>Provider registration</h2>
          <Funnel steps={r.providerFunnel} />
          <p className="field__helper">All time, read from the accounts and set-ups themselves, so it does not depend on cookies.</p>
        </section>
        <section className="staff__item">
          <h2>Farmer registration and booking</h2>
          <Funnel steps={r.farmerFunnel} />
          <p className="field__helper">All time. Farmers who book without an account are not counted here.</p>
        </section>
      </div>

      <section className="staff__item">
        <h2>Devices</h2>
        {devTotal ? (
          <ul className="an__bars">
            {r.devices.map((x) => (
              <li key={x.device} className="an__bar">
                <span>{deviceLabel[x.device] ?? x.device}</span>
                <span className="an__track"><i style={{ width: `${pct(x.visitors, devTotal)}%` }} /></span>
                <span className="an__num">{count(x.visitors)} ({pct(x.visitors, devTotal)}%)</span>
              </li>
            ))}
          </ul>
        ) : <p className="field__helper">No visits recorded in this period.</p>}
      </section>

      <section className="staff__item">
        <h2>Screens</h2>
        <p className="field__helper">&ldquo;Left from here&rdquo; counts visits that ended on that screen: where people drop off.</p>
        {r.screens.length ? (
          <div className="an__wrap">
            <table className="an__table">
              <thead><tr><th>Screen</th><th className="n">Views</th><th className="n">Average time</th><th className="n">Left from here</th></tr></thead>
              <tbody>
                {r.screens.map((s) => (
                  <tr key={s.path}><td><code>{s.path}</code></td><td className="n">{count(s.views)}</td><td className="n">{s.avgSeconds ? duration(s.avgSeconds) : "–"}</td><td className="n">{count(s.exits)} ({pct(s.exits, s.views)}%)</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <p className="field__helper">No visits recorded in this period.</p>}
      </section>

      <section className="staff__item">
        <h2>Recent sign-ins</h2>
        {r.recentSignIns.length ? (
          <div className="an__wrap">
            <table className="an__table">
              <thead><tr><th>When (Freetown)</th><th>Name</th><th>Email</th><th>Role</th><th>Device</th></tr></thead>
              <tbody>
                {r.recentSignIns.map((s, i) => (
                  <tr key={i}><td>{when(s.at)}</td><td>{s.name}</td><td>{s.email}</td><td>{s.role}</td><td>{deviceLabel[s.device] ?? s.device}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <p className="field__helper">No sign-ins recorded yet.</p>}
      </section>

      <section className="staff__item">
        <h2>Set-ups that stopped</h2>
        <p className="field__helper">
          Providers whose set-up has not changed for {STALL_DAYS} days or more and was never sent for review.{" "}
          {remindersOn()
            ? "A one-off reminder email is on: each is emailed once by the daily job."
            : "Reminder emails are off. Setting ABANDONED_REG_EMAILS=on in the hosting settings turns on one reminder each."}
        </p>
        {r.stalled.length ? (
          <div className="an__wrap">
            <table className="an__table">
              <thead><tr><th>Business</th><th>Email</th><th>Last change</th><th>Reminded</th></tr></thead>
              <tbody>
                {r.stalled.map((s) => (
                  <tr key={s.email + s.since}><td>{s.name || "(no name yet)"}</td><td>{s.email}</td><td>{when(s.since)}</td><td>{s.reminded ? when(s.reminded) : "No"}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <p className="field__helper">None.</p>}
      </section>
    </StaffShell>
  );
}

import Image from "next/image";
import easywayLogo from "@/assets/brand/easyway-logo.png";
import osdLogo from "@/assets/brand/osd-logo.png";
import { OFFICE } from "@/lib/config";

export type AdmissionSlipBooking = {
  fullName: string;
  referenceCode: string;
  modules: string[];
  seatNumber: number | null;
  documentStatus: string;
  idType: string | null;
  idNumber: string | null;
  nationality: string;
  dateOfBirth: string;
  session: {
    title: string;
    level: string;
    venueName: string;
    venueAddress: string;
    startDate: string;
    startTime: string | null;
    arrivalTime: string | null;
  };
};

const MODULE_LABEL: Record<string, string> = {
  full: "Whole exam (Written + Oral)",
  written: "Written",
  oral: "Oral",
  reading: "Lesen",
  listening: "Hören",
  writing: "Schreiben",
  speaking: "Sprechen",
};

function modulesLabel(modules: string[]): string {
  if (modules.includes("full")) return MODULE_LABEL.full;
  return modules.map((m) => MODULE_LABEL[m] ?? m).join(" · ");
}

function formatExamDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

/**
 * Official printable admission slip — Easyway × ÖSD letterhead, seat stub,
 * admitted stamp, and exam-day essentials. Screen and print share one markup;
 * print chrome is stripped via .no-print / print CSS in globals.css.
 */
export default function AdmissionSlip({ booking }: { booking: AdmissionSlipBooking }) {
  const examDate = formatExamDate(booking.session.startDate);
  const arrival = booking.session.arrivalTime
    ? `Arrive by ${booking.session.arrivalTime}`
    : "Arrive 60 minutes before the examination starts";
  const start = booking.session.startTime
    ? `Examination starts at ${booking.session.startTime}`
    : "Start time confirmed on the day";

  return (
    <article
      id="printable-ticket"
      className="admission-slip overflow-hidden rounded-2xl bg-white shadow-xl shadow-[var(--navy)]/15 ring-1 ring-black/5 print:rounded-none print:shadow-none print:ring-0"
    >
      {/* Partnership letterhead */}
      <header className="relative border-b-[3px] border-[var(--gold)] px-5 pb-4 pt-5 sm:px-7">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <Image
              src={easywayLogo}
              alt="Easyway German Language School"
              className="h-14 w-auto sm:h-16"
              priority
            />
            <span className="hidden h-12 w-px bg-[var(--line)] sm:block" aria-hidden="true" />
            <Image
              src={osdLogo}
              alt="ÖSD Licensed Examination Centre"
              className="h-14 w-auto sm:h-[4.25rem]"
              priority
            />
          </div>
          <div className="text-right">
            <p className="text-[10px] font-bold uppercase tracking-[0.22em] text-[var(--ink-soft)]">
              Official document
            </p>
            <p className="mt-1 font-serif-display text-lg font-semibold leading-tight text-[var(--navy)] sm:text-xl">
              Admission Slip
            </p>
            <p className="text-[11px] font-medium text-[var(--ink-soft)]">Zulassungsschein</p>
          </div>
        </div>
        <p className="mt-3 text-[11px] leading-relaxed text-[var(--ink-soft)]">
          {OFFICE.schoolName} · {OFFICE.centreName}
          <span className="mx-1.5 text-[var(--line)]">·</span>
          Licensed ÖSD Examination Centre
        </p>
      </header>

      {/* Body + seat stub */}
      <div
        className={`relative grid ${
          booking.seatNumber !== null
            ? "sm:grid-cols-[1fr_10.5rem] print:grid-cols-[1fr_10.5rem]"
            : ""
        }`}
      >
        <div className="p-5 sm:p-7">
          <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-[var(--gold)]">
            Examination
          </p>
          <h2 className="mt-1 font-serif-display text-xl font-semibold text-[var(--navy)] sm:text-2xl">
            {booking.session.title}
          </h2>
          <p className="mt-1 text-sm text-[var(--ink-soft)]">
            ÖSD Zertifikat {booking.session.level}
          </p>

          <div className="mt-4 space-y-1 text-sm text-[var(--ink)]">
            <p>
              <span className="font-semibold text-[var(--navy)]">{examDate}</span>
            </p>
            <p className="text-[var(--ink-soft)]">
              {booking.session.venueName}
              {booking.session.venueAddress ? ` · ${booking.session.venueAddress}` : ""}
            </p>
            <p className="pt-1 text-xs font-semibold text-[var(--red)]">
              {arrival} — {start}
            </p>
          </div>

          <dl className="mt-6 grid grid-cols-2 gap-x-4 gap-y-4 border-t border-[var(--line)] pt-5 text-sm">
            <div className="col-span-2 sm:col-span-1">
              <dt className="text-[10px] font-bold uppercase tracking-wide text-[var(--ink-soft)]">
                Candidate
              </dt>
              <dd className="mt-0.5 font-semibold text-[var(--navy)]">{booking.fullName}</dd>
            </div>
            <div>
              <dt className="text-[10px] font-bold uppercase tracking-wide text-[var(--ink-soft)]">
                Reference
              </dt>
              <dd className="mt-0.5 font-mono text-sm font-bold tracking-wide text-[var(--navy)]">
                {booking.referenceCode}
              </dd>
            </div>
            <div>
              <dt className="text-[10px] font-bold uppercase tracking-wide text-[var(--ink-soft)]">
                Date of birth
              </dt>
              <dd className="mt-0.5 font-semibold text-[var(--navy)]">
                {new Date(booking.dateOfBirth).toLocaleDateString("en-GB")}
              </dd>
            </div>
            <div>
              <dt className="text-[10px] font-bold uppercase tracking-wide text-[var(--ink-soft)]">
                Citizenship
              </dt>
              <dd className="mt-0.5 font-semibold text-[var(--navy)]">{booking.nationality}</dd>
            </div>
            <div className="col-span-2">
              <dt className="text-[10px] font-bold uppercase tracking-wide text-[var(--ink-soft)]">
                Module(s)
              </dt>
              <dd className="mt-0.5 font-semibold text-[var(--navy)]">
                {modulesLabel(booking.modules)}
              </dd>
            </div>
            {(booking.idType || booking.idNumber) && (
              <div className="col-span-2">
                <dt className="text-[10px] font-bold uppercase tracking-wide text-[var(--ink-soft)]">
                  Identification to present
                </dt>
                <dd className="mt-0.5 font-semibold text-[var(--navy)]">
                  {[booking.idType, booking.idNumber].filter(Boolean).join(" · ")}
                </dd>
              </div>
            )}
          </dl>
        </div>

        {booking.seatNumber !== null && (
          <aside className="relative flex flex-col items-center justify-center border-t border-dashed border-[var(--line)] bg-[var(--gold-soft)]/40 px-4 py-6 text-center sm:border-l sm:border-t-0 print:border-l print:border-t-0 print:bg-[var(--gold-soft)]/25">
            <p className="text-[10px] font-bold uppercase tracking-[0.28em] text-[var(--ink-soft)]">
              Seat
            </p>
            <p className="font-serif-display text-7xl font-bold leading-none text-[var(--navy)]">
              {booking.seatNumber}
            </p>
            <div className="barcode mt-5 w-24 text-[var(--navy)]" aria-hidden="true" />
            <p className="mt-2 font-mono text-[10px] tracking-widest text-[var(--ink-soft)]">
              {booking.referenceCode}
            </p>
            <p className="mt-3 text-[9px] font-semibold uppercase tracking-wide text-[var(--ink-soft)]">
              Tear / present at door
            </p>
          </aside>
        )}

        {/* Official admitted stamp — decorative, prints as ink */}
        <div className="admission-stamp pointer-events-none absolute bottom-6 right-6 sm:right-[11.5rem] print:right-[11.5rem]" aria-hidden="true">
          <span className="admission-stamp-ring">
            <span className="admission-stamp-inner">
              <span className="admission-stamp-word">ADMITTED</span>
              <span className="admission-stamp-sub">Easyway · ÖSD</span>
            </span>
          </span>
        </div>
      </div>

      {/* Exam-day strip */}
      <footer className="border-t border-[var(--line)] bg-[var(--paper)] px-5 py-4 sm:px-7">
        <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-[var(--navy)]">
          Present on examination day
        </p>
        <ul className="mt-2 grid gap-1.5 text-xs leading-relaxed text-[var(--ink-soft)] sm:grid-cols-2">
          <li>• This admission slip, printed</li>
          <li>• International passport data page</li>
          <li>• Normal ballpoint pen (no pencil / fluid)</li>
          <li>• Phones &amp; smart watches switched off</li>
        </ul>
        {booking.documentStatus !== "approved" && (
          <p className="mt-3 text-xs font-semibold text-[var(--red)]">
            Documents are {booking.documentStatus === "rejected" ? "awaiting re-upload" : "still awaiting review"} — bring originals regardless.
          </p>
        )}
        <p className="mt-3 border-t border-[var(--line)] pt-3 text-[10px] leading-relaxed text-[var(--ink-soft)]">
          {OFFICE.addressLine} · {OFFICE.phone} · {OFFICE.email}
          <br />
          Keep this slip until your certificate is collected. Late arrival may refuse admission under ÖSD examination rules.
        </p>
      </footer>
    </article>
  );
}

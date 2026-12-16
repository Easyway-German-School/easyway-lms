import {
  coursePeriod,
  REPORT_ROWS,
  REPORT_SKILL_MAX,
  verdictFor,
  type ResultReportData,
} from "@/lib/score-sheet";

/**
 * The result report on screen: the same sheet the PDF draws
 * (lib/result-report-pdf.ts), used for the tutor's preview and the student's
 * own page. White paper in every theme, because it is a document.
 */
export default function ResultReportDocument({ report }: { report: ResultReportData }) {
  const period = coursePeriod(report);
  const cell = "border border-slate-900 px-2 py-1.5 text-left align-middle sm:px-3";
  // v2 reports print their own literal /100-per-skill, /400-grand-total figures;
  // v1 (frozen, historical) prints the /25-per-skill, /100-grand-total it always has.
  const skillMax = report.raw ? report.raw.maxTotal / REPORT_ROWS.length : REPORT_SKILL_MAX;
  const grandMax = report.raw ? report.raw.maxTotal : REPORT_SKILL_MAX * REPORT_ROWS.length;
  const skillScore = (skill: (typeof REPORT_ROWS)[number]["skill"]) => (report.raw ? report.raw.skills[skill] : report.skills[skill]);
  const grandScore = report.raw ? report.raw.total : report.total;

  return (
    <div className="mx-auto w-full max-w-[640px] bg-white p-5 font-serif text-slate-900 shadow-lg sm:p-10">
      <header className="flex items-center gap-3 border-b border-slate-200 pb-4">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/logo-mark.png" alt="" className="h-12 w-12 shrink-0 object-contain sm:h-14 sm:w-14" />
        <div className="min-w-0">
          <p className="text-base font-bold leading-tight text-[#B5202A] sm:text-xl">
            Easyway German Language School
          </p>
          <p className="mt-1 text-[11px] leading-tight text-slate-500 sm:text-xs">
            23 Unity Road, Off Toyin Street, Ikeja, Lagos, Nigeria.
          </p>
        </div>
      </header>

      <div className="mt-7 space-y-5 text-lg sm:text-xl">
        <p className="text-2xl">{report.level}</p>
        {period && <p className="whitespace-pre-wrap">{period}</p>}
        <p className="break-words">{report.studentName}</p>
        <p>Ergebnisse</p>
      </div>

      <table className="mt-7 w-full table-fixed border-collapse text-[11px] sm:text-sm">
        <colgroup>
          <col className="w-[40%]" />
          <col className="w-[30%]" />
          <col className="w-[30%]" />
        </colgroup>
        <thead>
          <tr>
            <th className={cell} />
            <th className={`${cell} font-normal`}>erreichte Punktzahl</th>
            <th className={`${cell} font-normal`}>maximale Punktzahl</th>
          </tr>
        </thead>
        <tbody>
          {REPORT_ROWS.map(({ skill, label }) => (
            <tr key={skill}>
              <td className={cell}>{label}</td>
              <td className={cell}>{skillScore(skill)}</td>
              <td className={cell}>{skillMax}</td>
            </tr>
          ))}
          <tr className="font-bold">
            <td className={`${cell} break-words`}>GESAMTPUNKTZAHL</td>
            <td className={cell}>{grandScore}</td>
            <td className={cell}>{grandMax}</td>
          </tr>
        </tbody>
      </table>

      <p className="mt-9 text-xl sm:text-2xl">
        = <span className="font-bold underline underline-offset-4">{verdictFor(report.passed)}</span>
      </p>
      {report.studentCode && <p className="mt-8 text-xs text-slate-500">Student ID: {report.studentCode}</p>}
    </div>
  );
}

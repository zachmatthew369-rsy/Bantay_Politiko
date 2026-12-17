import { ExternalLink } from 'lucide-react';

const reports = [
  {
    title: 'FY 2026 General Appropriations Act',
    agency: 'Department of Budget and Management',
    url: 'https://www.dbm.gov.ph/index.php/2026/general-appropriations-act-gaa-fy-2026',
  },
  {
    title: 'Infrastructure contract records',
    agency: 'Department of Public Works and Highways',
    url: 'https://transparency.dpwh.gov.ph/',
  },
  {
    title: 'Annual audit reports',
    agency: 'Commission on Audit',
    url: 'https://www.coa.gov.ph/reports/annual-audit-reports/',
  },
  {
    title: 'Annual financial reports',
    agency: 'Commission on Audit',
    url: 'https://www.coa.gov.ph/reports/annual-financial-reports/',
  },
];

export function ReportsView() {
  return (
    <section className="mx-auto max-w-5xl space-y-6 px-4 py-8 sm:px-6 lg:px-8">
      <h1 className="text-2xl font-black text-[#102A56] sm:text-3xl">Official reports and records</h1>
      <ul className="divide-y divide-slate-200 rounded-2xl border border-slate-200 bg-white">
        {reports.map((report) => (
          <li key={report.url} className="p-4 sm:p-5">
            <p className="text-sm text-slate-600">{report.agency}</p>
            <a href={report.url} target="_blank" rel="noopener noreferrer"
              className="inline-flex min-h-11 items-center gap-2 font-semibold text-blue-700 underline underline-offset-4">
              {report.title} <ExternalLink aria-hidden="true" className="size-4 shrink-0" />
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}
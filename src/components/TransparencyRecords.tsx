import { useEffect, useId, useRef, type ReactNode } from 'react';
import { ExternalLink, X } from 'lucide-react';
import {
  formatPesos, formatProjectAmount, formatSourceDate,
  type GovernmentProject, type PublicBudget, type PublicSource,
} from '../data/transparency';

export function SourceLink({ source }: { source: PublicSource }) {
  return (
    <a href={source.url} target="_blank" rel="noopener noreferrer"
      aria-label={`Open official source from ${source.name} in a new tab`}
      className="inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-blue-700 underline underline-offset-4 hover:text-blue-900">
      {source.name} <ExternalLink aria-hidden="true" className="size-3.5 shrink-0" />
    </a>
  );
}

export function RecordDates({ source }: { source: PublicSource }) {
  return (
    <div className="text-xs leading-relaxed text-slate-600">
      {source.reportedOn && <span>Reported <time dateTime={source.reportedOn}>{formatSourceDate(source.reportedOn)}</time> · </span>}
      <span>Source checked <time dateTime={source.observedOn}>{formatSourceDate(source.observedOn)}</time></span>
    </div>
  );
}

export function ProjectProgress({ project }: { project: GovernmentProject }) {
  return (
    <div>
      <p className="text-sm font-semibold text-slate-800">{project.status}</p>
      {project.progress == null
        ? <p className="text-xs text-slate-600">Physical progress percentage unavailable</p>
        : <div className="mt-1.5 flex items-center gap-2">
            <progress aria-label={`Publisher-reported physical progress for ${project.title}`}
              value={project.progress} max={100} className="h-2 w-full overflow-hidden rounded-full accent-blue-700" />
            <span className="shrink-0 text-xs font-semibold tabular-nums text-slate-700">{project.progress}%</span>
          </div>}
    </div>
  );
}

export function ProjectCard({ project, onOpen, officialRole }: {
  project: GovernmentProject;
  onOpen: () => void;
  officialRole?: string;
}) {
  return (
    <article className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
      <div>
        <p className="text-xs font-semibold text-slate-600">
          {project.sector}{project.contractId && ` · Contract ${project.contractId}`}
        </p>
        <h3 className="mt-1 text-base font-bold text-slate-900">
          <button type="button" onClick={onOpen} className="min-h-11 text-left hover:text-blue-700 hover:underline">
            {project.title}
          </button>
        </h3>
        <p className="text-sm text-slate-600">{project.location}</p>
        {officialRole && <p className="mt-1 text-sm text-slate-700">{officialRole}</p>}
      </div>
      <p className="text-sm text-slate-700">
        {project.amountLabel ?? 'Project amount'} <strong className="ml-1 text-slate-950 tabular-nums">{formatProjectAmount(project)}</strong>
      </p>
      <ProjectProgress project={project} />
      <div className="mt-auto border-t border-slate-100 pt-1">
        <SourceLink source={project.source} />
        <RecordDates source={project.source} />
      </div>
    </article>
  );
}

export function BudgetRecords({ records }: { records: PublicBudget[] }) {
  return (
    <ul className="divide-y divide-slate-200 overflow-hidden rounded-2xl border border-slate-200 bg-white">
      {records.map((budget) => (
        <li key={budget.id} className="grid gap-x-8 gap-y-2 p-4 sm:grid-cols-[1fr_auto] sm:p-5">
          <div>
            <p className="text-xs font-semibold text-slate-600">FY {budget.fiscalYear} · {budget.scope}</p>
            <h3 className="mt-1 font-bold text-slate-900">{budget.entity}</h3>
            <p className="text-sm text-slate-700">{budget.basis}</p>
            {budget.officialRole && <p className="mt-1 text-sm text-slate-700">{budget.officialRole}</p>}
          </div>
          <p className="font-bold tabular-nums text-slate-950 sm:text-right">
            {budget.approximate && 'Approx. '}{formatPesos(budget.amountCentavos)}
          </p>
          <div className="sm:col-span-2">
            <SourceLink source={budget.source} />
            <RecordDates source={budget.source} />
          </div>
        </li>
      ))}
    </ul>
  );
}

export function RecordDialog({ title, onClose, children }: {
  title: string; onClose: () => void; children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => node?.close();
  }, []);

  return (
    <dialog ref={dialog} aria-labelledby={titleId}
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      className="fixed inset-0 m-auto max-h-[90dvh] w-[calc(100%-2rem)] max-w-3xl overflow-auto rounded-3xl border border-slate-200 bg-white p-0 text-slate-900 shadow-xl backdrop:bg-slate-950/70">
      <header className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-slate-200 bg-white px-5 py-3 sm:px-7">
        <h2 id={titleId} className="text-lg font-bold">{title}</h2>
        <button type="button" aria-label="Close dialog" onClick={onClose}
          className="grid size-11 shrink-0 place-items-center rounded-full text-slate-700 hover:bg-slate-100">
          <X aria-hidden="true" className="size-5" />
        </button>
      </header>
      <div className="space-y-4 p-5 sm:p-7">{children}</div>
    </dialog>
  );
}

import { governmentProjects } from '../data/transparency';

export function NationalTransparencyOverview({ onViewProjects }: { onViewProjects: () => void }) {
  const counts = Object.entries(governmentProjects.reduce<Record<string, number>>((total, project) => {
    total[project.source.name] = (total[project.source.name] ?? 0) + 1;
    return total;
  }, {}));

  return (
    <section className="h-full rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
      <h2 className="text-lg font-extrabold text-[#102A56]">Project source coverage</h2>
      <p className="mt-2 text-sm leading-relaxed text-slate-600">Counts reflect the project records available in this tracker.</p>
      <dl className="mt-4 divide-y divide-slate-100">
        {counts.map(([publisher, count]) => (
          <div key={publisher} className="flex items-center justify-between gap-3 py-3">
            <dt className="text-sm text-slate-700">{publisher}</dt>
            <dd className="font-bold tabular-nums text-slate-900">{count}</dd>
          </div>
        ))}
      </dl>
      <button onClick={onViewProjects} className="mt-3 min-h-11 text-sm font-semibold text-blue-700 underline underline-offset-4">Browse project records</button>
    </section>
  );
}

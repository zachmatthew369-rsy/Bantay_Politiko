import { ArrowRight } from 'lucide-react';
import { governmentProjects, type GovernmentProject } from '../data/transparency';
import { ProjectCard } from './TransparencyRecords';

export function LatestProjectsCard({ onSelectProject, onViewAllProjects }: {
  onSelectProject: (project: GovernmentProject) => void;
  onViewAllProjects: () => void;
}) {
  return (
    <section className="flex h-full flex-col gap-4 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-x-3">
        <h2 className="text-lg font-extrabold text-[#102A56]">Government projects</h2>
        <button type="button" onClick={onViewAllProjects}
          className="inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-blue-700 hover:underline">
          Browse all <ArrowRight aria-hidden="true" className="size-4" />
        </button>
      </div>
      {governmentProjects.slice(0, 3).map((project) => (
        <ProjectCard key={project.id} project={project} onOpen={() => onSelectProject(project)} />
      ))}
      {!governmentProjects.length && <p className="text-sm text-slate-600">No official project records are available.</p>}
    </section>
  );
}

import snapshot from './transparency.json';
import type { PoliticianRoleCategory } from '../types';

export interface PublicSource {
  name: string;
  url: string;
  observedOn: string;
  reportedOn: string | null;
}

export interface GovernmentProject {
  id: string;
  title: string;
  location: string;
  area?: string | null;
  sector: string;
  agency?: string;
  contractor?: string;
  contractId?: string;
  amountCentavos?: number;
  amountLabel?: string;
  amountQualifier?: string;
  status: string;
  progress?: number;
  officials: { id: string; role: string }[];
  source: PublicSource;
}

export interface PublicBudget {
  id: string;
  entity: string;
  fiscalYear: number;
  scope: string;
  basis: string;
  amountCentavos: number;
  approximate: boolean;
  officialId: string | null;
  officialRole?: string;
  source: PublicSource;
}

export const governmentProjects: GovernmentProject[] = [...snapshot.projects].sort((a, b) =>
  (b.source.reportedOn ?? b.source.observedOn).localeCompare(a.source.reportedOn ?? a.source.observedOn) ||
  a.title.localeCompare(b.title)
);
export const publicBudgets: PublicBudget[] = snapshot.budgets;

const pesos = new Intl.NumberFormat('en-PH', {
  style: 'currency', currency: 'PHP', minimumFractionDigits: 0, maximumFractionDigits: 2,
});
const dates = new Intl.DateTimeFormat('en-PH', {dateStyle: 'medium', timeZone: 'Asia/Manila'});

export const formatPesos = (centavos: number) => pesos.format(centavos / 100);
export const formatSourceDate = (date: string) => dates.format(new Date(`${date}T00:00:00+08:00`));

export function formatProjectAmount(project: GovernmentProject) {
  if (project.amountCentavos == null) return 'Unavailable in source';
  return [project.amountQualifier, formatPesos(project.amountCentavos)].filter(Boolean).join(' ');
}

export function projectsForOfficial(id: string) {
  return governmentProjects.filter((project) => project.officials.some((official) => official.id === id));
}

export function projectCoverageLabel(id: string) {
  const count = projectsForOfficial(id).length;
  if (!count) return 'Project coverage unavailable';
  return count === 1 ? '1 linked project' : `${count} linked projects`;
}

export function budgetsForOfficial(id: string) {
  return publicBudgets.filter((budget) => budget.officialId === id);
}

export function chamberBudgetForRole(role: PoliticianRoleCategory) {
  if (role === 'Senator') return publicBudgets.find((budget) => budget.id === 'ph-senate-2026');
  if (role === 'Congressman') return publicBudgets.find((budget) => budget.id === 'ph-house-2026');
}

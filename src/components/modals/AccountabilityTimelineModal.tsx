import { RecordDialog } from '../TransparencyRecords';

export function AccountabilityTimelineModal({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) {
  if (!isOpen) return null;
  return (
    <RecordDialog title="Public accountability timeline" onClose={onClose}>
      <p className="text-sm text-slate-700">No audit events with an official record are indexed in this timeline.</p>
      <a href="https://www.coa.gov.ph/reports/annual-audit-reports/" target="_blank" rel="noopener noreferrer"
        className="inline-flex min-h-11 items-center text-sm font-semibold text-blue-700 underline underline-offset-4">
        Commission on Audit annual audit reports
      </a>
    </RecordDialog>
  );
}
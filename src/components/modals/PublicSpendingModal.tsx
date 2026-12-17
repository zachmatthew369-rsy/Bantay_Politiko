import { publicBudgets } from '../../data/transparency';
import { BudgetRecords, RecordDialog } from '../TransparencyRecords';

export function PublicSpendingModal({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) {
  if (!isOpen) return null;
  return (
    <RecordDialog title="Public budget records" onClose={onClose}>
      <p className="text-sm text-slate-600">Amounts reflect approved appropriations. Obligations and disbursements are unavailable in these records.</p>
      {publicBudgets.length ? <BudgetRecords records={publicBudgets} /> : <p>No official budget records are available.</p>}
    </RecordDialog>
  );
}

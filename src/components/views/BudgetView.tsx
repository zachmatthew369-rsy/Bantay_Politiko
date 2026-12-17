import { publicBudgets } from '../../data/transparency';
import { BudgetRecords } from '../TransparencyRecords';

export function BudgetView() {
  return (
    <section className="mx-auto max-w-5xl space-y-6 px-4 py-8 sm:px-6 lg:px-8">
      <header>
        <h1 className="text-2xl font-black text-[#102A56] sm:text-3xl">Public budget records</h1>
        <p className="mt-2 max-w-3xl text-sm leading-relaxed text-slate-600">
          Official appropriations for the offices and governments covered by this tracker. Obligation and disbursement figures are unavailable in these records.
        </p>
      </header>
      {publicBudgets.length ? <BudgetRecords records={publicBudgets} /> : <p>No official budget records are available.</p>}
    </section>
  );
}

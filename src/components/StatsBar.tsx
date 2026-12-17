import React from 'react';
import { Users, FolderKanban, Coins, ShieldCheck, ArrowUpRight } from 'lucide-react';
import { governmentProjects, publicBudgets } from '../data/transparency';

interface StatsBarProps {
  onStatClick?: (statKey: string) => void;
  totalPoliticiansCount?: number;
  totalCitizenVotesCount?: number;
}

export const StatsBar: React.FC<StatsBarProps> = ({
  onStatClick,
  totalPoliticiansCount = 0,
  totalCitizenVotesCount = 0
}) => {
  const stats = [
    {
      id: 'politicians',
      icon: Users,
      iconBg: 'bg-blue-50 text-blue-600',
      label: 'Total Politicians Tracked',
      value: totalPoliticiansCount.toLocaleString(),
      tooltip: 'Officials listed in the directory.'
    },
    {
      id: 'projects',
      icon: FolderKanban,
      iconBg: 'bg-blue-50 text-blue-600',
      label: 'Published project records',
      value: governmentProjects.length.toLocaleString(),
      tooltip: 'Project records included in the tracker.'
    },
    {
      id: 'budget',
      icon: Coins,
      iconBg: 'bg-blue-50 text-blue-600',
      label: 'Public budget records',
      value: publicBudgets.length.toLocaleString(),
      tooltip: 'Official appropriations included in the tracker.'
    },
    {
      id: 'votes',
      icon: ShieldCheck,
      iconBg: 'bg-blue-50 text-blue-600',
      label: 'Total Citizen Votes',
      value: totalCitizenVotesCount.toLocaleString(),
      tooltip: 'Accurate, real-time count of gated single-vote citizen sentiments recorded on the backend.'
    }
  ];

  return (
    <div className="relative -mt-8 sm:-mt-10 md:-mt-12 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 z-20">
      <div className="bg-white rounded-2xl md:rounded-3xl shadow-xl shadow-slate-200/50 border border-slate-100 p-4 sm:p-6 transition-all duration-200">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-6 divide-y sm:divide-y-0 sm:divide-x divide-slate-100">
          {stats.map((stat, index) => {
            const Icon = stat.icon;
            return (
              <button
                type="button"
                key={stat.id}
                onClick={() => onStatClick?.(stat.id)}
                className={`flex items-center gap-4 pt-3 sm:pt-0 ${
                  index !== 0 ? 'sm:pl-6' : ''
                } cursor-pointer text-left group hover:bg-slate-50/60 p-2 rounded-xl transition-colors`}
                title={stat.tooltip}
              >
                {/* Round Icon Badge */}
                <div className="w-12 h-12 rounded-full bg-blue-100/70 text-[#0757D9] flex items-center justify-center shrink-0 group-hover:scale-105 group-hover:bg-blue-600 group-hover:text-white transition-all duration-200 shadow-xs">
                  <Icon className="w-6 h-6" />
                </div>

                {/* Metric Content */}
                <div className="flex flex-col min-w-0">
                  <span className="text-xs text-slate-500 font-medium truncate">
                    {stat.label}
                  </span>
                  <div className="flex items-center gap-2 mt-0.5">
                    <span className="text-xl sm:text-2xl font-black text-[#102A56] tracking-tight tabular-nums">
                      {stat.value}
                    </span>
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};

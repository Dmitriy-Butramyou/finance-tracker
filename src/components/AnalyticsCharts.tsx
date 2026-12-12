import React, { useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  FinanceAccount,
  LedgerEntry,
  TimeRange,
  WorkspaceView,
} from '../types/finance';
import {
  computeBalanceHistory,
  computeMonthlyGrowth,
  formatCompactCurrency,
  formatCurrency,
  formatDateDisplay,
} from '../utils/formatters';

interface AnalyticsChartsProps {
  accounts: FinanceAccount[];
  entries: LedgerEntry[];
  activeView: WorkspaceView;
  currencySymbol: string;
}

export const AnalyticsCharts: React.FC<AnalyticsChartsProps> = ({
  accounts,
  entries,
  activeView,
  currencySymbol,
}) => {
  const [timeRange, setTimeRange] = useState<TimeRange>('3M');
  const yAxisWidth = currencySymbol.length > 1 ? 84 : 68;

  const balanceHistory = useMemo(
    () => computeBalanceHistory(accounts, entries, timeRange),
    [accounts, entries, timeRange]
  );

  const monthlyGrowth = useMemo(
    () => computeMonthlyGrowth(accounts, entries, 6),
    [accounts, entries]
  );

  const startBalance = balanceHistory[0]?.balance ?? 0;
  const endBalance = balanceHistory[balanceHistory.length - 1]?.balance ?? 0;
  const periodDelta = endBalance - startBalance;

  const viewLabel =
    activeView === 'personal'
      ? 'Personal Space'
      : activeView === 'family'
      ? 'Family Space'
      : 'Combined Net Worth';

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
      {/* Chart 1: Total Balance Over Time (1M, 3M, 1Y, All) */}
      <div className="xl:col-span-7 bg-white border border-[#E5E0D8] p-6 flex flex-col justify-between">
        <div>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-[#E5E0D8] mb-5">
            <div>
              <div className="text-xs text-[#57534E] mb-1">
                {viewLabel} · Historical Valuation
              </div>
              <h2 className="font-display text-lg font-semibold text-[#18181B]">
                Total Balance Over Time
              </h2>
            </div>

            {/* Interactive Time Horizon Selector */}
            <div className="flex items-center gap-1 p-1 bg-[#FAF8F5] border border-[#E5E0D8] self-start sm:self-auto">
              {(['1M', '3M', '1Y', 'ALL'] as TimeRange[]).map((range) => (
                <button
                  key={range}
                  type="button"
                  onClick={() => setTimeRange(range)}
                  className={`px-3 py-1 text-xs font-mono font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    timeRange === range
                      ? 'bg-[#18181B] text-white'
                      : 'text-[#57534E] hover:text-[#18181B]'
                  }`}
                >
                  {range === 'ALL' ? 'All' : range}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-baseline justify-between gap-4 mb-4">
            <div>
              <span className="text-xs text-[#57534E] mr-2">Current Total:</span>
              <span className="font-mono text-xl font-semibold tabular-nums text-[#18181B]">
                {formatCurrency(endBalance, currencySymbol)}
              </span>
            </div>
            <div className="text-xs font-mono tabular-nums">
              <span className="text-[#57534E] mr-1.5">Period Change ({timeRange}):</span>
              <span
                className={`font-semibold ${
                  periodDelta > 0
                    ? 'text-[#15803D]'
                    : periodDelta < 0
                    ? 'text-[#B91C1C]'
                    : 'text-[#57534E]'
                }`}
              >
                {formatCurrency(periodDelta, currencySymbol, true)}
              </span>
            </div>
          </div>
        </div>

        <div className="h-64 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart
              data={balanceHistory}
              margin={{ top: 8, right: 12, left: 4, bottom: 0 }}
            >
              <defs>
                <linearGradient id="balanceFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#0F5338" stopOpacity={0.22} />
                  <stop offset="95%" stopColor="#0F5338" stopOpacity={0.01} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="#E5E0D8" vertical={false} />
              <XAxis
                dataKey="label"
                tick={{ fontSize: 11, fill: '#57534E', fontFamily: 'JetBrains Mono' }}
                axisLine={{ stroke: '#E5E0D8' }}
                tickLine={false}
                minTickGap={24}
              />
              <YAxis
                tickFormatter={(val: number) => formatCompactCurrency(val, currencySymbol)}
                tick={{ fontSize: 11, fill: '#57534E', fontFamily: 'JetBrains Mono' }}
                axisLine={false}
                tickLine={false}
                width={yAxisWidth}
              />
              <Tooltip
                content={({ active, payload }) => {
                  if (!active || !payload || !payload.length) return null;
                  const point = payload[0].payload as {
                    date: string;
                    balance: number;
                  };
                  return (
                    <div className="bg-white border border-[#18181B] px-3 py-2 text-xs">
                      <div className="text-[#57534E] font-mono mb-1">
                        {formatDateDisplay(point.date)}
                      </div>
                      <div className="font-mono font-semibold text-sm tabular-nums text-[#18181B]">
                        {formatCurrency(point.balance, currencySymbol)}
                      </div>
                    </div>
                  );
                }}
              />
              <Area
                type="monotone"
                dataKey="balance"
                stroke="#0F5338"
                strokeWidth={2}
                fillOpacity={1}
                fill="url(#balanceFill)"
                isAnimationActive={false}
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Chart 2: Monthly Growth & Losses (Excludes Internal Transfers) */}
      <div className="xl:col-span-5 bg-white border border-[#E5E0D8] p-6 flex flex-col justify-between">
        <div>
          <div className="pb-4 border-b border-[#E5E0D8] mb-5">
            <div className="text-xs text-[#57534E] mb-1">
              Net +/- Per Month · Internal Transfers Excluded
            </div>
            <h2 className="font-display text-lg font-semibold text-[#18181B]">
              Monthly Growth &amp; Losses
            </h2>
          </div>

          <div className="flex items-center gap-6 text-xs text-[#57534E] mb-4">
            <div className="flex items-center gap-2">
              <span className="w-3 h-3 bg-[#15803D] inline-block" />
              <span>Net Gain (+)</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="w-3 h-3 bg-[#B91C1C] inline-block" />
              <span>Net Loss (-)</span>
            </div>
          </div>
        </div>

        <div className="h-64 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={monthlyGrowth}
              margin={{ top: 8, right: 12, left: 4, bottom: 0 }}
            >
              <CartesianGrid strokeDasharray="3 3" stroke="#E5E0D8" vertical={false} />
              <XAxis
                dataKey="monthLabel"
                tick={{ fontSize: 11, fill: '#57534E', fontFamily: 'JetBrains Mono' }}
                axisLine={{ stroke: '#E5E0D8' }}
                tickLine={false}
              />
              <YAxis
                tickFormatter={(val: number) => formatCompactCurrency(val, currencySymbol)}
                tick={{ fontSize: 11, fill: '#57534E', fontFamily: 'JetBrains Mono' }}
                axisLine={false}
                tickLine={false}
                width={yAxisWidth}
              />
              <ReferenceLine y={0} stroke="#57534E" strokeWidth={1} />
              <Tooltip
                cursor={{ fill: '#FAF8F5' }}
                content={({ active, payload }) => {
                  if (!active || !payload || !payload.length) return null;
                  const pt = payload[0].payload as {
                    monthLabel: string;
                    deposits: number;
                    withdrawals: number;
                    net: number;
                  };
                  return (
                    <div className="bg-white border border-[#18181B] p-3 text-xs space-y-1.5 font-mono tabular-nums">
                      <div className="font-sans font-semibold text-[#18181B] border-b border-[#E5E0D8] pb-1">
                        {pt.monthLabel} (Excl. Transfers)
                      </div>
                      <div className="flex justify-between gap-4">
                        <span className="text-[#57534E]">Deposits (+):</span>
                        <span className="text-[#15803D]">
                          {formatCurrency(pt.deposits, currencySymbol, true)}
                        </span>
                      </div>
                      <div className="flex justify-between gap-4">
                        <span className="text-[#57534E]">Withdrawals (-):</span>
                        <span className="text-[#B91C1C]">
                          {pt.withdrawals > 0
                            ? formatCurrency(-pt.withdrawals, currencySymbol)
                            : formatCurrency(0, currencySymbol)}
                        </span>
                      </div>
                      <div className="flex justify-between gap-4 pt-1 border-t border-[#E5E0D8] font-semibold">
                        <span className="text-[#18181B]">Net Growth:</span>
                        <span
                          className={
                            pt.net > 0
                              ? 'text-[#15803D]'
                              : pt.net < 0
                              ? 'text-[#B91C1C]'
                              : 'text-[#57534E]'
                          }
                        >
                          {formatCurrency(pt.net, currencySymbol, true)}
                        </span>
                      </div>
                    </div>
                  );
                }}
              />
              <Bar dataKey="net" radius={[2, 2, 0, 0]} isAnimationActive={false}>
                {monthlyGrowth.map((entry) => (
                  <Cell
                    key={entry.monthKey}
                    fill={entry.net >= 0 ? '#15803D' : '#B91C1C'}
                  />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>
    </div>
  );
};

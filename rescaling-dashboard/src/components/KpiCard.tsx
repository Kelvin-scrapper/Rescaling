import { type ReactNode  } from 'react';
import { Card } from './ui/card';

// One headline figure: label + date on top, big value, one-line context underneath.
export default function KpiCard({
  label,
  date,
  value,
  unit,
  footer,
  action,
}: {
  label: string;
  date?: string;
  value: ReactNode;
  unit?: ReactNode;
  footer?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <Card className="flex flex-col gap-3 p-5">
      <div className="flex items-start justify-between gap-2">
        <span className="text-sm text-muted">{label}</span>
        {date && <span className="font-mono text-xs text-faint">{date}</span>}
      </div>
      <div className="flex items-baseline gap-2">
        <span className="text-[28px] font-bold leading-none tracking-tight">{value}</span>
        {unit && <span className="text-[15px] text-muted">{unit}</span>}
      </div>
      <div className="flex items-center justify-between gap-2 text-[13px]">
        <span className="font-mono text-muted">{footer}</span>
        {action}
      </div>
    </Card>
  );
}

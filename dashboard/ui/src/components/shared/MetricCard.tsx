import React, { ReactNode } from 'react';

interface MetricCardProps {
  value: string | number;
  label: string;
  subtitle?: string;
  color?: string;
  icon?: ReactNode;
}

export const MetricCard: React.FC<MetricCardProps> = ({
  value,
  label,
  subtitle,
  color,
  icon,
}) => {
  return (
    <div className="bg-card border border-border rounded-xl p-4">
      {icon && (
        <div
          className="inline-flex items-center justify-center w-10 h-10 rounded-lg mb-3"
          style={{ backgroundColor: color ? `${color}1a` : 'var(--secondary)' }}
        >
          <span style={color ? { color } : undefined}>{icon}</span>
        </div>
      )}
      <div
        className="text-2xl font-semibold tabular-nums"
        style={color ? { color } : undefined}
      >
        {value}
      </div>
      <div className="text-[13px] text-foreground font-medium mt-1">{label}</div>
      {subtitle && (
        <div className="text-xs text-muted-foreground mt-0.5">{subtitle}</div>
      )}
    </div>
  );
};

export default MetricCard;

import React, { ReactNode } from 'react';

interface StatCardProps {
  value: string | number;
  label: string;
  color?: string;
  icon?: ReactNode;
}

export const StatCard: React.FC<StatCardProps> = ({
  value,
  label,
  color,
  icon,
}) => {
  return (
    <div className="bg-card border border-border rounded-xl p-4 text-center">
      {icon && (
        <div className="flex justify-center mb-2 text-muted-foreground">{icon}</div>
      )}
      <div
        className="text-2xl font-semibold tabular-nums"
        style={color ? { color } : undefined}
      >
        {value}
      </div>
      <div className="text-xs text-muted-foreground mt-1">{label}</div>
    </div>
  );
};

export default StatCard;

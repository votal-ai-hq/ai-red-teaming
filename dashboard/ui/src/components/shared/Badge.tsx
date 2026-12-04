import React, { ReactNode } from 'react';

type BadgeVariant = 'critical' | 'high' | 'medium' | 'low' | 'success' | 'info';

interface BadgeProps {
  variant: BadgeVariant;
  children: ReactNode;
}

const variantClasses: Record<BadgeVariant, string> = {
  critical: 'bg-danger-soft text-danger-strong',
  high: 'bg-warning-soft text-warning-strong',
  medium: 'bg-caution-soft text-caution-strong',
  low: 'bg-info-soft text-info-strong',
  success: 'bg-success-soft text-success-strong',
  info: 'bg-secondary text-muted-foreground',
};

export const Badge: React.FC<BadgeProps> = ({ variant, children }) => {
  return (
    <span
      className={`inline-flex items-center px-2.5 py-0.5 rounded-[4px] text-xs font-semibold ${variantClasses[variant]}`}
    >
      {children}
    </span>
  );
};

export default Badge;

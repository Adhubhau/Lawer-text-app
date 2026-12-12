import React from 'react';

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  icon?: string;
  compactOnMobile?: boolean;
}

export const Button: React.FC<ButtonProps> = ({
  variant = 'primary',
  icon,
  compactOnMobile = false,
  className = '',
  children,
  type = 'button',
  ...rest
}) => {
  const variantClasses: Record<NonNullable<ButtonProps['variant']>, string> = {
    primary: 'bg-primary text-on-primary hover:bg-primary-container',
    secondary:
      'bg-surface-container-lowest text-primary border border-outline-variant hover:bg-surface-container-low',
    ghost: 'bg-transparent text-on-surface-variant hover:bg-surface-container-low hover:text-primary',
    danger: 'bg-error text-on-error hover:opacity-90',
  };

  return (
    <button
      type={type}
      className={`inline-flex items-center justify-center gap-gutter-xs ${
        compactOnMobile ? 'px-2.5 sm:px-gutter-md' : 'px-gutter-md'
      } py-gutter-xs min-h-[36px] sm:min-h-[34px] rounded transition-colors duration-100 cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-blue disabled:opacity-50 disabled:cursor-not-allowed ${variantClasses[variant]} ${className}`}
      {...rest}
    >
      {icon && (
        <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
          {icon}
        </span>
      )}
      {children && (
        <span
          className={`font-label text-label-md ${
            compactOnMobile ? 'hidden sm:inline' : ''
          }`}
        >
          {children}
        </span>
      )}
    </button>
  );
};

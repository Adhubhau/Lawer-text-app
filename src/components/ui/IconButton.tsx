import React from 'react';

export interface IconButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  icon: string;
  active?: boolean;
  bordered?: boolean;
  filledIcon?: boolean;
  size?: 'sm' | 'md';
  iconSize?: number;
}

export const IconButton: React.FC<IconButtonProps> = ({
  icon,
  active = false,
  bordered = false,
  filledIcon = false,
  size = 'md',
  iconSize = 18,
  className = '',
  disabled = false,
  type = 'button',
  ...rest
}) => {
  const sizeClass =
    size === 'sm' ? 'w-8 h-8 rounded' : 'w-9 h-9 rounded-sm';

  const stateClass = disabled
    ? 'text-outline-variant cursor-not-allowed'
    : active
    ? 'bg-accent-blue-soft text-accent-blue border border-accent-blue cursor-pointer'
    : bordered
    ? 'bg-surface-container-lowest text-on-surface-variant border border-outline-variant hover:bg-surface-container-low hover:text-primary cursor-pointer'
    : 'text-on-surface-variant hover:bg-surface-container-low hover:text-primary cursor-pointer';

  return (
    <button
      type={type}
      disabled={disabled}
      aria-pressed={active || undefined}
      className={`inline-flex items-center justify-center shrink-0 transition-colors duration-100 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent-blue ${sizeClass} ${stateClass} ${className}`}
      {...rest}
    >
      <span
        className="material-symbols-outlined"
        style={{
          fontSize: `${iconSize}px`,
          fontVariationSettings: filledIcon ? "'FILL' 1" : "'FILL' 0",
        }}
        aria-hidden="true"
      >
        {icon}
      </span>
    </button>
  );
};

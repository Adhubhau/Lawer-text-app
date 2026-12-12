import React from 'react';

interface WorkspaceCardProps extends React.HTMLAttributes<HTMLElement> {
  variant?: 'elevated' | 'sticky';
  highlighted?: boolean;
  connectSource?: boolean;
  cardRef?: (el: HTMLElement | null) => void;
}

export const WorkspaceCard: React.FC<WorkspaceCardProps> = ({
  variant = 'elevated',
  highlighted = false,
  connectSource = false,
  cardRef,
  className = '',
  children,
  ...rest
}) => {
  const bgClass =
    variant === 'sticky' ? 'bg-highlight-amber' : 'bg-surface-container-lowest';

  const borderClass = connectSource
    ? 'border-2 border-accent-blue ring-4 ring-accent-blue/20'
    : highlighted
    ? 'border border-accent-blue'
    : 'border border-outline-variant';

  return (
    <article
      ref={cardRef}
      className={`pointer-events-auto group absolute ${bgClass} ${borderClass} rounded-lg p-gutter-md shadow-[0_4px_16px_rgba(0,32,70,0.08)] flex flex-col gap-gutter-sm transition-shadow ${className}`}
      {...rest}
    >
      {children}
    </article>
  );
};

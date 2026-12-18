// The one button style: >= 48px tall (52px for the main action), visible pressed + focus states.
// variant: primary (navy fill) | secondary (navy outline) | quiet (underlined text link) | danger (crimson fill)

import type { ComponentProps, ReactNode } from 'react';

export type ButtonVariant = 'primary' | 'secondary' | 'quiet' | 'danger';

export interface ButtonProps extends Omit<ComponentProps<'button'>, 'children'> {
  variant?: ButtonVariant;
  /** md = 48px, lg = 52px (the main action of a card or sheet) */
  size?: 'md' | 'lg';
  /** full width (default true for primary/secondary/danger) */
  block?: boolean;
  /** decorative icon shown before the label */
  icon?: ReactNode;
  children: ReactNode;
}

const VARIANT: Record<ButtonVariant, string> = {
  primary: 'bg-navy text-white active:bg-navy-deep hover:bg-navy-deep',
  secondary: 'border-2 border-navy bg-paper text-navy active:bg-navy-tint hover:bg-navy-tint',
  quiet: 'text-navy underline underline-offset-4 decoration-1 active:bg-navy-tint px-2',
  danger: 'bg-crimson text-white active:brightness-90',
};

export function Button({ variant = 'primary', size = 'md', block, icon, className = '', type = 'button', children, ...rest }: ButtonProps) {
  const full = block ?? variant !== 'quiet';
  const height = size === 'lg' ? 'min-h-[3.25rem]' : 'min-h-12';
  return (
    <button
      type={type}
      className={`press inline-flex items-center justify-center gap-2 rounded-lg px-4 text-base font-bold leading-tight disabled:opacity-50 ${height} ${full ? 'w-full' : ''} ${VARIANT[variant]} ${className}`}
      {...rest}
    >
      {icon ? <span aria-hidden="true" className="shrink-0">{icon}</span> : null}
      <span>{children}</span>
    </button>
  );
}

// Filters as plain text buttons (underline or fill marks the selection), >= 44px tall,
// aria-pressed on every button. Not a wall of pills.
//   <SegmentedFilter label="Status" options={[{value:'all',label:'All'},{value:'todo',label:'To buy',count:12}]} value={v} onChange={setV} />
//   <FilterChips label="Format" options={formats} value={selected} onChange={setSelected} />   (multi-select)
// By default options wrap onto several lines (no sideways scrolling); pass `scroll` for one
// swipeable line inside a sticky bar.

import { Check } from 'lucide-react';

export interface FilterOption<T extends string> {
  value: T;
  label: string;
  /** shown in mono after the label */
  count?: number;
}

interface CommonProps<T extends string> {
  /** accessible name of the whole group */
  label: string;
  options: ReadonlyArray<FilterOption<T>>;
  /** 'underline' (tabs-like, default) or 'fill' (a linen track with a navy selected segment) */
  variant?: 'underline' | 'fill';
  /** one swipeable line instead of wrapping */
  scroll?: boolean;
  className?: string;
}

export interface SegmentedFilterProps<T extends string> extends CommonProps<T> {
  value: T;
  onChange: (value: T) => void;
}

export interface FilterChipsProps<T extends string> extends CommonProps<T> {
  value: ReadonlyArray<T>;
  onChange: (value: T[]) => void;
}

function OptionButton<T extends string>({
  option,
  pressed,
  variant,
  showCheck,
  onClick,
}: {
  option: FilterOption<T>;
  pressed: boolean;
  variant: 'underline' | 'fill';
  showCheck: boolean;
  onClick: () => void;
}) {
  const look =
    variant === 'fill'
      ? pressed
        ? 'bg-navy text-white font-bold'
        : 'text-ink font-semibold active:bg-paper-deep'
      : pressed
        ? 'border-navy text-navy font-bold'
        : 'border-transparent text-sepia font-semibold active:bg-linen';
  const shape = variant === 'fill' ? 'flex-1 rounded-md px-3' : 'border-b-[3px] px-3';
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      className={`press inline-flex min-h-11 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap text-[0.9375rem] leading-none ${shape} ${look}`}
    >
      {showCheck && pressed ? <Check aria-hidden="true" size={16} strokeWidth={3} /> : null}
      <span>{option.label}</span>
      {option.count !== undefined ? <span className="font-mono tabular text-[0.875rem] opacity-80">{option.count.toLocaleString('en-US')}</span> : null}
    </button>
  );
}

function layout(variant: 'underline' | 'fill', scroll?: boolean): string {
  const track = variant === 'fill' ? 'rounded-lg bg-linen p-1' : '';
  const flow = scroll ? 'overflow-x-auto scrollbar-none' : 'flex-wrap';
  return `flex ${variant === 'fill' ? 'gap-1' : 'gap-x-1'} ${flow} ${track}`;
}

export function SegmentedFilter<T extends string>({ label, options, value, onChange, variant = 'underline', scroll, className = '' }: SegmentedFilterProps<T>) {
  return (
    <div role="group" aria-label={label} className={`${layout(variant, scroll)} ${className}`}>
      {options.map((o) => (
        <OptionButton key={o.value} option={o} pressed={o.value === value} variant={variant} showCheck={false} onClick={() => onChange(o.value)} />
      ))}
    </div>
  );
}

export function FilterChips<T extends string>({ label, options, value, onChange, variant = 'underline', scroll, className = '' }: FilterChipsProps<T>) {
  const toggle = (v: T) => onChange(value.includes(v) ? value.filter((x) => x !== v) : [...value, v]);
  return (
    <div role="group" aria-label={label} className={`${layout(variant, scroll)} ${className}`}>
      {options.map((o) => (
        <OptionButton key={o.value} option={o} pressed={value.includes(o.value)} variant={variant} showCheck onClick={() => toggle(o.value)} />
      ))}
    </div>
  );
}

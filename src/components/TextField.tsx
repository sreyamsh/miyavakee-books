// A labelled text input for sheets and forms: visible label above the field, 48px tall,
// 16px text (no iOS zoom-on-focus), optional hint and error.

import { useId, type ComponentProps, type Ref } from 'react';

export interface TextFieldProps extends Omit<ComponentProps<'input'>, 'value' | 'onChange' | 'ref'> {
  label: string;
  value: string;
  onChange: (value: string) => void;
  /** shown under the field in sepia */
  hint?: string;
  /** shown under the field in crimson with an icon-free 'Fix this:' prefix for screen readers */
  error?: string;
  /** adds '(required)' to the label */
  requiredMark?: boolean;
  inputRef?: Ref<HTMLInputElement>;
}

export function TextField({ label, value, onChange, hint, error, requiredMark, inputRef, className = '', id, ...rest }: TextFieldProps) {
  const auto = useId();
  const fieldId = id ?? auto;
  const noteId = `${fieldId}-note`;
  return (
    <div className={className}>
      <label htmlFor={fieldId} className="mb-1 block text-sm font-semibold text-ink">
        {label}
        {requiredMark ? <span className="font-medium text-sepia"> (required)</span> : null}
      </label>
      <input
        ref={inputRef}
        id={fieldId}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={error ? true : undefined}
        aria-describedby={error || hint ? noteId : undefined}
        autoComplete="off"
        spellCheck={false}
        enterKeyHint="next"
        className="block min-h-12 w-full rounded-lg border border-hairline-strong bg-white px-3 text-base text-ink placeholder:text-sepia/70 focus-visible:border-navy"
        {...rest}
      />
      {error || hint ? (
        <p id={noteId} className={`mt-1 text-sm ${error ? 'font-semibold text-crimson' : 'text-sepia'}`}>
          {error ? <span className="sr-only">Fix this: </span> : null}
          {error ?? hint}
        </p>
      ) : null}
    </div>
  );
}

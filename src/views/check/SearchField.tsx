// The big search field: 48px tall, 16px text, no autocorrect/capitalize, one-tap clear.
// Return/Search dismisses the keyboard so the whole verdict is on screen.

import { Search, X } from 'lucide-react';
import type { RefObject } from 'react';

export interface SearchFieldProps {
  value: string;
  onChange: (value: string) => void;
  inputRef?: RefObject<HTMLInputElement | null>;
  placeholder?: string;
  label?: string;
}

export function SearchField({ value, onChange, inputRef, placeholder = 'Check a book (try "cricus")', label = 'Check a book' }: SearchFieldProps) {
  return (
    <div role="search" className="relative">
      <Search aria-hidden="true" size={22} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-sepia" />
      <input
        ref={inputRef}
        type="text"
        role="searchbox"
        inputMode="search"
        enterKeyHint="search"
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="off"
        spellCheck={false}
        aria-label={label}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        }}
        className="block h-12 w-full rounded-xl border-2 border-hairline-strong bg-white pl-11 pr-12 text-base font-medium text-ink focus-visible:border-navy focus-visible:outline-offset-0"
      />
      {value ? (
        <button
          type="button"
          aria-label="Clear search"
          onClick={() => {
            onChange('');
            inputRef?.current?.focus();
          }}
          className="press absolute right-0.5 top-1/2 flex size-11 -translate-y-1/2 items-center justify-center rounded-lg text-ink active:bg-linen"
        >
          <X aria-hidden="true" size={22} />
        </button>
      ) : null}
    </div>
  );
}

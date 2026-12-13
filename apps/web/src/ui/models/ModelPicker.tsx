import { ModelIdSchema, type ModelInfo } from '@aether/shared';
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { MAX_SHOWN, describeModel, filterModels } from './format';
import { useModelCatalog } from './model-catalog';

type Option =
  { kind: 'inherit' } | { kind: 'model'; model: ModelInfo } | { kind: 'custom'; id: string };

export interface ModelPickerProps {
  /** Id of the text input (labels and "jump to field" target it). */
  id: string;
  label: string;
  /** The chosen model id; null inherits. */
  value: string | null;
  onChange: (value: string | null) => void;
  /** What "inherit" means here, e.g. "Council default". */
  inheritLabel: string;
  hint?: string;
  errors?: readonly string[];
  className?: string;
}

const INPUT =
  'w-full rounded-md border bg-panel-solid py-1.5 pr-8 pl-2.5 text-sm text-ink placeholder:text-faint focus:border-accent-strong focus:outline-none';

/**
 * Searchable model dropdown (the ARIA combobox pattern): type to filter OpenRouter's models
 * by name or id, see each one's price and context size, or choose "inherit". When the
 * catalogue cannot be loaded, any well-formed model id can still be typed in.
 */
export function ModelPicker({
  id,
  label,
  value,
  onChange,
  inheritLabel,
  hint,
  errors = [],
  className = '',
}: ModelPickerProps) {
  const catalog = useModelCatalog();
  const models = useMemo(() => (catalog.status === 'ready' ? catalog.models : []), [catalog]);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const anchorRef = useRef<HTMLDivElement>(null);
  const place = useDropdownPlacement(anchorRef, open);

  const selected = value === null ? null : (models.find((m) => m.id === value) ?? null);
  const display = value === null ? inheritLabel : (selected?.name ?? value);

  const { options, total } = useMemo(() => {
    const matches = filterModels(models, query);
    const typed = query.trim();
    const custom =
      typed.includes('/') &&
      ModelIdSchema.safeParse(typed).success &&
      !models.some((m) => m.id === typed);
    const list: Option[] = [
      ...(typed ? [] : [{ kind: 'inherit' } as const]),
      ...(custom ? [{ kind: 'custom', id: typed } as const] : []),
      ...matches.slice(0, MAX_SHOWN).map((model) => ({ kind: 'model', model }) as const),
    ];
    return { options: list, total: matches.length };
  }, [models, query]);

  const listboxId = `${id}-listbox`;
  const optionId = (i: number) => `${id}-option-${i}`;
  const hintId = `${id}-hint`;
  const errorId = `${id}-err`;

  useEffect(() => {
    if (!open) return;
    document.getElementById(`${id}-option-${active}`)?.scrollIntoView?.({ block: 'nearest' });
  }, [open, active, id]);

  const show = () => {
    setQuery('');
    setActive(0);
    setOpen(true);
  };

  const close = () => {
    setOpen(false);
    setQuery('');
  };

  const choose = (option: Option) => {
    onChange(
      option.kind === 'inherit' ? null : option.kind === 'model' ? option.model.id : option.id,
    );
    close();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        if (!open) show();
        else setActive((a) => Math.min(a + 1, options.length - 1));
        break;
      case 'ArrowUp':
        event.preventDefault();
        if (open) setActive((a) => Math.max(a - 1, 0));
        break;
      case 'Enter': {
        if (!open) return;
        event.preventDefault();
        const option = options[active];
        if (option) choose(option);
        break;
      }
      case 'Escape':
        if (!open) return;
        // Close the list, not the panel or dialog around it.
        event.preventDefault();
        event.stopPropagation();
        close();
        break;
      case 'Tab':
        close();
        break;
    }
  };

  const note =
    catalog.status === 'loading'
      ? 'Loading models…'
      : catalog.status === 'error'
        ? `${catalog.message} You can still type a model id, e.g. "anthropic/claude-haiku-5.5".`
        : value !== null && !selected
          ? 'Not in the current OpenRouter list of models that can run a council.'
          : selected
            ? describeModel(selected)
            : hint;
  const describedBy = [note ? hintId : '', errors.length ? errorId : ''].filter(Boolean).join(' ');

  return (
    <div className={`relative flex min-w-0 flex-col gap-1 ${className}`} data-testid="model-picker">
      <label htmlFor={id} className="text-xs text-muted">
        {label}
      </label>
      <div className="relative" ref={anchorRef}>
        <input
          id={id}
          type="text"
          role="combobox"
          autoComplete="off"
          spellCheck={false}
          aria-expanded={open}
          aria-controls={listboxId}
          aria-autocomplete="list"
          aria-activedescendant={open && options[active] ? optionId(active) : undefined}
          aria-invalid={errors.length > 0 || undefined}
          aria-describedby={describedBy || undefined}
          value={open ? query : display}
          placeholder={open ? 'Search models by name or id…' : undefined}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
            setOpen(true);
          }}
          onClick={() => !open && show()}
          onKeyDown={onKeyDown}
          onBlur={close}
          className={`${INPUT} ${value === null && !open ? 'text-muted' : ''} ${
            errors.length ? 'border-danger/70' : 'border-line'
          }`}
        />
        <button
          type="button"
          tabIndex={-1}
          aria-label={open ? `Close ${label} list` : `Show ${label} list`}
          // Keep focus in the input, so its blur does not close the list first.
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            document.getElementById(id)?.focus();
            if (open) close();
            else show();
          }}
          className="absolute inset-y-0 right-0 flex w-8 items-center justify-center text-faint hover:text-ink"
        >
          <svg
            aria-hidden
            viewBox="0 0 16 16"
            className="size-3.5"
            fill="none"
            stroke="currentColor"
          >
            <path d="m4 6 4 4 4-4" strokeWidth="1.6" strokeLinecap="round" />
          </svg>
        </button>
        {open &&
          place &&
          // A portal: panels around the picker clip overflow and stack above it otherwise.
          createPortal(
            <div
              style={place}
              className="fixed z-50 flex flex-col overflow-hidden rounded-lg border border-line-strong bg-panel-solid shadow-lg"
            >
              <ul
                id={listboxId}
                role="listbox"
                aria-label={label}
                className="min-h-0 flex-1 overflow-y-auto py-1"
              >
                {options.map((option, i) => (
                  <li
                    key={
                      option.kind === 'model'
                        ? option.model.id
                        : option.kind === 'custom'
                          ? `custom:${option.id}`
                          : 'inherit'
                    }
                    id={optionId(i)}
                    role="option"
                    aria-selected={
                      option.kind === 'inherit'
                        ? value === null
                        : option.kind === 'model'
                          ? option.model.id === value
                          : option.id === value
                    }
                    onMouseDown={(e) => e.preventDefault()}
                    onMouseMove={() => setActive(i)}
                    onClick={() => choose(option)}
                    className={`cursor-pointer px-3 py-1.5 aria-selected:text-accent ${
                      i === active
                        ? // Faint text is too low-contrast on the highlight: lift it to muted.
                          'bg-accent-soft [&_.text-faint]:text-muted'
                        : ''
                    }`}
                  >
                    <OptionText option={option} inheritLabel={inheritLabel} />
                  </li>
                ))}
              </ul>
              {options.length === 0 && (
                <p className="px-3 py-2 text-xs text-faint">
                  {catalog.status === 'loading'
                    ? 'Loading models…'
                    : 'No model matches. A full id like "vendor/model" can be used as is.'}
                </p>
              )}
              {total > MAX_SHOWN && (
                <p className="border-t border-line px-3 py-1.5 text-[11px] text-faint">
                  Showing {MAX_SHOWN} of {total}. Type to narrow the list.
                </p>
              )}
            </div>,
            document.body,
          )}
      </div>
      {note && (
        <p id={hintId} className="text-[11px] text-faint">
          {note}
        </p>
      )}
      {errors.length > 0 && (
        <ul id={errorId} className="text-[11px] text-danger">
          {errors.map((m) => (
            <li key={m}>{m}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

function OptionText({ option, inheritLabel }: { option: Option; inheritLabel: string }) {
  if (option.kind === 'inherit')
    return (
      <span className="block text-sm">
        {inheritLabel}
        <span className="block text-[11px] text-faint">No model of its own</span>
      </span>
    );
  if (option.kind === 'custom')
    return (
      <span className="block text-sm">
        Use <span className="font-mono">{option.id}</span>
        <span className="block text-[11px] text-faint">A model id not in the list</span>
      </span>
    );
  const { model } = option;
  return (
    <span className="block min-w-0">
      <span className="flex items-baseline gap-2">
        <span className="truncate text-sm">{model.name}</span>
        <span className="ml-auto shrink-0 font-mono text-[10px] text-faint">{model.vendor}</span>
      </span>
      <span className="block truncate text-[11px] text-faint">{describeModel(model)}</span>
    </span>
  );
}

const GAP = 4;
const MAX_HEIGHT = 288;

/**
 * Where the open list goes, in viewport coordinates: under the input, or above it when
 * there is more room there. Follows scrolling (of any ancestor) and resizing.
 */
function useDropdownPlacement(
  anchorRef: React.RefObject<HTMLElement | null>,
  open: boolean,
): CSSProperties | null {
  const [place, setPlace] = useState<CSSProperties | null>(null);
  useLayoutEffect(() => {
    if (!open) return;
    const update = () => {
      const rect = anchorRef.current?.getBoundingClientRect();
      if (!rect) return;
      const below = window.innerHeight - rect.bottom - GAP * 2;
      const above = rect.top - GAP * 2;
      const up = below < Math.min(MAX_HEIGHT, 160) && above > below;
      const maxHeight = Math.max(120, Math.min(MAX_HEIGHT, up ? above : below));
      setPlace({
        left: rect.left,
        width: rect.width,
        maxHeight,
        ...(up ? { bottom: window.innerHeight - rect.top + GAP } : { top: rect.bottom + GAP }),
      });
    };
    update();
    window.addEventListener('scroll', update, true);
    window.addEventListener('resize', update);
    return () => {
      window.removeEventListener('scroll', update, true);
      window.removeEventListener('resize', update);
    };
  }, [anchorRef, open]);
  return open ? place : null;
}

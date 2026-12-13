import { useEffect, useRef, useState } from 'react';
import { formatCleanNumber, parseStrictNumber } from '../utils/format';

interface NumericDraftInputProps {
  id?: string;
  ariaLabel?: string;
  fieldKey: string;
  value: number;
  unit?: string;
  maxDecimals?: number;
  placeholder?: string;
  validate: (n: number) => string | null;
  onCommit: (validValue: number) => void;
  onValidityChange?: (fieldKey: string, error: string | null) => void;
  containerClassName?: string;
  inputClassName?: string;
  unitClassName?: string;
}

export function NumericDraftInput({
  id,
  ariaLabel,
  fieldKey,
  value,
  unit,
  maxDecimals = 3,
  placeholder,
  validate,
  onCommit,
  onValidityChange,
  containerClassName = 'flex items-center rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] px-2 py-1',
  inputClassName = 'w-16 bg-transparent text-right font-mono text-xs text-slate-900 dark:text-slate-100 focus:outline-none',
  unitClassName = 'ml-1 text-[11px] font-mono text-slate-500',
}: NumericDraftInputProps) {
  const [isFocused, setIsFocused] = useState(false);
  const [draft, setDraft] = useState<string>(() => formatCleanNumber(value, maxDecimals));
  const [error, setError] = useState<string | null>(null);
  const validityCbRef = useRef(onValidityChange);
  validityCbRef.current = onValidityChange;

  // Sync external committed value changes (e.g. slider drag, presets, JSON import)
  useEffect(() => {
    if (!isFocused) {
      setDraft(formatCleanNumber(value, maxDecimals));
      setError(null);
      validityCbRef.current?.(fieldKey, null);
    }
  }, [value, maxDecimals, isFocused, fieldKey]);

  // Clear validity registration on unmount or fieldKey change
  useEffect(() => {
    return () => {
      validityCbRef.current?.(fieldKey, null);
    };
  }, [fieldKey]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value;
    setDraft(raw);

    const parsed = parseStrictNumber(raw);
    if (parsed === null) {
      const msg = raw.trim() === '' ? '不能为空' : '请输入有效数字';
      setError(msg);
      validityCbRef.current?.(fieldKey, msg);
      return;
    }

    const domainErr = validate(parsed);
    if (domainErr) {
      setError(domainErr);
      validityCbRef.current?.(fieldKey, domainErr);
      return;
    }

    setError(null);
    validityCbRef.current?.(fieldKey, null);
    onCommit(parsed);
  };

  const handleBlur = () => {
    setIsFocused(false);
    const parsed = parseStrictNumber(draft);
    const domainErr = parsed === null ? '无效数值' : validate(parsed);
    if (parsed === null || domainErr !== null) {
      // Recover cleanly to last valid value on blur
      setDraft(formatCleanNumber(value, maxDecimals));
      setError(null);
      validityCbRef.current?.(fieldKey, null);
    } else {
      setDraft(formatCleanNumber(parsed, maxDecimals));
      setError(null);
      validityCbRef.current?.(fieldKey, null);
    }
  };

  const borderOverride = error
    ? '!border-rose-500 ring-1 ring-rose-500/40'
    : '';

  return (
    <div className="space-y-0.5">
      <div className={`${containerClassName} ${borderOverride}`}>
        <input
          id={id}
          type="text"
          inputMode="decimal"
          aria-label={ariaLabel}
          aria-invalid={Boolean(error)}
          value={draft}
          placeholder={placeholder}
          onFocus={() => setIsFocused(true)}
          onChange={handleChange}
          onBlur={handleBlur}
          className={inputClassName}
        />
        {unit && <span className={unitClassName}>{unit}</span>}
      </div>
      {error && (
        <p className="text-[10px] font-medium text-rose-600 dark:text-rose-400 leading-tight">
          {error}
        </p>
      )}
    </div>
  );
}

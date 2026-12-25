import React from 'react';

const CONTROL_BASE =
  'w-full rounded-[8px] border bg-white text-xs text-[#111827] placeholder:text-[#94A3B8] transition-colors duration-150 focus:outline-none focus:border-[#1577AA] focus:ring-2 focus:ring-[#1577AA]/15 disabled:bg-[#F8FAFC] disabled:text-[#94A3B8] disabled:cursor-not-allowed';

export interface FormFieldProps {
  label: string;
  htmlFor?: string;
  required?: boolean;
  hint?: string;
  error?: string;
  className?: string;
  children: React.ReactNode;
}

export function FormField({
  label,
  htmlFor,
  required = false,
  hint,
  error,
  className = '',
  children,
}: FormFieldProps) {
  return (
    <div className={`space-y-1 ${className}`}>
      <label
        htmlFor={htmlFor}
        className="block text-xs font-medium text-[#334155]"
      >
        {label}
        {required && (
          <span className="text-[#DC2626] ml-0.5" aria-hidden="true">
            *
          </span>
        )}
      </label>
      {children}
      {error ? (
        <p className="text-[11px] text-[#DC2626]" role="alert">
          {error}
        </p>
      ) : hint ? (
        <p className="text-[11px] text-[#64748B]">{hint}</p>
      ) : null}
    </div>
  );
}

export interface TextInputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  hasError?: boolean;
  numeric?: boolean;
}

export const TextInput = React.forwardRef<HTMLInputElement, TextInputProps>(function TextInput(
  { hasError = false, numeric = false, className = '', ...rest },
  ref,
) {
  return (
    <input
      ref={ref}
      className={`${CONTROL_BASE} h-9 px-3 ${
        hasError ? 'border-[#DC2626]' : 'border-[#DCE2F2] hover:border-[#C5CFE8]'
      } ${numeric ? 'font-mono tabular-nums text-right' : ''} ${className}`}
      {...rest}
    />
  );
});

export interface SelectInputProps extends React.SelectHTMLAttributes<HTMLSelectElement> {
  hasError?: boolean;
}

export const SelectInput = React.forwardRef<HTMLSelectElement, SelectInputProps>(
  function SelectInput({ hasError = false, className = '', children, ...rest }, ref) {
    return (
      <select
        ref={ref}
        className={`${CONTROL_BASE} h-9 px-2.5 font-medium text-[#232B78] cursor-pointer ${
          hasError ? 'border-[#DC2626]' : 'border-[#DCE2F2] hover:border-[#C5CFE8]'
        } ${className}`}
        {...rest}
      >
        {children}
      </select>
    );
  },
);

export interface TextareaInputProps extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  hasError?: boolean;
}

export const TextareaInput = React.forwardRef<HTMLTextAreaElement, TextareaInputProps>(
  function TextareaInput({ hasError = false, className = '', ...rest }, ref) {
    return (
      <textarea
        ref={ref}
        className={`${CONTROL_BASE} px-3 py-2 leading-relaxed ${
          hasError ? 'border-[#DC2626]' : 'border-[#DCE2F2] hover:border-[#C5CFE8]'
        } ${className}`}
        {...rest}
      />
    );
  },
);

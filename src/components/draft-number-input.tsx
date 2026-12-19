"use client";

import type { InputHTMLAttributes } from "react";
import { Input } from "@/components/ui/input";
import { commitDraftNumber, isZeroDraft, selectZeroDraft } from "@/lib/form-ux";

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange" | "type"> & {
  value: string;
  onValueChange: (next: string) => void;
};

/** Numeric field that shows a 0 placeholder until the user commits a value. */
export function DraftNumberInput({ value, onValueChange, placeholder = "0", onFocus, onBlur, onMouseUp, ...props }: Props) {
  return (
    <Input
      {...props}
      type="number"
      inputMode="decimal"
      placeholder={placeholder}
      value={value}
      onFocus={(event) => {
        if (isZeroDraft(event.currentTarget.value)) selectZeroDraft(event.currentTarget);
        onFocus?.(event);
      }}
      onMouseUp={(event) => {
        if (isZeroDraft(event.currentTarget.value)) {
          event.preventDefault();
          selectZeroDraft(event.currentTarget);
        }
        onMouseUp?.(event);
      }}
      onChange={(event) => onValueChange(event.target.value)}
      onBlur={(event) => {
        if (event.currentTarget.value.trim() === "") onValueChange(commitDraftNumber(event.currentTarget.value));
        onBlur?.(event);
      }}
    />
  );
}

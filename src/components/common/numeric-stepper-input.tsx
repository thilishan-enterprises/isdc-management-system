"use client";

import { Minus, Plus } from "lucide-react";
import { AppInput } from "@/components/common/app-input";
import { Button } from "@/components/ui/button";

type NumericStepperInputProps = Omit<
  React.ComponentProps<typeof AppInput>,
  "value" | "onChange" | "type" | "min" | "max" | "step"
> & {
  value: string;
  onValueChange: (value: string) => void;
  stepAmount: number;
  precision?: 0 | 2;
  minValue: string;
  maxValue?: string;
  clampDecreaseAtMinimum?: boolean;
  compact?: boolean;
  decreaseLabel: string;
  increaseLabel: string;
};

function toMinorUnits(value: string, precision: 0 | 2): bigint | null {
  if (precision === 0) return /^\d+$/.test(value) ? BigInt(value) : null;
  if (!/^\d+(?:\.\d{0,2})?$/.test(value)) return null;
  const [whole, fraction = ""] = value.split(".");
  return BigInt(whole) * BigInt(100) + BigInt(fraction.padEnd(2, "0"));
}

function fromMinorUnits(value: bigint, precision: 0 | 2) {
  if (precision === 0) return value.toString();
  const whole = value / BigInt(100);
  const cents = (value % BigInt(100)).toString().padStart(2, "0");
  return cents === "00" ? whole.toString() : `${whole}.${cents}`;
}

export function NumericStepperInput({
  value,
  onValueChange,
  stepAmount,
  precision = 2,
  minValue,
  maxValue,
  clampDecreaseAtMinimum = false,
  compact = false,
  decreaseLabel,
  increaseLabel,
  disabled,
  className,
  ...inputProps
}: NumericStepperInputProps) {
  const scale = BigInt(precision === 0 ? 1 : 100);
  const minimum = toMinorUnits(minValue, precision) ?? BigInt(0);
  const maximum = maxValue === undefined ? null : toMinorUnits(maxValue, precision);
  const step = BigInt(stepAmount) * scale;
  const parsed = toMinorUnits(value, precision);
  const current = parsed ?? minimum;
  const decreaseDisabled =
    disabled ||
    parsed === null ||
    current <= minimum ||
    (!clampDecreaseAtMinimum && current - step < minimum);
  const increaseDisabled =
    disabled || (maximum !== null && current + step > maximum);

  function adjust(direction: -1 | 1) {
    const base = toMinorUnits(value, precision) ?? minimum;
    let next = base + BigInt(direction) * step;
    if (direction < 0 && next < minimum && clampDecreaseAtMinimum) {
      next = minimum;
    }
    if (next < minimum || (maximum !== null && next > maximum)) return;
    onValueChange(fromMinorUnits(next, precision));
  }

  return (
    <div className={`flex min-w-0 items-stretch overflow-hidden rounded-lg border border-border/80 bg-background transition focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/20 has-[:disabled]:bg-input/40 ${compact ? "h-8" : "h-9"}`}>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        className={`h-full shrink-0 rounded-none border-0 border-r border-border/70 p-0 text-muted-foreground hover:bg-muted/60 hover:text-foreground ${compact ? "w-7" : "w-9"}`}
        aria-label={decreaseLabel}
        disabled={decreaseDisabled}
        onClick={() => adjust(-1)}
      >
        <Minus className={compact ? "size-3.5" : "size-4"} aria-hidden="true" />
      </Button>
      <AppInput
        {...inputProps}
        type="number"
        min={minValue}
        max={maxValue}
        step="any"
        value={value}
        disabled={disabled}
        className={`h-full w-0 min-w-0 flex-1 rounded-none border-0 bg-transparent px-2 text-center shadow-none focus-visible:ring-0 disabled:bg-transparent [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none ${className ?? ""}`}
        onChange={(event) => onValueChange(event.target.value)}
      />
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        className={`h-full shrink-0 rounded-none border-0 border-l border-border/70 p-0 text-muted-foreground hover:bg-muted/60 hover:text-foreground ${compact ? "w-7" : "w-9"}`}
        aria-label={increaseLabel}
        disabled={increaseDisabled}
        onClick={() => adjust(1)}
      >
        <Plus className={compact ? "size-3.5" : "size-4"} aria-hidden="true" />
      </Button>
    </div>
  );
}


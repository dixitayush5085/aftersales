/** Native selects need right padding so the chevron never sits on the option text. */
export const nativeSelectClass =
  "flex h-10 w-full min-w-[7.5rem] appearance-none rounded-lg border border-input bg-card bg-[length:16px_16px] bg-[position:right_0.65rem_center] bg-no-repeat px-3 pr-10 text-sm";

const CHEVRON =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='16' height='16' viewBox='0 0 24 24' fill='none' stroke='%236b7280' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E";

export const nativeSelectStyle = {
  backgroundImage: `url("${CHEVRON}")`,
} as const;

/** Empty numeric drafts mean zero until the user types a value. */
export function draftNumber(value: string | number | null | undefined): number {
  if (value == null) return 0;
  const text = String(value).trim();
  if (!text) return 0;
  const parsed = Number(text);
  return Number.isFinite(parsed) ? parsed : 0;
}

/** Commit a blank numeric draft to the visible zero baseline. */
export function commitDraftNumber(value: string): string {
  return value.trim() === "" ? "0" : value;
}

export function isZeroDraft(value: string): boolean {
  const text = value.trim();
  return text === "0" || text === "0.0" || text === "0.00";
}

/** Select a committed zero after mouseup so the next keystroke replaces it. */
export function selectZeroDraft(el: HTMLInputElement) {
  const run = () => {
    if (isZeroDraft(el.value)) el.select();
  };
  run();
  requestAnimationFrame(run);
}

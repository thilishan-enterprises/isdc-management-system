export function initialCalendarMonth(displayMonth: Date | undefined, selectedDate: Date | undefined, allowTyping: boolean) {
  return displayMonth ?? (allowTyping ? selectedDate : undefined);
}

export const MAX_SELECTED_SALES = 5000;

export function addSalesSelection(current: string[], ids: string[]) {
  return [...new Set([...current, ...ids])].slice(0, MAX_SELECTED_SALES);
}

export function removeSalesSelection(current: string[], ids: string[]) {
  const removed = new Set(ids);
  return current.filter((id) => !removed.has(id));
}


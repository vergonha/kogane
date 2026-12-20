// thin wrappers over the EXISTING progress endpoints (same paths, same CSRF header as before)
export interface Progress { id: string; volume: string; page: number; completed: boolean; updatedAt: number }

export async function fetchAllProgress(): Promise<Progress[]> {
  try {
    const res = await fetch('/api/progress');
    if (!res.ok) return [];
    const rows = await res.json();
    if (!Array.isArray(rows)) return [];
    return rows.map((r: Record<string, unknown>) => ({
      id: String(r.title ?? r.Title ?? ''), // progress is keyed on the title
      volume: String(r.volume ?? r.Volume ?? ''),
      page: Number(r.page ?? r.Page ?? 1),
      completed: Boolean(r.completed ?? r.Completed),
      updatedAt: Number(r.UpdatedAt ?? r.updated_at ?? 0),
    }));
  } catch { return []; }
}

const csrf = () => (window as unknown as { CSRF_TOKEN?: string }).CSRF_TOKEN ?? '';

export const deleteProgress = (id: string) =>
  fetch(`/api/progress/${encodeURIComponent(id)}`, { method: 'DELETE', headers: { 'X-CSRF-Token': csrf() } });
export const completeProgress = (id: string) =>
  fetch(`/api/progress/${encodeURIComponent(id)}/complete`, { method: 'POST', headers: { 'X-CSRF-Token': csrf() } });

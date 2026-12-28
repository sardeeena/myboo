import {
  BOOK_CATEGORIES,
  KDP_TRIM_SIZES,
  PROJECT_STATUSES,
  type BookCategory,
  type InteriorType,
  type ProjectStatus,
} from '../types/studio.ts';

export function getStatusLabel(status: ProjectStatus): string {
  return PROJECT_STATUSES.find((s) => s.value === status)?.label ?? status;
}

export function getCategoryLabel(category: BookCategory): string {
  return BOOK_CATEGORIES.find((c) => c.value === category)?.label ?? category;
}

export function getInteriorLabel(interior: InteriorType): string {
  switch (interior) {
    case 'black_and_white':
      return 'Black & White';
    case 'standard_color':
      return 'Standard Color';
    case 'premium_color':
      return 'Premium Color';
    default:
      return interior;
  }
}

export function getTrimLabel(trim: string): string {
  const found = KDP_TRIM_SIZES.find((t) => t.value === trim);
  return found ? `${found.widthIn}" × ${found.heightIn}"` : trim;
}

export function formatRelativeDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';

  const diffMs = Date.now() - date.getTime();
  const diffMin = Math.floor(diffMs / 60000);
  if (diffMin < 1) return 'Just now';
  if (diffMin < 60) return `${diffMin}m ago`;

  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;

  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 7) return `${diffDay}d ago`;

  return date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: date.getFullYear() !== new Date().getFullYear() ? 'numeric' : undefined,
  });
}

export function getStatusTextClass(status: ProjectStatus): string {
  if (status === 'completed' || status === 'ready_to_export') return 'text-status-ok';
  if (status === 'validating') return 'text-status-warn';
  if (status === 'archived') return 'text-ink-muted';
  return 'text-amber-accent';
}

export function suggestProgressForStatus(status: ProjectStatus): number {
  const map: Record<ProjectStatus, number> = {
    idea: 5,
    research: 10,
    planning: 15,
    drafting: 35,
    illustrating: 50,
    designing: 70,
    validating: 85,
    ready_to_export: 95,
    completed: 100,
    archived: 0,
  };
  return map[status];
}

import { isMedium, type MediumId } from './paint/medium';
import { SPACINGS, type Spacing } from './scene/layout';

export interface Settings { medium: MediumId; spacing: Spacing }
const KEY = 'paint-quest-settings';

export function loadSettings(): Settings {
  let saved: Partial<Record<keyof Settings, unknown>> = {};
  try { saved = (JSON.parse(localStorage.getItem(KEY) ?? '{}') as typeof saved | null) ?? {}; } catch { /* trasigt eller avstängt: börja om */ }
  return {
    medium: isMedium(saved.medium) ? saved.medium : 'acrylic',
    spacing: typeof saved.spacing === 'string' && Object.hasOwn(SPACINGS, saved.spacing) ? (saved.spacing as Spacing) : 'normal',
  };
}
export function storeSettings(settings: Settings): void {
  try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch { /* valen gäller ändå tills sidan stängs */ }
}

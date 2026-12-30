/** Accessible sector filter (a group of toggle buttons, keyboard friendly). */
import type { Sector } from '../api/types';

export function SectorTabs({ sectors, value, onChange }: { sectors: Sector[]; value: string; onChange: (code: string) => void }) {
  const options = [{ code: 'ALL', name: 'All business areas' }, ...sectors];
  return (
    <div className="sector-tabs" role="group" aria-label="Filter by business area">
      {options.map((s) => (
        <button
          key={s.code}
          type="button"
          className={`sector-tab sector-tab--${s.code.toLowerCase()}`}
          aria-pressed={value === s.code}
          onClick={() => onChange(s.code)}
        >
          {s.name}
        </button>
      ))}
    </div>
  );
}

/** Small coloured label naming a product's sector. */
export function SectorBadge({ code, name }: { code: string; name: string }) {
  return <span className={`sector-badge sector-badge--${code.toLowerCase()}`}>{name}</span>;
}

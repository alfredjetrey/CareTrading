/**
 * Table that becomes a list of cards on small screens.
 *
 * On phones a wide table either overflows or needs sideways scrolling. Below
 * 640px the CSS (.table--stack) shows each row as a card, and every cell is
 * prefixed by its column name. The names come from the header row: after each
 * render we copy each <th> text into its cells' data-label attribute, which
 * the CSS reads with attr(). No inline styles, so the strict CSP still holds.
 *
 * CSS display changes remove a table's semantics in some screen readers, so
 * explicit ARIA table roles are added as well.
 */
import { useLayoutEffect, useRef, type ReactNode } from 'react';

export function ResponsiveTable({ children, className = '' }: { children: ReactNode; className?: string }) {
  const ref = useRef<HTMLTableElement>(null);

  // No dependency list on purpose: rows change on every live refresh, and
  // labelling a few dozen cells is cheaper than tracking which ones changed.
  useLayoutEffect(() => {
    const table = ref.current;
    if (!table) return;
    table.setAttribute('role', 'table');
    // Visible header text only: icon or action columns (empty header) get no label.
    const labels = [...table.querySelectorAll('thead th')].map((th) => th.textContent?.trim() ?? '');
    table.querySelectorAll('thead, tbody').forEach((g) => g.setAttribute('role', 'rowgroup'));
    table.querySelectorAll('tr').forEach((tr) => tr.setAttribute('role', 'row'));
    table.querySelectorAll('thead th').forEach((th) => th.setAttribute('role', 'columnheader'));
    table.querySelectorAll('tbody tr').forEach((tr) => {
      [...tr.children].forEach((cell, i) => {
        cell.setAttribute('role', 'cell');
        if (!cell.hasAttribute('colspan')) cell.setAttribute('data-label', labels[i] ?? '');
      });
    });
  });

  return (
    <div className={`card table-wrap ${className}`}>
      <table ref={ref} className="table--stack">
        {children}
      </table>
    </div>
  );
}

import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ResponsiveTable } from './ResponsiveTable';

describe('ResponsiveTable', () => {
  it('labels every cell with its column name for the mobile card layout', () => {
    render(
      <ResponsiveTable>
        <thead>
          <tr>
            <th>Product</th>
            <th className="num">Price</th>
            <th aria-label="Actions" />
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>WHEAT</td>
            <td>$318.00</td>
            <td>
              <button>Trade</button>
            </td>
          </tr>
          <tr>
            <td colSpan={3}>empty-state row</td>
          </tr>
        </tbody>
      </ResponsiveTable>,
    );
    expect(screen.getByText('WHEAT')).toHaveAttribute('data-label', 'Product');
    expect(screen.getByText('$318.00')).toHaveAttribute('data-label', 'Price');
    // Action column has no visible header, so no label is shown.
    expect(screen.getByRole('button', { name: 'Trade' }).parentElement).toHaveAttribute('data-label', '');
    expect(screen.getByText('empty-state row')).not.toHaveAttribute('data-label');
    // Explicit ARIA roles keep table semantics when CSS turns rows into cards.
    expect(screen.getByRole('table')).toBeInTheDocument();
    expect(screen.getAllByRole('cell')).toHaveLength(4);
  });
});

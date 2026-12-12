import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { ExportLinks, ExportMenu } from './ExportMenu';

const menu = () => screen.getByTestId<HTMLDetailsElement>('export-menu');

describe('ExportMenu', () => {
  it('links each format to the export endpoint as a download', () => {
    render(<ExportMenu sessionId="s 1" />);
    for (const format of ['json', 'md', 'html']) {
      const link = screen.getByTestId<HTMLAnchorElement>(`export-${format}`);
      expect(link.href).toMatch(new RegExp(`/sessions/s%201/export\\?format=${format}$`));
      expect(link.hasAttribute('download')).toBe(true);
    }
  });

  it('closes on Escape, returning focus to the toggle', async () => {
    const user = userEvent.setup();
    render(<ExportMenu sessionId="s1" />);
    await user.click(screen.getByText('Export'));
    expect(menu().open).toBe(true);
    await user.keyboard('{Escape}');
    expect(menu().open).toBe(false);
    expect(document.activeElement).toBe(menu().querySelector('summary'));
  });

  it('closes on a click outside, but not inside', async () => {
    const user = userEvent.setup();
    render(
      <>
        <ExportMenu sessionId="s1" />
        <button type="button">elsewhere</button>
      </>,
    );
    await user.click(screen.getByText('Export'));
    fireEvent.pointerDown(screen.getByText('Markdown'));
    expect(menu().open).toBe(true);
    fireEvent.pointerDown(screen.getByRole('button', { name: 'elsewhere' }));
    expect(menu().open).toBe(false);
  });
});

describe('ExportLinks', () => {
  it('names each link for screen readers', () => {
    render(<ExportLinks sessionId="s1" />);
    expect(screen.getByRole('link', { name: 'Download JSON (JSON archive)' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Download MD (Markdown)' })).toBeTruthy();
  });
});

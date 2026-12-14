import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import SalesPage from '../SalesPage';
import type { SdrUser } from '../../../lib/sdrApi';

const account = { id: 'test', username: 'test', display_name: 'Test User', email: 'test@example.invalid' };
const renderSales = (user: SdrUser | null) =>
  renderToStaticMarkup(createElement(SalesPage, { user, onOpenSdr: () => {} }));

it('keeps company reporting controls out of signed-out and representative Sales views', () => {
  const guest = renderSales(null);
  const rep = renderSales({ ...account, role: 'sdr' });
  expect(guest).toContain('Sign in to view company sales');
  expect(rep).toContain('Company sales require administrator access');
  for (const html of [guest, rep]) {
    expect(html).toContain('Open SDR');
    expect(html).not.toContain('Reporting dates');
    expect(html).not.toContain('sales-refresh');
  }
});

it('keeps date selection and refresh available to administrators', () => {
  const html = renderSales({ ...account, role: 'admin' });
  expect(html).toContain('Reporting dates');
  expect(html).toContain('sales-refresh');
  expect(html).not.toContain('Open SDR');
});

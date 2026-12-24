// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import TravelAttention from './TravelAttention';

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
const container = document.createElement('div');
document.body.append(container);
const root = createRoot(container);

afterEach(async () => {
  await act(async () => root.render(null));
});

it('shows all five terms in both languages with an accessible heading', async () => {
  await act(async () => root.render(<TravelAttention />));
  const section = container.querySelector('section');
  expect(section?.getAttribute('aria-labelledby')).toBe('travel-attention-heading');
  expect(section?.getAttribute('role')).toBeNull();
  expect(section?.querySelector('h2')?.textContent).toBe('Attention');
  const terms = [...section!.querySelectorAll('li')];
  expect(terms).toHaveLength(5);
  for (const term of terms) {
    expect(term.querySelector('[lang="en"]')?.textContent).toBeTruthy();
    expect(term.querySelector('[lang="id"]')?.textContent).toBeTruthy();
  }
  expect(terms[0].textContent).toContain('minimum 2 days');
  expect(terms[4].textContent).toContain('bis/kereta');
});

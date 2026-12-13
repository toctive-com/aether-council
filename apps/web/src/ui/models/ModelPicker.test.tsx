import type { ModelInfo } from '@aether/shared';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as api from '../../net/api';
import { ApiRequestError, fetchModels } from '../../net/api';
import { MAX_SHOWN } from './format';
import { ModelPicker } from './ModelPicker';
import { resetCatalogCache } from './model-catalog';

vi.mock('../../net/api', async (importOriginal) => ({
  ...(await importOriginal<typeof api>()),
  fetchModels: vi.fn(),
}));

const model = (id: string, name: string, price = 0.3): ModelInfo => ({
  id,
  name,
  vendor: id.split('/')[0]!,
  contextLength: 200_000,
  promptPricePerMillion: price,
  completionPricePerMillion: price * 5,
});

const MODELS = [
  model('anthropic/claude-haiku-5.5', 'Anthropic: Claude Haiku 5.5', 1),
  model('google/gemini-3.8-flash', 'Google: Gemini 3.8 Flash', 0.3),
  model('openai/gpt-5.5-mini', 'OpenAI: GPT-5.5 Mini', 0.25),
];

function Harness({ initial = null as string | null, onChange = vi.fn() }) {
  const [value, setValue] = useState(initial);
  return (
    <ModelPicker
      id="pick"
      label="Members' model"
      value={value}
      onChange={(v) => {
        setValue(v);
        onChange(v);
      }}
      inheritLabel="Council default"
    />
  );
}

const combobox = () => screen.getByRole<HTMLInputElement>('combobox', { name: "Members' model" });

beforeEach(() => {
  resetCatalogCache();
  vi.mocked(fetchModels).mockResolvedValue({ models: MODELS, fetchedAt: '2026-12-01T00:00:00Z' });
});

describe('ModelPicker', () => {
  it('shows the inherited choice until a model is picked', async () => {
    render(<Harness />);
    expect(combobox().value).toBe('Council default');
    expect(combobox().getAttribute('aria-expanded')).toBe('false');
    await waitFor(() => expect(fetchModels).toHaveBeenCalledTimes(1));
  });

  it('filters by typing and picks with the keyboard', async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(<Harness onChange={onChange} />);
    await user.click(combobox());
    const list = await screen.findByRole('listbox');
    await waitFor(() => expect(within(list).getAllByRole('option')).toHaveLength(4));

    await user.type(combobox(), 'gemini');
    const options = within(list).getAllByRole('option');
    expect(options).toHaveLength(1);
    expect(options[0]!.textContent).toContain('$0.30 in · $1.50 out per 1M tokens');
    expect(combobox().getAttribute('aria-activedescendant')).toBe(options[0]!.id);

    await user.keyboard('{Enter}');
    expect(onChange).toHaveBeenCalledWith('google/gemini-3.8-flash');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(combobox().value).toBe('Google: Gemini 3.8 Flash');
    expect(screen.getByText(/200K context/)).toBeTruthy();
  });

  it('goes back to inheriting from the first option', async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(<Harness initial="openai/gpt-5.5-mini" onChange={onChange} />);
    await waitFor(() => expect(combobox().value).toBe('OpenAI: GPT-5.5 Mini'));
    await user.click(combobox());
    await user.click(screen.getByRole('option', { name: /Council default/ }));
    expect(onChange).toHaveBeenCalledWith(null);
    expect(combobox().value).toBe('Council default');
  });

  it('closes on Escape without letting the key reach the page', async () => {
    const outer = vi.fn();
    const user = userEvent.setup();
    render(
      <div
        onKeyDown={(e) => {
          if (e.key === 'Escape') outer();
        }}
      >
        <Harness />
      </div>,
    );
    await user.click(combobox());
    expect(screen.getByRole('listbox')).toBeTruthy();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(outer).not.toHaveBeenCalled();
  });

  it('accepts a typed model id when the catalogue is unavailable', async () => {
    vi.mocked(fetchModels).mockRejectedValue(
      new ApiRequestError(503, 'MODELS_UNAVAILABLE', 'OpenRouter could not be reached.'),
    );
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(<Harness onChange={onChange} />);
    await screen.findByText(/OpenRouter could not be reached/);
    await user.click(combobox());
    await user.type(combobox(), 'mistral/small-4');
    await user.click(screen.getByRole('option', { name: /Use mistral\/small-4/ }));
    expect(onChange).toHaveBeenCalledWith('mistral/small-4');
    expect(combobox().value).toBe('mistral/small-4');
  });

  it('flags a saved model that is no longer in the catalogue', async () => {
    render(<Harness initial="retired/model" />);
    await screen.findByText(/Not in the current OpenRouter list/);
    expect(combobox().value).toBe('retired/model');
  });

  it(`renders at most ${MAX_SHOWN} matches and says how many there are`, async () => {
    const many = Array.from({ length: 80 }, (_, i) => model(`v/m${i}`, `Model ${i}`));
    vi.mocked(fetchModels).mockResolvedValue({ models: many, fetchedAt: '2026-12-01T00:00:00Z' });
    const user = userEvent.setup();
    render(<Harness />);
    await waitFor(() => expect(fetchModels).toHaveBeenCalled());
    await user.click(combobox());
    await user.type(combobox(), 'model');
    expect(screen.getAllByRole('option')).toHaveLength(MAX_SHOWN);
    expect(screen.getByText(`Showing ${MAX_SHOWN} of 80. Type to narrow the list.`)).toBeTruthy();
  });
});

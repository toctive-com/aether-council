import { findPresetCouncil, type CouncilConfig } from '@aether/shared';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { CouncilEditor, type CouncilEditorProps } from './CouncilEditor';
import { blankCouncil } from './council-draft';
import { fieldId } from './issues';

function setup(overrides: Partial<CouncilEditorProps> = {}) {
  const props: CouncilEditorProps = {
    initial: blankCouncil(),
    mode: 'create',
    onSave: vi.fn(() => Promise.resolve({ ok: true as const })),
    ...overrides,
  };
  render(<CouncilEditor {...props} />);
  return { props, user: userEvent.setup() };
}

const validity = () => screen.getByTestId('editor-validity');
const saveButton = () =>
  screen.getByRole<HTMLButtonElement>('button', { name: /Create council|Save changes/ });

describe('CouncilEditor', () => {
  it('starts valid and enables saving once something changes', async () => {
    const { user } = setup();
    expect(validity().textContent).toBe('Valid council');
    expect(saveButton().disabled).toBe(true);
    const name = screen.getByLabelText('Council name');
    await user.clear(name);
    await user.type(name, 'Launch Review');
    expect(saveButton().disabled).toBe(false);
  });

  it('shows schema errors inline and in a jump list, and blocks saving', async () => {
    const { user } = setup();
    const name = screen.getAllByLabelText('Name')[0]!;
    await user.clear(name);
    expect(validity().textContent).toBe('1 issue to fix');
    expect(name.getAttribute('aria-invalid')).toBe('true');
    expect(screen.getAllByText('Agent name is required').length).toBeGreaterThan(0);
    expect(saveButton().disabled).toBe(true);
    expect(within(screen.getAllByTestId('agent-editor')[0]!).getByText('1 issue')).toBeTruthy();

    const id = screen.getAllByLabelText('Id (used in @mentions)')[0]!;
    await user.clear(id);
    await user.type(id, 'Bad Id');
    expect(within(screen.getByTestId('editor-issues')).getByText(/lowercase slug/)).toBeTruthy();
  });

  it('adds and removes members within the allowed range', async () => {
    const { user } = setup();
    expect(screen.getAllByTestId('agent-editor')).toHaveLength(2);
    await user.click(screen.getByRole('button', { name: '+ Add member' }));
    expect(screen.getAllByTestId('agent-editor')).toHaveLength(3);
    expect(screen.getByText('Members · 3')).toBeTruthy();
    const third = screen.getAllByTestId('agent-editor')[2]!;
    await user.click(within(third).getByRole('button', { name: /^Remove Member 3/ }));
    expect(screen.getAllByTestId('agent-editor')).toHaveLength(2);
    // Two is the minimum.
    await user.click(screen.getAllByTestId('agent-editor')[0]!.querySelector('summary')!);
    expect(
      within(screen.getAllByTestId('agent-editor')[0]!).getByRole<HTMLButtonElement>('button', {
        name: /^Remove Member 1/,
      }).disabled,
    ).toBe(true);
  });

  it('round-trips through the JSON tab and locks the form on a syntax error', async () => {
    const { user } = setup();
    await user.click(screen.getByRole('tab', { name: 'JSON' }));
    const json = screen.getByTestId<HTMLTextAreaElement>('json-editor');
    const value = JSON.parse(json.value) as CouncilConfig;
    expect(value.agents).toHaveLength(2);

    fireEvent.change(json, { target: { value: '{ "broken": ' } });
    expect(screen.getByTestId('json-error').textContent).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>('tab', { name: 'Form' }).disabled).toBe(true);
    expect(validity().textContent).toBe('JSON syntax error');

    fireEvent.change(json, { target: { value: JSON.stringify({ ...value, name: 'From JSON' }) } });
    expect(validity().textContent).toBe('Valid council');
    await user.click(screen.getByRole('tab', { name: 'Form' }));
    expect(screen.getByLabelText<HTMLInputElement>('Council name').value).toBe('From JSON');
  });

  it('shows keywords from JSON edits in the form, spaced for reading', async () => {
    const { user } = setup();
    await user.click(screen.getByRole('tab', { name: 'JSON' }));
    const json = screen.getByTestId<HTMLTextAreaElement>('json-editor');
    const value = JSON.parse(json.value) as CouncilConfig;
    value.agents[0]!.scope.in[0]!.signals = ['latency', 'p99'];
    fireEvent.change(json, { target: { value: JSON.stringify(value) } });
    await user.click(screen.getByRole('tab', { name: 'Form' }));
    expect(
      screen.getAllByLabelText<HTMLInputElement>('Signal keywords (comma-separated)')[0]!.value,
    ).toBe('latency, p99');
  });

  it('reports schema issues for JSON the form cannot render', () => {
    setup();
    fireEvent.click(screen.getByRole('tab', { name: 'JSON' }));
    fireEvent.change(screen.getByTestId('json-editor'), { target: { value: '{"name": "x"}' } });
    expect(validity().textContent).toMatch(/issues to fix/);
    expect(screen.getByRole<HTMLButtonElement>('tab', { name: 'Form' }).disabled).toBe(true);
  });

  it('saves the normalised config and shows server-side problems', async () => {
    const onSave = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        message: 'A council with id "my-council" already exists',
        issues: [{ path: 'id', message: 'Taken' }],
      })
      .mockResolvedValueOnce({ ok: true });
    const { user } = setup({ onSave });
    const signals = screen.getAllByLabelText('Signal keywords (comma-separated)')[0]!;
    await user.clear(signals);
    await user.type(signals, 'SSO, mfa, ');
    expect((signals as HTMLInputElement).value).toBe('SSO, mfa, '); // kept as typed
    await user.click(saveButton());
    const saved = onSave.mock.calls[0]![0] as CouncilConfig;
    expect(saved.agents[0]!.scope.in[0]!.signals).toEqual(['sso', 'mfa']);
    expect(screen.getByRole('alert').textContent).toContain('already exists');
    expect(screen.getByText('Taken')).toBeTruthy();

    const id = screen.getByLabelText('Council id');
    await user.type(id, '-2');
    await user.click(saveButton());
    expect(screen.getByTestId('editor-status').textContent).toBe('Saved.');
    expect(saveButton().disabled).toBe(true);
  });

  it('imports a JSON file into the form', async () => {
    const { user } = setup();
    const preset = findPresetCouncil('design-council')!;
    const file = new File([JSON.stringify({ ...preset, id: 'imported' })], 'design.json', {
      type: 'application/json',
    });
    await user.upload(screen.getByTestId('import-input'), file);
    expect(await screen.findByText(/Imported design\.json/)).toBeTruthy();
    expect(screen.getAllByTestId('agent-editor')).toHaveLength(preset.agents.length);
    expect(screen.getByLabelText<HTMLInputElement>('Council id').value).toBe('imported');
  });

  it('keeps the id when editing, and asks before deleting', async () => {
    const onDelete = vi.fn(() => Promise.resolve({ ok: true as const }));
    const { user } = setup({ mode: 'edit', onDelete });
    expect(screen.getByLabelText<HTMLInputElement>('Council id').disabled).toBe(true);
    await user.click(screen.getByRole('button', { name: 'Delete council…' }));
    expect(onDelete).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Delete for good' }));
    expect(onDelete).toHaveBeenCalledOnce();
  });

  it('sets who searches the web, keeping no setting when it is off', async () => {
    const { user } = setup();
    const web = within(screen.getByTestId('web-editor'));
    const select = web.getByLabelText<HTMLSelectElement>('Web search');
    expect(select.value).toBe('off');
    expect([...select.options].map((o) => o.text)).toEqual([
      'Off',
      'Sub-agents search',
      'Sub-agents and members search',
    ]);
    await user.selectOptions(select, 'everyone');
    expect(web.getByTestId('web-search-hint').textContent).toContain('members also search');
    await user.click(screen.getByRole('tab', { name: 'JSON' }));
    const json = () =>
      JSON.parse(screen.getByTestId<HTMLTextAreaElement>('json-editor').value) as object;
    expect(json()).toMatchObject({ web: { search: 'everyone' } });

    await user.click(screen.getByRole('tab', { name: 'Form' }));
    await user.selectOptions(screen.getByLabelText('Web search'), 'off');
    await user.click(screen.getByRole('tab', { name: 'JSON' }));
    expect(json()).not.toHaveProperty('web');
  });

  it('edits the Head of Council, dropping the block when nothing is customised', async () => {
    const onSave = vi.fn(() => Promise.resolve({ ok: true as const }));
    const { user } = setup({ onSave });
    const head = within(screen.getByTestId('head-editor'));
    const name = head.getByLabelText<HTMLInputElement>("Head's name");
    expect(name.placeholder).toBe('Head of Council');
    await user.type(name, 'Chair');
    await user.type(head.getByLabelText("Head's instructions (optional)"), 'Be brief.');
    await user.click(saveButton());
    expect((onSave.mock.calls[0] as unknown[])[0]).toMatchObject({
      head: { name: 'Chair', instructions: 'Be brief.' },
    });
    // Saved means clean, even though the parsed council orders `head` before `agents`.
    expect(screen.getByTestId('editor-status').textContent).toBe('Saved.');
    expect(screen.queryByText(/unsaved changes/)).toBeNull();
    expect(saveButton().disabled).toBe(true);

    await user.click(screen.getByRole('tab', { name: 'JSON' }));
    const json = screen.getByTestId<HTMLTextAreaElement>('json-editor');
    const value = JSON.parse(json.value) as CouncilConfig;
    expect(value.head).toEqual({ name: 'Chair', instructions: 'Be brief.' });
    fireEvent.change(json, {
      target: { value: JSON.stringify({ ...value, head: { name: 'Chief' } }) },
    });
    await user.click(screen.getByRole('tab', { name: 'Form' }));
    expect(screen.getByLabelText<HTMLInputElement>("Head's name").value).toBe('Chief');

    await user.clear(screen.getByLabelText("Head's name"));
    await user.click(screen.getByRole('tab', { name: 'JSON' }));
    expect(
      JSON.parse(screen.getByTestId<HTMLTextAreaElement>('json-editor').value),
    ).not.toHaveProperty('head');
  });

  it('shows Head of Council errors at their field and in the jump list', () => {
    setup();
    const name = screen.getByLabelText("Head's name");
    fireEvent.change(name, { target: { value: 'x'.repeat(61) } });
    expect(validity().textContent).toBe('1 issue to fix');
    expect(name.getAttribute('aria-invalid')).toBe('true');
    expect(name.id).toBe(fieldId('head.name'));
    const listed = within(screen.getByTestId('editor-issues'));
    expect(listed.getByText('head.name')).toBeTruthy();
    expect(listed.getByRole('button').textContent).toContain('at most 60 characters');
    expect(screen.getByText('Head name must be at most 60 characters').closest('ul')?.id).toBe(
      `${fieldId('head.name')}-err`,
    );
    expect(saveButton().disabled).toBe(true);
  });
});

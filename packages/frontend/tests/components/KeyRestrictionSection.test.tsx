import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@solidjs/testing-library';

const mocks = vi.hoisted(() => ({
  getAgentInfo: vi.fn(),
  updateAgent: vi.fn(),
  toastSuccess: vi.fn(),
}));

vi.mock('../../src/services/api.js', () => ({
  getAgentInfo: (...args: unknown[]) => mocks.getAgentInfo(...args),
  updateAgent: (...args: unknown[]) => mocks.updateAgent(...args),
}));
vi.mock('../../src/services/toast-store.js', () => ({
  toast: { success: (...args: unknown[]) => mocks.toastSuccess(...args), error: vi.fn() },
}));

import KeyRestrictionSection, {
  readRestrictions,
} from '../../src/components/KeyRestrictionSection';

const AGENT = {
  agent_name: 'demo-agent',
  display_name: 'demo-agent',
  agent_category: null,
  agent_platform: null,
  labels: { team: 'growth' },
  allowed_labels: { project: ['demo', 'other'], client: ['acme'] },
};

const nameInputs = () => [...document.querySelectorAll('.key-restriction__name')] as HTMLInputElement[];
const valueInputs = () =>
  [...document.querySelectorAll('.key-restriction__values')] as HTMLInputElement[];

describe('readRestrictions', () => {
  it('builds the map from the rows, trimming values and skipping blank rows', () => {
    expect(
      readRestrictions([
        { name: 'project', values: ' demo , other,, ' },
        { name: '', values: ' ' },
      ]),
    ).toEqual({ allowed: { project: ['demo', 'other'] } });
  });

  it('names each problem', () => {
    expect(readRestrictions([{ name: '', values: 'demo' }])).toEqual({
      error: 'Add a name, or remove this row.',
    });
    expect(
      readRestrictions([
        { name: 'project', values: 'a' },
        { name: 'project', values: 'b' },
      ]),
    ).toEqual({ error: 'The name "project" is used twice.' });
    expect(readRestrictions([{ name: 'project', values: ' , ' }])).toEqual({
      error: 'Add at least one allowed value for "project".',
    });
    expect(readRestrictions([{ name: 'my project', values: 'a' }])).toEqual({
      error: 'The label name "my project" contains a space.',
    });
  });
});

describe('KeyRestrictionSection', () => {
  beforeEach(() => {
    mocks.getAgentInfo.mockReset().mockResolvedValue(AGENT);
    mocks.updateAgent.mockReset().mockResolvedValue({});
    mocks.toastSuccess.mockReset();
  });

  it('lists each restricted name with its allowed values, sorted by name', async () => {
    render(() => <KeyRestrictionSection agentName="demo-agent" />);
    expect(screen.getByText('Restrict this key to some labels')).toBeDefined();
    await waitFor(() => expect(nameInputs().length).toBe(2));
    expect(mocks.getAgentInfo.mock.calls[0][0]).toBe('demo-agent');
    expect(nameInputs().map((input) => input.value)).toEqual(['client', 'project']);
    expect(valueInputs().map((input) => input.value)).toEqual(['acme', 'demo, other']);
  });

  it('says the key accepts any label when nothing is restricted', async () => {
    mocks.getAgentInfo.mockResolvedValue({ ...AGENT, allowed_labels: undefined });
    render(() => <KeyRestrictionSection agentName="demo-agent" />);
    await waitFor(() => expect(screen.getByText('This key accepts any label.')).toBeDefined());
  });

  it('adds a name, lowercases it as typed, and saves the whole map', async () => {
    mocks.getAgentInfo.mockResolvedValue({ ...AGENT, allowed_labels: {} });
    render(() => <KeyRestrictionSection agentName="demo-agent" />);
    await waitFor(() => expect(screen.getByText('This key accepts any label.')).toBeDefined());
    fireEvent.click(screen.getByText('Add a name'));
    fireEvent.input(nameInputs()[0]!, { target: { value: 'Project' } });
    expect(nameInputs()[0]!.value).toBe('project');
    fireEvent.input(valueInputs()[0]!, { target: { value: 'demo, other' } });
    fireEvent.click(screen.getByText('Save restrictions'));
    await waitFor(() => expect(mocks.toastSuccess).toHaveBeenCalledWith('Restrictions saved'));
    expect(mocks.updateAgent).toHaveBeenCalledWith('demo-agent', {
      allowed_labels: { project: ['demo', 'other'] },
    });
    expect(mocks.getAgentInfo).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('removes a name and saves the rest', async () => {
    render(() => <KeyRestrictionSection agentName="demo-agent" />);
    await waitFor(() => expect(nameInputs().length).toBe(2));
    fireEvent.click(screen.getAllByText('Remove')[0]!);
    expect(nameInputs().map((input) => input.value)).toEqual(['project']);
    fireEvent.click(screen.getByText('Save restrictions'));
    await waitFor(() =>
      expect(mocks.updateAgent).toHaveBeenCalledWith('demo-agent', {
        allowed_labels: { project: ['demo', 'other'] },
      }),
    );
  });

  it('shows a local problem under the form and sends nothing', async () => {
    render(() => <KeyRestrictionSection agentName="demo-agent" />);
    await waitFor(() => expect(nameInputs().length).toBe(2));
    fireEvent.input(valueInputs()[0]!, { target: { value: ' ' } });
    fireEvent.click(screen.getByText('Save restrictions'));
    expect(screen.getByRole('alert').textContent).toBe(
      'Add at least one allowed value for "client".',
    );
    expect(mocks.updateAgent).not.toHaveBeenCalled();
    // Typing clears the message.
    fireEvent.input(valueInputs()[0]!, { target: { value: 'acme' } });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('shows the API sentence when the save is refused', async () => {
    mocks.updateAgent.mockRejectedValue(
      new Error(
        'Key "demo-agent" carries project: x, but x is not among the allowed values of project: demo, other.',
      ),
    );
    render(() => <KeyRestrictionSection agentName="demo-agent" />);
    await waitFor(() => expect(nameInputs().length).toBe(2));
    fireEvent.click(screen.getByText('Save restrictions'));
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toBe(
        'Key "demo-agent" carries project: x, but x is not among the allowed values of project: demo, other.',
      ),
    );
    expect(mocks.toastSuccess).not.toHaveBeenCalled();
    // A new row clears it.
    fireEvent.click(screen.getByText('Add a name'));
    expect(screen.queryByRole('alert')).toBeNull();
    // A refusal that is not an Error still shows as text.
    mocks.updateAgent.mockRejectedValue('plain failure');
    fireEvent.click(screen.getByText('Save restrictions'));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('plain failure'));
    // Removing a row clears it too.
    fireEvent.click(screen.getAllByText('Remove')[2]!);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('keeps the form empty when the key cannot be read', async () => {
    mocks.getAgentInfo.mockRejectedValue(new Error('down'));
    render(() => <KeyRestrictionSection agentName="demo-agent" />);
    await waitFor(() => expect(mocks.getAgentInfo).toHaveBeenCalled());
    expect(screen.getByText('This key accepts any label.')).toBeDefined();
  });
});

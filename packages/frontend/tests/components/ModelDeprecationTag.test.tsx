import { fireEvent, render } from '@solidjs/testing-library';
import { createSignal } from 'solid-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import ModelDeprecationTag from '../../src/components/ModelDeprecationTag';
import { resetModelDeprecationsStore } from '../../src/services/model-deprecations-store.js';
import { deprecation } from '../services/model-deprecation-fixtures.js';

const SENTENCE =
  'OpenAI shuts down gpt-4o-mini-tts on January 6, 2027. Move to gpt-realtime-2.1-mini, recommended by OpenAI.';

function seed(...items: ReturnType<typeof deprecation>[]) {
  resetModelDeprecationsStore({ items, routed: [] });
}

describe('ModelDeprecationTag', () => {
  beforeEach(() => {
    resetModelDeprecationsStore();
  });

  it('renders nothing for a model that is not deprecated', () => {
    seed(deprecation());
    const { container } = render(() => <ModelDeprecationTag provider="openai" model="gpt-5.1" />);

    expect(container.innerHTML).toBe('');
  });

  it('renders nothing without a provider or a model', () => {
    seed(deprecation());
    const { container } = render(() => (
      <>
        <ModelDeprecationTag provider={undefined} model="gpt-4o-mini-tts" />
        <ModelDeprecationTag provider="openai" model={null} />
      </>
    ));

    expect(container.innerHTML).toBe('');
  });

  it('links to the public page in a new tab, with the full sentence as tooltip', () => {
    seed(deprecation());
    const { container } = render(() => (
      <ModelDeprecationTag provider="openai" model="gpt-4o-mini-tts" />
    ));

    const link = container.querySelector('a')!;
    expect(link.textContent).toBe('Retires Jan 6, 2027');
    expect(link.getAttribute('href')).toBe('https://manifest.build/models/openai/gpt-4o-mini-tts/');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener');
    expect(link.getAttribute('title')).toBe(SENTENCE);
    expect(link.getAttribute('aria-label')).toBe(
      `Retires Jan 6, 2027. ${SENTENCE} Opens in a new tab.`,
    );
    expect(link.className).toBe('model-deprecation-tag model-deprecation-tag--neutral');
  });

  it('keeps a click on the link from reaching the row around it', () => {
    seed(deprecation());
    const onRowClick = vi.fn();
    const { container } = render(() => (
      <div onClick={onRowClick}>
        <ModelDeprecationTag provider="openai" model="gpt-4o-mini-tts" />
      </div>
    ));

    fireEvent.click(container.querySelector('a')!);

    expect(onRowClick).not.toHaveBeenCalled();
  });

  it('renders plain text when there is no page to link to', () => {
    seed(deprecation({ url: null }));
    const { container } = render(() => (
      <ModelDeprecationTag provider="openai" model="gpt-4o-mini-tts" />
    ));

    expect(container.querySelector('a')).toBeNull();
    const tag = container.querySelector('span.model-deprecation-tag')!;
    expect(tag.getAttribute('title')).toBe(SENTENCE);
    expect(tag.textContent).toBe(`Retires Jan 6, 2027. ${SENTENCE}`);
    expect(tag.querySelector('.sr-only')?.textContent).toBe(`. ${SENTENCE}`);
  });

  it('renders plain text when told not to link', () => {
    seed(deprecation());
    const { container } = render(() => (
      <ModelDeprecationTag provider="openai" model="gpt-4o-mini-tts" link={false} />
    ));

    expect(container.querySelector('a')).toBeNull();
    expect(container.querySelector('span.model-deprecation-tag')).not.toBeNull();
  });

  it.each([
    ['retired', 'Retired', 'danger'],
    ['imminent', 'Retires in 12 days', 'warning'],
    ['deprecated', 'Deprecated', 'neutral'],
    ['redirected', 'Redirected', 'neutral'],
  ] as const)('styles a %s model as "%s" with the %s tone', (level, label, tone) => {
    seed(deprecation({ level, days_until_shutdown: 12 }));
    const { container } = render(() => (
      <ModelDeprecationTag provider="openai" model="gpt-4o-mini-tts" />
    ));

    const tag = container.querySelector('.model-deprecation-tag')!;
    expect(tag.textContent).toBe(label);
    expect(tag.classList.contains(`model-deprecation-tag--${tone}`)).toBe(true);
  });

  it('follows the store and its props', () => {
    const [model, setModel] = createSignal('gpt-5.1');
    const { container } = render(() => <ModelDeprecationTag provider="openai" model={model()} />);
    expect(container.querySelector('.model-deprecation-tag')).toBeNull();

    seed(deprecation(), deprecation({ model: 'gpt-5.1', level: 'retired' }));
    expect(container.querySelector('.model-deprecation-tag')?.textContent).toBe('Retired');

    setModel('gpt-4o-mini-tts');
    expect(container.querySelector('.model-deprecation-tag')?.textContent).toBe(
      'Retires Jan 6, 2027',
    );
  });
});

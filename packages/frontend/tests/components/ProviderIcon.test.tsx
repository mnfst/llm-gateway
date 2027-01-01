import { describe, it, expect, vi } from 'vitest';
import { render } from '@solidjs/testing-library';
import { providerIcon, customProviderLogo, modelIcon } from '../../src/components/ProviderIcon';
import CatalogLogo from '../../src/components/CatalogLogo';
import {
  loadProviderCatalog,
  resetProviderCatalog,
} from '../../src/services/provider-catalog-store';
import { getProviderCatalog } from '../../src/services/api/provider-catalog';
import { compatibleCatalog } from '../helpers/provider-catalog';

const KNOWN_PROVIDERS = [
  'openai',
  'anthropic',
  'bedrock',
  'byteplus',
  'cerebras',
  'copilot',
  'commandcode',
  'groq',
  'kiro',
  'deepseek',
  'mistral',
  'xai',
  'nvidia',
  'qwen',
  'moonshot',
  'openrouter',
  'vertex',
  'ollama',
  'llamacpp',
  'ollama-cloud',
  'pioneer',
  'minimax',
  'xiaomi',
  'zai',
  'opencode-go',
  'opencode-zen',
];

describe('providerIcon', () => {
  for (const provider of KNOWN_PROVIDERS) {
    it(`returns an SVG for "${provider}"`, () => {
      const { container } = render(() => <div>{providerIcon(provider)}</div>);
      const svg = container.querySelector('svg');
      expect(svg).not.toBeNull();
    });
  }

  it.each(['gemini', 'gemini-free', 'Gemini'])(
    'shows the Google logo for the provider "%s"',
    (id) => {
      const { container } = render(() => (
        <div>{id === 'Gemini' ? customProviderLogo(id) : providerIcon(id)}</div>
      ));
      expect(container.querySelector('img')!.getAttribute('src')).toBe(
        '/icons/providers/google.svg',
      );
    },
  );

  it('gives a model the logo of its family, and none to the others', () => {
    const src = (model: string) => {
      const { container } = render(() => <div>{modelIcon(model)}</div>);
      return container.querySelector('img')?.getAttribute('src');
    };
    expect(src('Claude Opus 4.7 claude-opus-4-7')).toBe('/icons/providers/claude.svg');
    expect(src('gemini-2.5-pro')).toBe('/icons/gemini.svg');
    expect(src('qwen3-coder')).toBe('/icons/qwen.svg');
    expect(src('QwQ 32B')).toBe('/icons/qwen.svg');
    expect(src('gpt-5')).toBeUndefined();
  });

  it('returns the branded <img> for "manifest"', () => {
    const { container } = render(() => <div>{providerIcon('manifest')}</div>);
    const img = container.querySelector('img');
    expect(img).not.toBeNull();
    expect(img?.getAttribute('src')).toBe('/icons/manifest.svg');
    expect(img?.getAttribute('alt')).toBe('Manifest');
  });

  it.each([
    ['meta', '/icons/providers/meta.svg'],
    ['cohere', '/icons/cohere.svg'],
    ['kilo', '/icons/kilocode.svg'],
    ['huggingface', '/icons/huggingface.svg'],
    ['nous', '/icons/providers/nousresearch.svg'],
    ['cline-pass', '/icons/providers/cline-pass.png'],
  ])('returns the logo image for "%s"', (id, src) => {
    const { container } = render(() => <div>{providerIcon(id, 24)}</div>);
    const img = container.querySelector('img');
    expect(img).not.toBeNull();
    expect(img!.getAttribute('src')).toBe(src);
    expect(img!.getAttribute('width')).toBe('24');
    expect(img!.getAttribute('height')).toBe('24');
  });

  it('returns null for unknown provider', () => {
    const { container } = render(() => <div>{providerIcon('unknown-provider')}</div>);
    const svg = container.querySelector('svg');
    expect(svg).toBeNull();
  });

  it('uses custom size when provided', () => {
    const { container } = render(() => <div>{providerIcon('openai', 32)}</div>);
    const svg = container.querySelector('svg');
    expect(svg).not.toBeNull();
    expect(svg!.style.width).toBe('32px');
    expect(svg!.style.height).toBe('32px');
  });

  it('uses default size of 20 when size not provided', () => {
    const { container } = render(() => <div>{providerIcon('openai')}</div>);
    const svg = container.querySelector('svg');
    expect(svg).not.toBeNull();
    expect(svg!.style.width).toBe('20px');
    expect(svg!.style.height).toBe('20px');
  });
});

describe('customProviderLogo', () => {
  it('returns an img for a known provider name (cohere)', () => {
    const { container } = render(() => <div>{customProviderLogo('cohere')}</div>);
    const img = container.querySelector('img');
    expect(img).not.toBeNull();
    expect(img!.getAttribute('src')).toBe('/icons/cohere.svg');
    expect(img!.getAttribute('alt')).toBe('cohere');
    expect(img!.getAttribute('width')).toBe('16');
    expect(img!.getAttribute('height')).toBe('16');
  });

  it('matches case-insensitively by name', () => {
    const { container } = render(() => <div>{customProviderLogo('Cohere')}</div>);
    const img = container.querySelector('img');
    expect(img).not.toBeNull();
  });

  it('returns null for an unknown provider name', () => {
    const { container } = render(() => <div>{customProviderLogo('unknown-provider')}</div>);
    const img = container.querySelector('img');
    expect(img).toBeNull();
  });

  it('uses custom size when provided', () => {
    const { container } = render(() => <div>{customProviderLogo('cohere', 24)}</div>);
    const img = container.querySelector('img');
    expect(img).not.toBeNull();
    expect(img!.getAttribute('width')).toBe('24');
    expect(img!.getAttribute('height')).toBe('24');
  });

  it('resolves by base URL when name does not match', () => {
    const { container } = render(() => (
      <div>{customProviderLogo('my-cohere', 16, 'https://api.cohere.ai/v1')}</div>
    ));
    const img = container.querySelector('img');
    expect(img).not.toBeNull();
    expect(img!.getAttribute('src')).toBe('/icons/cohere.svg');
  });

  it('resolves Pioneer by base URL when name does not match', () => {
    const { container } = render(() => (
      <div>{customProviderLogo('my-provider', 16, 'https://api.pioneer.ai/v1')}</div>
    ));
    const img = container.querySelector('img');
    expect(img).not.toBeNull();
    expect(img!.getAttribute('src')).toBe('/icons/pioneer.svg');
  });

  it('resolves Vertex AI by base URL when name does not match', () => {
    const { container } = render(() => (
      <div>
        {customProviderLogo(
          'my-provider',
          16,
          'https://us-central1-aiplatform.googleapis.com/v1/projects/p/locations/us-central1',
        )}
      </div>
    ));
    const img = container.querySelector('img');
    expect(img).not.toBeNull();
    expect(img!.getAttribute('src')).toBe('/icons/vertex.svg');
  });

  it.each([
    'vertex',
    'google-vertex',
    'vertex-ai',
    'Vertex AI',
    'llama.cpp',
    'llama-cpp',
    'LM Studio',
    'lm-studio',
    'Ollama',
  ])('resolves %s to the branded inline icon via the shared registry', (name: string) => {
    const { container } = render(() => <div>{customProviderLogo(name)}</div>);
    expect(container.querySelector('svg')).not.toBeNull();
  });

  it('falls back to the Vertex logo image for an unregistered Vertex name', () => {
    const { container } = render(() => <div>{customProviderLogo('Google Vertex AI')}</div>);
    const img = container.querySelector('img');
    expect(img).not.toBeNull();
    expect(img!.getAttribute('src')).toBe('/icons/vertex.svg');
  });

  it('resolves Azure by name', () => {
    const { container } = render(() => <div>{customProviderLogo('Microsoft Azure')}</div>);
    const img = container.querySelector('img');
    expect(img).not.toBeNull();
    expect(img!.getAttribute('src')).toBe('/icons/azure.svg');
  });

  it('resolves Azure by base URL', () => {
    const { container } = render(() => (
      <div>{customProviderLogo('my-provider', 16, 'https://my-instance.openai.azure.com/v1')}</div>
    ));
    const img = container.querySelector('img');
    expect(img).not.toBeNull();
    expect(img!.getAttribute('src')).toBe('/icons/azure.svg');
  });

  it('returns null when base URL does not match any pattern', () => {
    const { container } = render(() => (
      <div>{customProviderLogo('custom', 16, 'https://api.example.com/v1')}</div>
    ));
    const img = container.querySelector('img');
    expect(img).toBeNull();
  });

  it('resolves gemini logo by googleapis base URL', () => {
    const { container } = render(() => (
      <div>
        {customProviderLogo(
          'my-provider',
          16,
          'https://generativelanguage.googleapis.com/v1beta/openai/',
        )}
      </div>
    ));
    const img = container.querySelector('img');
    expect(img).not.toBeNull();
    expect(img!.getAttribute('src')).toBe('/icons/gemini.svg');
  });

  it("resolves gemini logo by model name containing 'gemini'", () => {
    const { container } = render(() => (
      <div>{customProviderLogo('custom', 16, 'https://example.com', 'gemini-2.5-pro')}</div>
    ));
    const img = container.querySelector('img');
    expect(img).not.toBeNull();
    expect(img!.getAttribute('src')).toBe('/icons/gemini.svg');
  });

  it('returns null when model name does not match any pattern', () => {
    const { container } = render(() => (
      <div>{customProviderLogo('custom', 16, 'https://example.com', 'gpt-4o')}</div>
    ));
    const img = container.querySelector('img');
    expect(img).toBeNull();
  });

  it('resolves qwen logo by model name prefix', () => {
    const { container } = render(() => (
      <div>{customProviderLogo('custom', 16, undefined, 'qwen/qwen3.6-plus:free')}</div>
    ));
    const img = container.querySelector('img');
    expect(img).not.toBeNull();
    expect(img!.getAttribute('src')).toBe('/icons/qwen.svg');
  });

  it('resolves nvidia logo by model name prefix', () => {
    const { container } = render(() => (
      <div>
        {customProviderLogo('custom', 16, undefined, 'nvidia/nemotron-3-super-120b-a12b:free')}
      </div>
    ));
    const img = container.querySelector('img');
    expect(img).not.toBeNull();
    expect(img!.getAttribute('src')).toBe('/icons/nvidia.svg');
  });

  it('resolves kilo code logo by provider name', () => {
    const { container } = render(() => <div>{customProviderLogo('Kilo Code')}</div>);
    const img = container.querySelector('img');
    expect(img).not.toBeNull();
    expect(img!.getAttribute('src')).toBe('/icons/kilocode.svg');
  });

  it('resolves canonical kilo logo by provider name', () => {
    const { container } = render(() => <div>{customProviderLogo('Kilo')}</div>);
    const img = container.querySelector('img');
    expect(img).not.toBeNull();
    expect(img!.getAttribute('src')).toBe('/icons/kilocode.svg');
  });

  it('resolves kilo code logo by base URL', () => {
    const { container } = render(() => (
      <div>{customProviderLogo('custom', 16, 'https://api.kilo.ai/api/gateway')}</div>
    ));
    const img = container.querySelector('img');
    expect(img).not.toBeNull();
    expect(img!.getAttribute('src')).toBe('/icons/kilocode.svg');
  });
});

describe('a provider only the catalog knows', () => {
  it('takes its logo from the catalog, as soon as it is loaded', async () => {
    resetProviderCatalog();
    vi.mocked(getProviderCatalog).mockResolvedValueOnce(
      compatibleCatalog({ logo: 'data:image/png;base64,iVBORw0KGgo=' }),
    );
    const { container } = render(() => <div>{providerIcon('acme', 18)}</div>);
    expect(container.querySelector('img')).toBeNull();
    await loadProviderCatalog();
    const img = container.querySelector('img');
    expect(img?.getAttribute('src')).toBe('data:image/png;base64,iVBORw0KGgo=');
    expect(img?.getAttribute('width')).toBe('18');
  });
});

describe('a one-colour catalog logo', () => {
  it('is painted in the text colour, and a broken one is shown as it is', () => {
    const svg = (body: string) => `data:image/svg+xml;base64,${btoa(body)}`;
    const oneColour = render(() => (
      <CatalogLogo src={svg('<svg fill="currentColor"/>')} size={20} />
    ));
    expect(oneColour.container.querySelector('.catalog-logo--text-color')).not.toBeNull();
    const fixed = render(() => <CatalogLogo src={svg('<svg fill="#f00"/>')} size={20} />);
    expect(fixed.container.querySelector('img')).not.toBeNull();
    const broken = render(() => <CatalogLogo src="data:image/svg+xml;base64,%%%" size={20} />);
    expect(broken.container.querySelector('img')).not.toBeNull();
  });
});

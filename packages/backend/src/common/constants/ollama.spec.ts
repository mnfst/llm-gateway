describe('OLLAMA_HOST', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    jest.resetModules();
    process.env = { ...originalEnv };
    delete process.env['OLLAMA_HOST'];
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  function loadOllamaHost(raw?: string): string {
    if (raw === undefined) {
      delete process.env['OLLAMA_HOST'];
    } else {
      process.env['OLLAMA_HOST'] = raw;
    }

    let host = '';
    jest.isolateModules(() => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const mod = require('./ollama') as typeof import('./ollama');
      host = mod.OLLAMA_HOST;
    });
    return host;
  }

  it('defaults to http://localhost:11434 when OLLAMA_HOST is unset or blank', () => {
    expect(loadOllamaHost(undefined)).toBe('http://localhost:11434');
    expect(loadOllamaHost('')).toBe('http://localhost:11434');
    expect(loadOllamaHost('   ')).toBe('http://localhost:11434');
  });

  it('prepends http:// when OLLAMA_HOST omits the scheme', () => {
    expect(loadOllamaHost('127.0.0.1:11434')).toBe('http://127.0.0.1:11434');
    expect(loadOllamaHost('ollama:11434')).toBe('http://ollama:11434');
    expect(loadOllamaHost('[::1]:11434')).toBe('http://[::1]:11434');
  });

  it('strips trailing slashes', () => {
    expect(loadOllamaHost('http://localhost:11434/')).toBe('http://localhost:11434');
    expect(loadOllamaHost('http://localhost:11434///')).toBe('http://localhost:11434');
  });

  it('strips a trailing /v1 suffix with or without trailing slashes', () => {
    expect(loadOllamaHost('http://localhost:11434/v1')).toBe('http://localhost:11434');
    expect(loadOllamaHost('http://localhost:11434/v1/')).toBe('http://localhost:11434');
    expect(loadOllamaHost('127.0.0.1:11434/v1/')).toBe('http://127.0.0.1:11434');
  });

  it('preserves https scheme, custom paths, and trims surrounding whitespace', () => {
    expect(loadOllamaHost('https://ollama.example.com')).toBe('https://ollama.example.com');
    expect(loadOllamaHost('  https://proxy.example.com/ollama/v1/  ')).toBe(
      'https://proxy.example.com/ollama',
    );
  });
});

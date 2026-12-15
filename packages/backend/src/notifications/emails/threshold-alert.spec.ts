import { renderToStaticMarkup } from 'react-dom/server';
import { ThresholdAlertEmail } from './threshold-alert';

// Rendering through react-email's `render` uses dynamic imports that don't
// play well with Jest's CJS transform. We go one layer lower and render the
// React tree to static markup here — the escaping guarantees we rely on
// belong to React itself, so that is the actual layer we want to verify.
function renderEmail(props: Parameters<typeof ThresholdAlertEmail>[0]): string {
  return renderToStaticMarkup(ThresholdAlertEmail(props));
}

describe('ThresholdAlertEmail', () => {
  it('HTML-escapes hostile agent names so injected markup is neutralised', () => {
    const html = renderEmail({
      target: { type: 'agent', agentName: '<img src=x onerror="alert(1)">' },
      metricType: 'tokens',
      threshold: 100,
      actualValue: 150,
      period: 'day',
      timestamp: '2026-04-23 12:00',
      targetUrl: 'https://app.manifest.build/keys/attack',
    });

    // The raw `<img` tag must never appear — it would render as an element.
    expect(html).not.toMatch(/<img src=x/);
    // Instead the angle brackets are escaped.
    expect(html).toContain('&lt;img src=x');
    // The original double-quoted onerror attribute form must not survive.
    expect(html).not.toContain('onerror="alert(1)"');
  });

  it('HTML-escapes payloads targeting attribute context', () => {
    const html = renderEmail({
      target: { type: 'agent', agentName: 'evil"onmouseover="alert(1)' },
      metricType: 'cost',
      threshold: 1,
      actualValue: 2,
      period: 'month',
      timestamp: '2026-04-23 12:00',
      targetUrl: 'https://app.manifest.build/keys/a',
    });

    // The raw unescaped quote must never appear with the agent name's
    // payload — that would mean the `"` broke out of attribute context.
    expect(html).not.toContain('evil"onmouseover');
    // React escapes both angle brackets and quotes in text content.
    expect(html).toContain('evil&quot;onmouseover=&quot;alert(1)');
  });

  it('calls the agent a key and links to its /keys page', () => {
    const soft = renderEmail({
      target: { type: 'agent', agentName: 'demo-agent' },
      metricType: 'tokens',
      threshold: 1,
      actualValue: 2,
      period: 'day',
      timestamp: '2026-04-23 12:00',
      targetUrl: 'http://localhost:3001/keys/demo-agent',
      alertType: 'soft',
    });
    const hard = renderEmail({
      target: { type: 'agent', agentName: 'demo-agent' },
      metricType: 'tokens',
      threshold: 1,
      actualValue: 2,
      period: 'day',
      timestamp: '2026-04-23 12:00',
      targetUrl: 'http://localhost:3001/keys/demo-agent',
      alertType: 'hard',
    });

    expect(soft).toContain('Your key <strong>demo-agent</strong> has exceeded');
    expect(hard).toContain('Your key <strong>demo-agent</strong> has reached');
    expect(hard).toContain('Key blocked');
    expect(soft).toContain('href="http://localhost:3001/keys/demo-agent"');
  });

  it('names a label target "The label <name: value>" and links to its label page', () => {
    const labelTarget = { type: 'label' as const, labelName: 'project', labelValue: 'website' };
    const hard = renderEmail({
      target: labelTarget,
      metricType: 'cost',
      threshold: 0.01,
      actualValue: 4.95,
      period: 'month',
      timestamp: '2026-04-23 12:00',
      targetUrl: 'http://localhost:3001/labels/project/website',
      alertType: 'hard',
    });
    const soft = renderEmail({
      target: labelTarget,
      metricType: 'cost',
      threshold: 0.01,
      actualValue: 4.95,
      period: 'month',
      timestamp: '2026-04-23 12:00',
      targetUrl: 'http://localhost:3001/labels/project/website',
      alertType: 'soft',
    });

    expect(hard).toContain('The label <strong>project: website</strong> has reached');
    expect(hard).toContain('Label blocked');
    expect(hard).toContain('New requests that carry this label are blocked');
    expect(hard).toContain('View Label Dashboard');
    expect(hard).toContain('href="http://localhost:3001/labels/project/website"');
    expect(soft).toContain('The label <strong>project: website</strong> has exceeded');
    expect(hard).not.toContain('Your key');
  });
});

import { render, screen } from '@solidjs/testing-library';
import { describe, expect, it, vi } from 'vitest';
import MessageTable from '../../src/components/MessageTable';
import type { MessageRow } from '../../src/components/message-table-types';

vi.mock('@solidjs/router', () => ({
  A: (props: any) => (
    <a href={props.href} class={props.class} title={props.title}>
      {props.children}
    </a>
  ),
}));

const baseRow: MessageRow = {
  id: 'msg-1',
  timestamp: '2026-07-08T16:10:25.191Z',
  agent_name: 'demo-agent',
  model: 'auto',
  input_tokens: 0,
  output_tokens: 0,
  total_tokens: 0,
  cost: 0,
  status: 'error',
};

function renderStatus(row: Partial<MessageRow>) {
  render(() => (
    <MessageTable
      items={[{ ...baseRow, ...row }]}
      columns={['status']}
      customProviderName={() => undefined}
    />
  ));
}

describe('MessageTable status labels', () => {
  it('labels billing plan request-limit blocks as plan limits', () => {
    renderStatus({
      error_origin: 'policy',
      error_class: 'plan_request_limit_exceeded',
      routing_reason: 'plan_request_limit_exceeded',
      error_http_status: 402,
    });

    const link = screen.getByText('Failed') as HTMLAnchorElement;
    expect(link.getAttribute('href')).toBe('/upgrade?reason=requests');
    expect(link.getAttribute('title')).toBe('Free plan request limit reached - upgrade to Pro');
  });

  it('keeps other Manifest policy failures labelled as custom limits', () => {
    renderStatus({
      error_origin: 'policy',
      error_class: 'limit_exceeded',
      error_http_status: null,
    });

    const link = screen.getByText('Failed') as HTMLAnchorElement;
    expect(link.getAttribute('href')).toBe('/keys/demo-agent/guardrails');
    expect(link.getAttribute('title')).toBe('Manifest usage limit reached - open your limits');
  });

  it('says a step of the workflow stopped the request, and links to no limits page', () => {
    renderStatus({
      status: 'failed',
      error_code: 'M205',
      error_origin: 'policy',
      error_class: 'guardrail_blocked',
    });

    const pill = screen.getByText('Stopped by the workflow');
    expect(screen.queryByText('Failed')).toBeNull();
    // A policy, but not a limit of the key: a plain pill, the row opens the details.
    expect(pill.tagName).toBe('SPAN');
    expect(pill.closest('a')).toBeNull();
    expect(pill.className).toBe('status-badge status-badge--error status-badge--nowrap');
    expect(pill.getAttribute('title')).toBe(
      "A step of this key's workflow stopped this request or its answer.",
    );
  });

  it('says the workflow could not run', () => {
    renderStatus({
      status: 'failed',
      error_code: 'M206',
      error_origin: 'config',
      error_class: 'workflow_failed',
    });

    const pill = screen.getByText('Workflow could not run');
    expect(pill.tagName).toBe('SPAN');
    expect(pill.getAttribute('title')).toBe(
      "This key's workflow is switched on but could not run, so the request was stopped.",
    );
  });

  it('keeps a request that went through as a success, whatever its class says', () => {
    renderStatus({ status: 'success', error_class: 'guardrail_blocked' });
    expect(screen.getByText('Success')).toBeDefined();
    expect(screen.queryByText('Stopped by the workflow')).toBeNull();
  });
});

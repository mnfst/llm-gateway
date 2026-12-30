import { describe, expect, it } from 'vitest';
import {
  createConditionNode,
  createDecisionNode,
  createInferenceNode,
  type WorkflowDecisionNode,
} from 'manifest-shared';
import {
  COL_GAP,
  LABEL_MAX_W,
  LABEL_X,
  MODEL_H,
  NODE_H,
  PORT_GAP,
  gapAfter,
  labelWidth,
  nodeHeight,
  nodeRows,
  portOffset,
} from '../../src/services/workflow-metrics';

const choice = (...names: string[]): WorkflowDecisionNode => ({
  ...createDecisionNode('d'),
  kind: 'choice',
  choices: names.map((value) => ({ value, description: '' })),
});
const model = createInferenceNode('m');
const condition = createConditionNode('c');
const predicate = createDecisionNode('d');
const five = choice('a', 'b', 'c', 'd', 'e');

describe('nodeHeight and nodeRows', () => {
  it('keeps a step one row tall up to three branches', () => {
    // A Model step says three things: it is a little taller.
    expect(nodeHeight(model)).toBe(MODEL_H);
    expect(nodeRows(model)).toBe(1);
    expect(nodeHeight(condition)).toBe(NODE_H);
    expect(nodeHeight(predicate)).toBe(NODE_H);
    expect(nodeRows(predicate)).toBe(1);
  });

  it('grows a step with the number of its branches', () => {
    expect(nodeHeight(five)).toBe(7 * PORT_GAP);
    expect(nodeRows(five)).toBe(2);
  });
});

describe('portOffset', () => {
  it('centres the one way out of a step', () => {
    expect(portOffset(model, 'next')).toBe(MODEL_H / 2);
  });

  it('spreads two branches on the card', () => {
    expect(portOffset(condition, 'b1')).toBe(22);
    expect(portOffset(condition, 'else')).toBe(50);
  });

  it('puts three branches or more one gap apart, centred on the card', () => {
    expect(['yes', 'unsure', 'no'].map((port) => portOffset(predicate, port))).toEqual([
      18, 36, 54,
    ]);
    const offsets = ['a', 'b', 'c', 'd', 'e', 'unsure'].map((port) => portOffset(five, port));
    expect(offsets).toEqual([18, 36, 54, 72, 90, 108]);
    // A branch the step no longer has is drawn from the first one.
    expect(portOffset(five, 'gone')).toBe(18);
  });
});

describe('labelWidth and gapAfter', () => {
  it('estimates the width of a branch name, up to where it is cut', () => {
    expect(labelWidth(null)).toBe(0);
    expect(labelWidth('yes')).toBe(19);
    expect(labelWidth('a-very-long-option-name-indeed')).toBe(LABEL_MAX_W);
  });

  it('leaves more room after a step whose branch names are long', () => {
    expect(gapAfter(undefined)).toBe(COL_GAP);
    expect(gapAfter(model)).toBe(COL_GAP);
    expect(gapAfter(predicate)).toBe(87);
    expect(gapAfter(choice('technical-support-requests'))).toBe(LABEL_X + LABEL_MAX_W + 37);
  });

  it('measures the branches of an If step by the names the canvas shows', () => {
    // "New branch" until the branch says what it checks, then its own name.
    expect(gapAfter(condition)).toBe(LABEL_X + labelWidth('New branch') + 37);
    const named = { ...condition, rules: [{ ...condition.rules[0]!, label: 'Enterprise plan' }] };
    expect(gapAfter(named)).toBe(LABEL_X + labelWidth('Enterprise plan') + 37);
    const short = { ...condition, rules: [{ ...condition.rules[0]!, label: 'a' }] };
    expect(gapAfter(short)).toBe(LABEL_X + labelWidth('Otherwise') + 37);
  });
});

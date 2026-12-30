import { ScorerMessage, Tier } from '../types';

export interface Fixture {
  name: string;
  messages: ScorerMessage[];
  expectedTier: Tier;
}

export const FIXTURES: Fixture[] = [
  {
    name: 'greeting',
    messages: [{ role: 'user', content: 'hi there' }],
    expectedTier: 'simple',
  },
  {
    name: 'math_proof',
    messages: [
      {
        role: 'user',
        content: 'Prove that there are infinitely many primes using proof by contradiction',
      },
    ],
    expectedTier: 'reasoning',
  },
  {
    name: 'simple_question',
    messages: [{ role: 'user', content: 'what is a dog' }],
    expectedTier: 'simple',
  },
  {
    name: 'thanks',
    messages: [{ role: 'user', content: 'thanks' }],
    expectedTier: 'simple',
  },
  {
    name: 'code_generation_complex',
    messages: [
      {
        role: 'user',
        content:
          'Write a React component that fetches user data from an API, handles loading states with a skeleton UI, implements pagination with infinite scroll, and renders a sortable table with filtering',
      },
    ],
    expectedTier: 'complex',
  },
  {
    name: 'analytical_comparison',
    messages: [
      {
        role: 'user',
        content:
          'Analyze the trade-offs between microservices and monolith architecture for a startup with 5 engineers. Compare the pros and cons, evaluate deployment complexity, and assess the implications for scaling.',
      },
    ],
    expectedTier: 'complex',
  },
  {
    name: 'induction_proof',
    messages: [
      {
        role: 'user',
        content:
          'Prove by induction that the sum of first n naturals equals n(n+1)/2, then derive the closed form for sum of squares',
      },
    ],
    expectedTier: 'reasoning',
  },
  {
    name: 'simple_farewell',
    messages: [{ role: 'user', content: 'bye' }],
    expectedTier: 'simple',
  },
  {
    name: 'debug_with_tools',
    messages: [
      {
        role: 'user',
        content:
          'Fix this bug: TypeError: Cannot read properties of null. Check the stack trace and debug the authentication middleware.',
      },
    ],
    expectedTier: 'complex',
  },
  {
    name: 'creative_story',
    messages: [
      {
        role: 'user',
        content:
          'Write a short story about a detective who solves mysteries using only intuition and keen observation. Include dialogue and a plot twist.',
      },
    ],
    expectedTier: 'standard',
  },
  {
    name: 'relay_passthrough',
    messages: [
      {
        role: 'user',
        content: 'Forward to the team: meeting at 3pm today and summarize the agenda',
      },
    ],
    expectedTier: 'standard',
  },
  {
    name: 'multi_step_workflow',
    messages: [
      {
        role: 'user',
        content:
          'First, scan all repositories for security vulnerabilities. Then, triage the findings by severity. After that, create a report with remediation steps. Finally, schedule a review meeting.',
      },
    ],
    expectedTier: 'complex',
  },
  {
    name: 'domain_specific',
    messages: [
      {
        role: 'user',
        content:
          'Calculate the p-value for a regression model with these confidence intervals and explain the Bayesian posterior distribution.',
      },
    ],
    expectedTier: 'complex',
  },
  {
    name: 'simple_translation',
    messages: [{ role: 'user', content: 'Translate "hello world" to Spanish' }],
    expectedTier: 'simple',
  },
  {
    name: 'empty_conversation',
    messages: [],
    expectedTier: 'standard',
  },
  {
    name: 'image_only',
    messages: [
      {
        role: 'user',
        content: [{ type: 'image', source: { type: 'base64', data: 'abc' } }],
      },
    ],
    expectedTier: 'standard',
  },
  {
    name: 'code_review_request',
    messages: [
      {
        role: 'user',
        content:
          'Review this code for potential memory leaks and race conditions. Optimize the database queries and refactor the authentication module.',
      },
    ],
    expectedTier: 'complex',
  },
  {
    name: 'standard_build',
    messages: [
      {
        role: 'user',
        content: 'Create an issue for the API bug we discussed and assign it to the backend team',
      },
    ],
    expectedTier: 'standard',
  },
  {
    name: 'formal_logic_single_keyword',
    messages: [{ role: 'user', content: 'Can you prove me wrong about this particular topic?' }],
    expectedTier: 'reasoning',
  },
  {
    name: 'comprehensive_guide',
    messages: [
      {
        role: 'user',
        content:
          'Write a comprehensive guide to implementing OAuth2 with PKCE flow including code examples, security considerations, and deployment checklist',
      },
    ],
    expectedTier: 'complex',
  },
];

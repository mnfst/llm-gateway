import type { Component } from 'solid-js';
import GuardrailServicesPage from '../components/guardrails/GuardrailServicesPage.jsx';

/** The decision model services of the market, and the ones the account connected. */
const DecisionModels: Component = () => <GuardrailServicesPage kind="decision" />;

export default DecisionModels;

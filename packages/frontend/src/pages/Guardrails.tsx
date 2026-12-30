import type { Component } from 'solid-js';
import GuardrailServicesPage from '../components/guardrails/GuardrailServicesPage.jsx';

/** The guardrails of the market, by category, and the ones the account connected. */
const Guardrails: Component = () => <GuardrailServicesPage kind="guardrail" />;

export default Guardrails;

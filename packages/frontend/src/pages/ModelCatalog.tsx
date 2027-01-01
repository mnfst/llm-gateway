import type { Component } from 'solid-js';
import Models from './Models.jsx';

/** `/models/catalog`: every model Manifest can serve, where a model is got from a provider. */
const ModelCatalog: Component = () => <Models catalog />;

export default ModelCatalog;

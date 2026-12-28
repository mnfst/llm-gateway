export const OUTPUT_MODALITIES = ['text'] as const;

export type OutputModality = (typeof OUTPUT_MODALITIES)[number];

export const DEFAULT_OUTPUT_MODALITY: OutputModality = 'text';

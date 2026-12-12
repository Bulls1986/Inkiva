import { defaultDiagramRegistry } from './registry';

export { createDefaultDiagramRegistry, defaultDiagramRegistry, DiagramRegistry } from './registry';
export type { DiagramFallbackHandler, DiagramRendererLoader } from './registry';

/**
 * Load a registered diagram renderer by name (e.g., plantuml, mermaid, vega-lite, flowchart, sequence).
 */
// eslint-disable-next-line ts/no-explicit-any
async function loadRenderer(name: string): Promise<any> {
    return defaultDiagramRegistry.load(name);
}

export default loadRenderer;

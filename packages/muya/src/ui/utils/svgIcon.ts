import type { VNode } from 'snabbdom';
import type { ISvgShapeSpec } from './svgShapes';
import { h } from '../../utils/snabbdom';

export type { ISvgShapeSpec } from './svgShapes';

/**
 * Create a crisp stroke-based inline `<svg>` VNode for Muya overlays so icons
 * scale cleanly at fractional Windows DPI without bitmap PNG drop-shadow hacks.
 */
export function createOverlaySvgIcon(
    shapes: readonly ISvgShapeSpec[],
    size = 16,
    className = 'mu-overlay-icon',
): VNode {
    return h(
        'svg',
        {
            class: {
                [className]: true,
            },
            attrs: {
                'viewBox': '0 0 16 16',
                'width': String(size),
                'height': String(size),
                'fill': 'none',
                'stroke': 'currentColor',
                'stroke-width': '1.5',
                'stroke-linecap': 'round',
                'stroke-linejoin': 'round',
                'aria-hidden': 'true',
            },
        },
        shapes.map(shape => h(shape.tag, { attrs: shape.attrs })),
    );
}

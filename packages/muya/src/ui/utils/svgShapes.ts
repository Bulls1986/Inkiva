export interface ISvgShapeSpec {
    tag: 'path' | 'rect' | 'line' | 'circle' | 'polyline';
    attrs: Record<string, string>;
}

export function svgPath(d: string): ISvgShapeSpec {
    return {
        tag: 'path',
        attrs: { d },
    };
}

export function svgRect(
    x: string,
    y: string,
    width: string,
    height: string,
    rx = '1',
): ISvgShapeSpec {
    return {
        tag: 'rect',
        attrs: {
            x,
            y,
            width,
            height,
            rx,
        },
    };
}

export function svgCircle(
    cx: string,
    cy: string,
    r: string,
): ISvgShapeSpec {
    return {
        tag: 'circle',
        attrs: {
            cx,
            cy,
            r,
            fill: 'currentColor',
            stroke: 'none',
        },
    };
}

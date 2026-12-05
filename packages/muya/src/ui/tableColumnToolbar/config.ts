import type { ISvgShapeSpec } from '../utils/svgShapes';
import { svgPath } from '../utils/svgShapes';

const icons = [
    {
        type: 'size',
        tooltip: 'Table Size',
        label: 'size',
    },
    {
        type: 'none',
        tooltip: 'Default Alignment',
        label: 'Default',
    },
    {
        type: 'left',
        tooltip: 'Align Left',
        svg: [
            svgPath('M2.5 3.5h11'),
            svgPath('M2.5 6.5h7'),
            svgPath('M2.5 9.5h11'),
            svgPath('M2.5 12.5h7'),
        ] satisfies readonly ISvgShapeSpec[],
    },
    {
        type: 'center',
        tooltip: 'Align Center',
        svg: [
            svgPath('M2.5 3.5h11'),
            svgPath('M4.5 6.5h7'),
            svgPath('M2.5 9.5h11'),
            svgPath('M4.5 12.5h7'),
        ] satisfies readonly ISvgShapeSpec[],
    },
    {
        type: 'right',
        tooltip: 'Align Right',
        svg: [
            svgPath('M2.5 3.5h11'),
            svgPath('M6.5 6.5h7'),
            svgPath('M2.5 9.5h11'),
            svgPath('M6.5 12.5h7'),
        ] satisfies readonly ISvgShapeSpec[],
    },
] as const;

export type TableColumnToolIcon = typeof icons[number];

export default icons;

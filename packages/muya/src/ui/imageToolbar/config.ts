import type { ISvgShapeSpec } from '../utils/svgShapes';
import { svgPath, svgRect } from '../utils/svgShapes';

export interface IImageToolIcon {
    type: 'edit' | 'inline' | 'left' | 'center' | 'right' | 'delete';
    tooltip: string;
    svg: readonly ISvgShapeSpec[];
}

const icons: IImageToolIcon[] = [
    {
        type: 'edit',
        tooltip: 'Edit Image',
        svg: [
            svgPath('M11 2.5l2.5 2.5L6.2 12.3l-3.2.7.7-3.2L11 2.5z'),
            svgPath('M9.5 4l2.5 2.5'),
        ],
    },
    {
        type: 'inline',
        tooltip: 'Inline Image',
        svg: [
            svgRect('5.25', '4', '5.5', '8'),
            svgPath('M2 5.5h1.5'),
            svgPath('M2 10.5h1.5'),
            svgPath('M12.5 5.5H14'),
            svgPath('M12.5 10.5H14'),
        ],
    },
    {
        type: 'left',
        tooltip: 'Align Left',
        svg: [
            svgRect('2.5', '3', '6', '5'),
            svgPath('M2.5 10.5h11'),
            svgPath('M2.5 13h7.5'),
        ],
    },
    {
        type: 'center',
        tooltip: 'Align Center',
        svg: [
            svgRect('5', '3', '6', '5'),
            svgPath('M2.5 10.5h11'),
            svgPath('M4.5 13h7'),
        ],
    },
    {
        type: 'right',
        tooltip: 'Align Right',
        svg: [
            svgRect('7.5', '3', '6', '5'),
            svgPath('M2.5 10.5h11'),
            svgPath('M6 13h7.5'),
        ],
    },
    {
        type: 'delete',
        tooltip: 'Remove Image',
        svg: [
            svgPath('M2.5 4.5h11'),
            svgPath('M6 4.5V3h4v1.5'),
            svgPath('M4.2 4.5l.7 8.5a1 1 0 0 0 1 .9h4.2a1 1 0 0 0 1-.9l.7-8.5'),
            svgPath('M6.8 7.2v4.3'),
            svgPath('M9.2 7.2v4.3'),
        ],
    },
];

export default icons;

export type Icon = IImageToolIcon;

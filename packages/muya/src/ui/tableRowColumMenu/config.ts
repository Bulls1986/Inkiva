import type { ISvgShapeSpec } from '../utils/svgShapes';
import { svgPath, svgRect } from '../utils/svgShapes';

export interface IMenuItem {
    label: string;
    action: 'insert' | 'remove' | 'removeTable';
    location: 'previous' | 'next' | 'left' | 'right' | 'current';
    target: 'row' | 'column' | 'table';
    svg: readonly ISvgShapeSpec[];
}

export const toolList: Record<'right' | 'bottom' | 'cell', IMenuItem[]> = {
    cell: [
        {
            label: 'Insert Row Above',
            action: 'insert',
            location: 'previous',
            target: 'row',
            svg: [
                svgRect('2.5', '8', '11', '5'),
                svgPath('M8 2.5v3.5'),
                svgPath('M6 4.2L8 2.2l2 2'),
            ],
        },
        {
            label: 'Insert Row Below',
            action: 'insert',
            location: 'next',
            target: 'row',
            svg: [
                svgRect('2.5', '3', '11', '5'),
                svgPath('M8 10v3.5'),
                svgPath('M6 11.8L8 13.8l2-2'),
            ],
        },
        {
            label: 'Insert Column Left',
            action: 'insert',
            location: 'left',
            target: 'column',
            svg: [
                svgRect('8', '2.5', '5', '11'),
                svgPath('M2.5 8H6'),
                svgPath('M4.2 6L2.2 8l2 2'),
            ],
        },
        {
            label: 'Insert Column Right',
            action: 'insert',
            location: 'right',
            target: 'column',
            svg: [
                svgRect('3', '2.5', '5', '11'),
                svgPath('M10 8h3.5'),
                svgPath('M11.8 6L13.8 8l-2 2'),
            ],
        },
        {
            label: 'Delete Row',
            action: 'remove',
            location: 'current',
            target: 'row',
            svg: [
                svgRect('2.5', '5', '11', '6'),
                svgPath('M6 8h4'),
            ],
        },
        {
            label: 'Delete Column',
            action: 'remove',
            location: 'current',
            target: 'column',
            svg: [
                svgRect('5', '2.5', '6', '11'),
                svgPath('M6.5 8h3'),
            ],
        },
        {
            label: 'Delete Table',
            action: 'removeTable',
            location: 'current',
            target: 'table',
            svg: [
                svgPath('M2.5 4.5h11'),
                svgPath('M6 4.5V3h4v1.5'),
                svgPath('M4.2 4.5l.7 8.5a1 1 0 0 0 1 .9h4.2a1 1 0 0 0 1-.9l.7-8.5'),
                svgPath('M6.8 7.2v4.3'),
                svgPath('M9.2 7.2v4.3'),
            ],
        },
    ],
    right: [],
    bottom: [],
};

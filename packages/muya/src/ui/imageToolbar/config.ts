import type { ISvgShapeSpec } from '../utils/svgShapes';
import { svgPath, svgRect } from '../utils/svgShapes';

export type ImageToolActionType
    = | 'edit'
        | 'inline'
        | 'left'
        | 'center'
        | 'right'
        | 'delete'
        | 'localize'
        | 'to-base64'
        | 'extract-local'
        | 'reset-width';

export interface IImageToolIcon {
    type: ImageToolActionType;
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

export const ASSET_ACTION_ICONS: Record<
    'localize' | 'to-base64' | 'extract-local' | 'reset-width',
    IImageToolIcon
> = {
    'localize': {
        type: 'localize',
        tooltip: 'Download to Local',
        svg: [
            svgPath('M8 2.5v7.5'),
            svgPath('M5 7.2L8 10.2l3-3'),
            svgPath('M3 12.5h10'),
        ],
    },
    'to-base64': {
        type: 'to-base64',
        tooltip: 'Convert to Base64',
        svg: [
            svgPath('M5.5 4.5L2.5 8l3 3.5'),
            svgPath('M10.5 4.5L13.5 8l-3 3.5'),
            svgPath('M9 3.5l-2 9'),
        ],
    },
    'extract-local': {
        type: 'extract-local',
        tooltip: 'Extract to Local File',
        svg: [
            svgPath('M8 10V2.5'),
            svgPath('M5 5.5L8 2.5l3 3'),
            svgPath('M3 12.5h10'),
        ],
    },
    'reset-width': {
        type: 'reset-width',
        tooltip: 'Reset Width',
        svg: [
            svgPath('M3.5 8a4.5 4.5 0 1 1 1.3 3.2'),
            svgPath('M3.5 4.5v3.5h3.5'),
        ],
    },
};

export default icons;

export type Icon = IImageToolIcon;

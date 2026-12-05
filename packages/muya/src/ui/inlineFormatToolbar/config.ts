import type { ISvgShapeSpec } from '../utils/svgShapes';
import { isOsx } from '../../config';
import { svgCircle, svgPath, svgRect } from '../utils/svgShapes';

const COMMAND_KEY = isOsx ? '⌘' : 'Ctrl';

export interface IFormatToolIcon {
    type: string;
    tooltip: string;
    shortcut: string;
    svg: readonly ISvgShapeSpec[];
}

const icons: IFormatToolIcon[] = [
    {
        type: 'strong',
        tooltip: 'Emphasize',
        shortcut: `${COMMAND_KEY}+B`,
        svg: [
            svgPath('M5 3.5h3.8a2.25 2.25 0 0 1 0 4.5H5z'),
            svgPath('M5 8h4.3a2.25 2.25 0 0 1 0 4.5H5z'),
        ],
    },
    {
        type: 'em',
        tooltip: 'Italic',
        shortcut: `${COMMAND_KEY}+I`,
        svg: [
            svgPath('M6.8 3.5h5'),
            svgPath('M4.2 12.5h5'),
            svgPath('M9.3 3.5l-2.6 9'),
        ],
    },
    {
        type: 'u',
        tooltip: 'Underline',
        shortcut: `${COMMAND_KEY}+U`,
        svg: [
            svgPath('M4.5 3.2v4.6a3.5 3.5 0 0 0 7 0V3.2'),
            svgPath('M3.5 13.5h9'),
        ],
    },
    {
        type: 'del',
        tooltip: 'Strikethrough',
        shortcut: `${COMMAND_KEY}+D`,
        svg: [
            svgPath('M2.5 8h11'),
            svgPath('M10.8 5.2c0-1.1-1.2-1.8-2.8-1.8s-2.8.7-2.8 1.8c0 1.2 1.2 1.6 2.8 2'),
            svgPath('M5.2 10.8c0 1.1 1.2 1.8 2.8 1.8s2.8-.7 2.8-1.8c0-.8-.6-1.3-1.5-1.6'),
        ],
    },
    {
        type: 'mark',
        tooltip: 'Highlight',
        shortcut: `⇧+${COMMAND_KEY}+H`,
        svg: [
            svgPath('M9.6 2.8l3.6 3.6-5.7 5.6H4V8.5l5.6-5.7z'),
            svgPath('M3 13.5h10'),
        ],
    },
    {
        type: 'inline_code',
        tooltip: 'Inline Code',
        // Default keybinding is Cmd/Ctrl+` (Linux uses Ctrl+Y); was wrongly +E.
        shortcut: `${COMMAND_KEY}+\``,
        svg: [
            svgPath('M5.2 4.8L2.2 8l3 3.2'),
            svgPath('M10.8 4.8L13.8 8l-3 3.2'),
            svgPath('M8.8 3.5l-1.6 9'),
        ],
    },
    {
        type: 'inline_math',
        tooltip: 'Inline Math',
        // Default keybinding is Shift+Cmd/Ctrl+M; was wrongly +E.
        shortcut: `⇧+${COMMAND_KEY}+M`,
        svg: [
            svgPath('M12 3.5H4.5L8.6 8l-4.1 4.5H12'),
        ],
    },
    {
        type: 'link',
        tooltip: 'Link',
        shortcut: `${COMMAND_KEY}+K`,
        svg: [
            svgPath('M6.6 9.4a2.8 2.8 0 0 0 4 0l1.9-1.9a2.8 2.8 0 0 0-4-4L7.4 4.6'),
            svgPath('M9.4 6.6a2.8 2.8 0 0 0-4 0L3.5 8.5a2.8 2.8 0 0 0 4 4l1.1-1.1'),
        ],
    },
    {
        type: 'image',
        tooltip: 'Image',
        shortcut: `⇧+${COMMAND_KEY}+I`,
        svg: [
            svgRect('2.5', '3', '11', '10', '1.5'),
            svgCircle('5.8', '6.3', '1'),
            svgPath('M3.5 11.5l2.8-2.8 2 2 1.7-1.7 2.5 2.5'),
        ],
    },
    {
        type: 'clear',
        tooltip: 'Eliminate',
        shortcut: `⇧+${COMMAND_KEY}+R`,
        svg: [
            svgPath('M2.8 3.8h6'),
            svgPath('M5.8 3.8v8.4'),
            svgPath('M9.8 12.2l3.4-3.4'),
            svgPath('M9.8 8.8l3.4 3.4'),
        ],
    },
];

export type FormatToolIcon = IFormatToolIcon;

export default icons;

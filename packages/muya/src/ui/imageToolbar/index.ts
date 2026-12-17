import type { ReferenceElement } from '@floating-ui/dom';
import type { VNode } from 'snabbdom';
import type Format from '../../block/base/format';
import type { Muya } from '../../index';

import type { ImageToken } from '../../inlineRenderer/types';
import type { Icon } from './config';
import { h, patch } from '../../utils/snabbdom';
import BaseFloat from '../baseFloat';
import { createOverlaySvgIcon } from '../utils/svgIcon';
import icons, { ASSET_ACTION_ICONS } from './config';
import './index.css';

const defaultOptions = {
    placement: 'top' as const,
    offsetOptions: {
        mainAxis: 10,
        crossAxis: 0,
        alignmentAxis: 0,
    },
    showArrow: false,
};

export class ImageToolBar extends BaseFloat {
    static pluginName = 'imageToolbar';
    private _oldVNode: VNode | null = null;
    private _imageInfo: {
        token: ImageToken;
        imageId: string;
    } | null = null;

    private _icons: Icon[] = icons;
    private _reference: ReferenceElement | null = null;
    private _block: Format | null = null;
    private _toolbarContainer: HTMLDivElement = document.createElement('div');

    constructor(muya: Muya, options = {}) {
        const name = 'mu-image-toolbar';
        const opts = Object.assign({}, defaultOptions, options);

        super(muya, name, opts);

        this.container!.appendChild(this._toolbarContainer);
        this.floatBox!.classList.add('mu-image-toolbar-container');

        this.listen();
    }

    override listen() {
        const { eventCenter } = this.muya;
        super.listen();
        eventCenter.on('muya-image-toolbar', ({ block, reference, imageInfo }) => {
            this._reference = reference;
            if (reference) {
                this._block = block;
                this._imageInfo = imageInfo;
                setTimeout(() => {
                    this.show(reference);
                    this._render();
                }, 0);
            }
            else {
                this.hide();
            }
        });
    }

    private _resolveVisibleIcons(): Icon[] {
        const attrs: Record<string, string | undefined> = this._imageInfo?.token?.attrs ?? {};
        const src = (attrs.src ?? '').trim();
        const extra: Icon[] = [];

        if (/^https?:\/\//i.test(src)) {
            extra.push(ASSET_ACTION_ICONS.localize);
        }
        else if (/^data:image\//i.test(src)) {
            extra.push(ASSET_ACTION_ICONS['extract-local']);
        }
        else if (src) {
            extra.push(ASSET_ACTION_ICONS['to-base64']);
        }

        if (typeof attrs.width === 'string' && attrs.width.trim().length > 0) {
            extra.push(ASSET_ACTION_ICONS['reset-width']);
        }

        if (extra.length === 0)
            return this._icons;

        const baseWithoutDelete = this._icons.slice(0, -1);
        const deleteIcon = this._icons[this._icons.length - 1];
        return [
            ...baseWithoutDelete,
            ...extra,
            deleteIcon,
        ];
    }

    private _render() {
        const { _oldVNode: oldVNode, _toolbarContainer: toolbarContainer, _imageInfo: imageInfo } = this;
        const { i18n } = this.muya;
        const { attrs } = imageInfo!.token;
        const dataAlign = attrs['data-align'];
        const visibleIcons = this._resolveVisibleIcons();
        const children = visibleIcons.map((i) => {
            const iconWrapper = h('div.icon-wrapper', createOverlaySvgIcon(i.svg));
            let itemSelector = `li.item.${i.type}`;

            if (i.type === dataAlign || (!dataAlign && i.type === 'inline'))
                itemSelector += '.active';

            return h(
                itemSelector,
                {
                    dataset: {
                        tip: i.tooltip,
                    },
                    attrs: {
                        title: i18n.t(i.tooltip),
                    },
                    on: {
                        click: (event) => {
                            this._selectItem(event, i);
                        },
                    },
                },
                iconWrapper,
            );
        });

        const vnode = h('ul', children);

        if (oldVNode)
            patch(oldVNode, vnode);
        else
            patch(toolbarContainer, vnode);

        this._oldVNode = vnode;
    }

    private _selectItem(event: Event, item: Icon) {
        event.preventDefault();
        event.stopPropagation();

        const { _imageInfo: imageInfo } = this;

        switch (item.type) {
            // Delete image.
            case 'delete':
                this._block!.deleteImage(imageInfo!);
                // Hide image transformer
                this.muya.eventCenter.emit('muya-transformer', {
                    reference: null,
                });

                return this.hide();

                // Edit image, for example: editor alt and title, replace image.
            case 'edit': {
                const rect = this._reference!.getBoundingClientRect();
                const reference = {
                    getBoundingClientRect() {
                        rect.height = 0;

                        return rect;
                    },
                };
                // Hide image resize bar
                this.muya.eventCenter.emit('muya-transformer', {
                    reference: null,
                });

                this.muya.eventCenter.emit('muya-image-selector', {
                    block: this._block,
                    reference,
                    imageInfo,
                });

                return this.hide();
            }

            case 'reset-width': {
                this._block!.resetImageWidth(imageInfo!);
                this.muya.eventCenter.emit('muya-transformer', {
                    reference: null,
                });

                return this.hide();
            }

            case 'localize':
            case 'to-base64':
            case 'extract-local': {
                this.muya.eventCenter.emit('image-asset-action', {
                    action: item.type,
                    block: this._block,
                    imageInfo,
                    reference: this._reference,
                });

                return this.hide();
            }

            case 'inline':
                // fall through
            case 'left':
                // fall through
            case 'center':
                // fall through
            case 'right': {
                this._block!.updateImage(this._imageInfo!, 'data-align', item.type);

                return this.hide();
            }
        }
    }
}

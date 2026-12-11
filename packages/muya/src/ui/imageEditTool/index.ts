import type { VNode } from 'snabbdom';
import type Format from '../../block/base/format';
import type { Muya } from '../../index';
import type { ImageToken } from '../../inlineRenderer/types';
import type { IImagePathSuggestion } from '../imagePicker';
import type { IBaseOptions } from '../types';
import { EVENT_KEYS, isWin, URL_REG } from '../../config';
import { isHTMLInputElement, isKeyboardEvent } from '../../utils';

import { query } from '../../utils/dom';
import { getImageSrc } from '../../utils/image';
import { formatStandardMarkdownImage } from '../../utils/imageCaption';
import { h, patch } from '../../utils/snabbdom';
import BaseFloat from '../baseFloat';
import { ImagePathPicker } from '../imagePicker';
import './index.css';

/**
 * Image state interface containing source, alt text and title
 */
interface IState {
    /** Image source URL or file path */
    src: string;
    /** Image alternative text */
    alt: string;
    /** Image title */
    title: string;
}

/**
 * Image edit tool options
 */
export type IImageEditToolOptions = {
    /** Custom image path picker function (one-shot native file dialog) */
    imagePathPicker?: () => Promise<string>;
    /**
     * Local image path autocomplete hook. Given the current src input value,
     * returns a list of path suggestions to show in the floating
     * {@link ImagePathPicker}, typically backed by a filesystem directory
     * listing.
     */
    imagePathAutoComplete?: (src: string) => Promise<IImagePathSuggestion[]>;
    /** Image upload action handler */
    imageAction?: (state: IState) => Promise<string>;
} & Partial<IBaseOptions>;

type ResolvedOptions = Omit<IImageEditToolOptions, keyof IBaseOptions> & IBaseOptions;

/** Default float options for image edit tool */
const defaultOptions = {
    placement: 'bottom' as const,
    offsetOptions: {
        mainAxis: 0,
        crossAxis: 0,
        alignmentAxis: 0,
    },
    showArrow: false,
};

/** File protocol prefix length for Windows */
const FILE_PROTOCOL_WIN_LENGTH = 8;
/** File protocol prefix length for other platforms */
const FILE_PROTOCOL_LENGTH = 7;

/**
 * Image edit tool for editing image source, alt text and title
 * Provides a float UI to edit image properties with optional file picker and upload support
 */
export class ImageEditTool extends BaseFloat {
    public override options: ResolvedOptions;
    static pluginName = 'imageSelector';
    public override capturesContentKeydown = true;

    /** Previous virtual node for patching */
    private _oldVNode: VNode | null = null;

    /** Current image information including token and ID */
    private _imageInfo: {
        token: ImageToken;
        imageId: string;
    } | null = null;

    /** The block containing the image */
    private _block: Format | null = null;

    /** Monotonic counter used to drop out-of-order imagePathAutoComplete responses */
    private _autoCompleteSeq = 0;

    private _replaceVersion = 0;
    private _replacePending = false;
    private _replaceError: string | null = null;

    /** Current editing state */
    private _state: IState = {
        alt: '',
        src: '',
        title: '',
    };

    /** Active tab: file picker ("select") or link/path input ("link") */
    private _tab: 'select' | 'link' = 'link';

    /** Container element for the image selector */
    private _imageSelectorContainer: HTMLDivElement
        = document.createElement('div');

    /**
     * Create image edit tool instance
     * @param muya - Muya editor instance
     * @param options - Tool options including image picker and upload handler
     */
    constructor(muya: Muya, options: IImageEditToolOptions = {}) {
        const name = 'mu-image-selector';
        super(muya, name, Object.assign({}, defaultOptions, options));
        this.options = Object.assign({}, defaultOptions, options) as ResolvedOptions;
        this.container!.appendChild(this._imageSelectorContainer);
        this.floatBox!.classList.add('mu-image-selector-wrapper');
        this.listen();
    }

    /**
     * Listen to image selector events
     * Handles showing/hiding the tool and initializing state from image info
     */
    override listen() {
        super.listen();
        const { eventCenter } = this.muya;
        eventCenter.on('muya-image-selector', ({ block, reference, imageInfo }) => {
            if (this.muya.options?.readOnly) {
                this.hide();
                return;
            }
            if (!reference) {
                this.hide();
                return;
            }

            this._block = block;
            Object.assign(this._state, imageInfo.token.attrs);
            this._replaceVersion++;
            this._replacePending = false;
            this._replaceError = null;

            // Remove file protocol prefix for local file paths to enable autocomplete
            this._normalizeFileProtocol();

            this._imageInfo = imageInfo;
            this.show(reference);
            this._render();

            // Auto focus and select the src input for quick editing
            this._focusSrcInput();
        });
    }

    /**
     * Normalize file protocol in image source
     * Removes file:// or file:/// prefix for local paths
     */
    private _normalizeFileProtocol() {
        const { src } = this._state;
        if (!src || !/^file:\/\//.test(src))
            return;

        const protocolLen = isWin && /^file:\/\/\//.test(src)
            ? FILE_PROTOCOL_WIN_LENGTH
            : FILE_PROTOCOL_LENGTH;

        this._state.src = src.substring(protocolLen);
    }

    /**
     * Focus and select the src input element
     */
    private _focusSrcInput() {
        const input = this.container
            ? query<HTMLInputElement>('input.src', this.container)
            : null;
        if (input) {
            // Force the value — when reopening the tool snabbdom may skip the
            // value prop (the user dirtied the DOM input between renders).
            input.value = this._state.src;
            input.focus();
            input.select();
        }
    }

    /**
     * Handle input change for an editable image field (src / alt / title).
     * @param event - Input event
     * @param type - Which image field the input edits
     */
    private _inputHandler(event: Event, type: keyof IState) {
        if (!isHTMLInputElement(event.target))
            return;
        this._state[type] = event.target.value;
        this._render();
    }

    /**
     * Switch the active tab and re-render.
     * @param tab - Tab to activate
     */
    private _tabClick(tab: 'select' | 'link') {
        this._tab = tab;
        this._render();
    }

    /**
     * Handle keydown on the alt / title inputs — Enter confirms the change.
     * @param event - Keyboard event
     */
    private _handleKeyDown(event: Event) {
        if (!isKeyboardEvent(event))
            return;
        if (event.key === EVENT_KEYS.Enter) {
            event.stopPropagation();
            this._handleConfirm();
        }
    }

    /**
     * Locate the floating image-path picker if it is currently open.
     * Plugins are registered privately on Muya, so we resolve the instance via
     * the shared `ui.shownFloat` registry (the same pattern tableColumnToolbar
     * uses to find the format picker). Returns null when the picker plugin is
     * not registered or not currently shown.
     */
    private _getOpenImagePathPicker(): ImagePathPicker | null {
        for (const tool of this.muya.ui.shownFloat) {
            if (tool instanceof ImagePathPicker && tool.status)
                return tool;
        }
        return null;
    }

    /**
     * Handle keydown on the src input.
     * When the autocomplete picker is open, arrow keys / Tab / Enter drive the
     * picker (navigate + choose) instead of confirming. Otherwise Enter
     * confirms the change.
     * @param event - Keyboard event
     */
    private _handleSrcKeyDown(event: Event) {
        if (!isKeyboardEvent(event))
            return;

        const picker = this._getOpenImagePathPicker();
        if (!picker) {
            if (event.key === EVENT_KEYS.Enter) {
                event.stopPropagation();
                this._handleConfirm();
            }
            return;
        }

        switch (event.key) {
            case EVENT_KEYS.ArrowUp:
                event.preventDefault();
                // Stop the editor's BaseScrollFloat keydown handler (bound on
                // muya.domNode) from also stepping the picker — otherwise the
                // active item advances twice per keypress.
                event.stopPropagation();
                picker.step('previous');
                break;

            case EVENT_KEYS.ArrowDown:
            case EVENT_KEYS.Tab:
                event.preventDefault();
                event.stopPropagation();
                picker.step('next');
                break;

            case EVENT_KEYS.Enter:
                event.preventDefault();
                event.stopPropagation();
                if (picker.activeItem)
                    picker.selectItem(picker.activeItem);
                break;

            default:
                break;
        }
    }

    /**
     * Handle keyup on the src input.
     * Re-queries the `imagePathAutoComplete` hook (debounced via the browser's
     * natural keystroke cadence) and dispatches `muya-image-picker` so the
     * floating picker refreshes its suggestions. Navigation keys are ignored so
     * they don't re-trigger a fetch while the user is moving through the list.
     * @param event - Keyboard event
     */
    private async _handleSrcKeyUp(event: Event) {
        if (!isKeyboardEvent(event) || !this.options.imagePathAutoComplete)
            return;

        const { key } = event;
        if (
            key === EVENT_KEYS.ArrowUp
            || key === EVENT_KEYS.ArrowDown
            || key === EVENT_KEYS.Tab
            || (key === EVENT_KEYS.Enter
                && !this._state.src.endsWith('/')
                && !this._state.src.endsWith('\\'))
        ) {
            return;
        }

        const { eventCenter } = this.muya;
        const value = this._state.src;
        const reference = this.container
            ? query<HTMLInputElement>('input.src', this.container)
            : null;

        // Write the chosen suggestion back into the src input. The new value is
        // the directory portion of the current path plus the chosen basename.
        const cb = (item: IImagePathSuggestion) => {
            if (!reference)
                return;

            const { text } = item;
            // Derive the directory prefix from the CURRENT input value — the
            // user may have kept typing after the suggestions were fetched, so
            // the value captured on keyup can be stale.
            const current = reference.value;
            let basePath = '';
            const pathSep = current.match(/(?:\/|\\)[^/\\]*$/);
            if (pathSep && pathSep[0])
                basePath = current.substring(0, pathSep.index! + 1);

            const newValue = basePath + text;
            const len = newValue.length;
            reference.value = newValue;
            this._state.src = newValue;
            reference.focus();
            reference.setSelectionRange(len, len);
        };

        // Guard against out-of-order resolution: if the user types again before
        // a slower earlier request resolves, drop the stale response.
        const seq = ++this._autoCompleteSeq;
        const list = value
            ? await this.options.imagePathAutoComplete(value)
            : [];
        if (seq !== this._autoCompleteSeq)
            return;
        eventCenter.emit('muya-image-picker', { reference, list, cb });
    }

    /**
     * Confirm and apply image changes
     */
    private _handleConfirm() {
        return this._replaceImageAsync(this._state);
    }

    /**
     * Replace image asynchronously
     * Handles two scenarios:
     * 1. Direct replacement: when src is a URL or no imageAction provided
     * 2. Upload flow: when src is a local path and imageAction is available
     * @param param - Image state object
     * @param param.alt - Image alt text
     * @param param.src - Image source (local path or URL)
     * @param param.title - Image title
     */
    private _replaceImageAsync = async ({ alt, src, title }: IState) => {
        // No source provided, just hide
        if (!src) {
            this.hide();
            return;
        }
        // Editing alt/title must not duplicate an already referenced local
        // asset or silently change its original portable Markdown path.
        if (!this.options.imageAction || URL_REG.test(src) || src === this._imageInfo?.token.attrs.src) {
            this._replaceImageDirect(alt, src, title);
            return;
        }

        // Upload flow: show loading state, upload, then replace
        await this._replaceImageWithUpload(alt, src, title);
    };

    /**
     * Replace image directly without upload
     * Only replaces if values have changed
     */
    private _replaceImageDirect(alt: string, src: string, title: string) {
        const { alt: oldAlt, src: oldSrc, title: oldTitle } = this._imageInfo!.token.attrs;

        // Only update if something changed
        if (alt !== oldAlt || src !== oldSrc || title !== oldTitle) {
            this._block!.replaceImage(this._imageInfo!, { alt, src, title });
        }

        this.hide();
    }

    /**
     * Keep the original Markdown untouched while persisting a replacement.
     * Source-mode handoff and virtual remount may remove the image's DOM;
     * only the original document token, not a transient DOM placeholder,
     * authorizes the final single edit.
     */
    private async _replaceImageWithUpload(alt: string, src: string, title: string) {
        if (this._replacePending)
            return;

        const block = this._block;
        const imageInfo = this._imageInfo;
        if (!block || !imageInfo)
            return;

        const { start, end } = imageInfo.token.range;
        const oldRaw = imageInfo.token.raw;
        const version = this._replaceVersion;
        this._replacePending = true;
        this._replaceError = null;

        try {
            const uploadedSrc = await this.options.imageAction!({ src, title, alt });
            if (
                version !== this._replaceVersion
                || block.text.slice(start, end) !== oldRaw
                || !uploadedSrc
            ) {
                return;
            }

            // Keep the existing local-preview mapping behavior, but never
            // publish it until persistence succeeds and the edit is current.
            const { src: localPath } = getImageSrc(src);
            if (localPath && !/^data:image\//i.test(src) && !URL_REG.test(src)) {
                this.muya.editor.inlineRenderer.renderer.urlMap.set(uploadedSrc, localPath);
            }

            block.replaceImage(imageInfo, { alt, src: uploadedSrc, title });
            this.hide();
        }
        catch (error) {
            if (version === this._replaceVersion) {
                this._replaceError = error instanceof Error
                    ? error.message
                    : String(error);
                this._render();
            }
        }
        finally {
            if (version === this._replaceVersion)
                this._replacePending = false;
        }
    }

    /**
     * Hide the tool and dismiss the autocomplete picker alongside it so a
     * confirm/close never leaves a dangling suggestions dropdown.
     */
    override hide() {
        const picker = this._getOpenImagePathPicker();
        if (picker)
            picker.hide();
        super.hide();
    }

    /**
     * Handle click on the "Choose Image" button in the select tab.
     * Opens the one-shot native file picker and applies the chosen path
     * directly (matching the legacy ImageSelector select-tab behavior).
     */
    private async _handleSelectButtonClick() {
        if (!this.options.imagePathPicker) {
            console.warn('You need to add a imagePathPicker option');
            return;
        }

        const path = await this.options.imagePathPicker();
        const { alt, title } = this._state;
        return this._replaceImageAsync({ alt, title, src: path });
    }

    /**
     * Render the tab header (Select / Embed link).
     */
    private _renderHeader(): VNode {
        const { i18n } = this.muya;
        const tabs: { label: string; value: 'select' | 'link' }[] = [
            {
                label: i18n.t('Select'),
                value: 'select',
            },
            {
                label: i18n.t('Embed link'),
                value: 'link',
            },
        ];

        const children = tabs.map((tab) => {
            const selector = this._tab === tab.value
                ? 'li.active'
                : 'li';
            return h(selector, [
                h(
                    'span',
                    {
                        on: {
                            click: () => this._tabClick(tab.value),
                        },
                    },
                    tab.label,
                ),
            ]);
        });

        return h('ul.header', children);
    }

    /**
     * Render the "Select" tab body: a Choose Image button and a tip.
     */
    private _renderSelectBody(): VNode[] {
        const { i18n } = this.muya;
        return [
            h(
                'button.role-button.select',
                {
                    on: {
                        click: () => this._handleSelectButtonClick(),
                    },
                },
                i18n.t('Choose Image'),
            ),
            h('span.description', i18n.t('Choose image from your computer.')),
        ];
    }

    /**
     * Render the "Embed link" tab body: 3-field vertical form (Src, Alt, Title),
     * live standard Markdown source preview, empty/fallback caption hint, and Cancel/Apply actions.
     */
    private _renderLinkBody(): VNode[] {
        const { i18n, options } = this.muya;
        const { alt, src, title } = this._state;
        const fallbackToAlt = options?.fallbackImageCaptionToAlt === true;

        const srcInput = h('input.src', {
            props: {
                placeholder: i18n.t('Image link or local path'),
                value: src,
            },
            on: {
                input: (event: Event) => this._inputHandler(event, 'src'),
                paste: (event: Event) => this._inputHandler(event, 'src'),
                keydown: (event: Event) => this._handleSrcKeyDown(event),
                keyup: (event: Event) => this._handleSrcKeyUp(event),
            },
        });
        const altInput = h('input.alt', {
            props: {
                placeholder: i18n.t('Alt text'),
                value: alt,
            },
            on: {
                input: (event: Event) => this._inputHandler(event, 'alt'),
                paste: (event: Event) => this._inputHandler(event, 'alt'),
                keydown: (event: Event) => this._handleKeyDown(event),
            },
        });
        const titleInput = h('input.title', {
            props: {
                placeholder: i18n.t('Enter caption (optional, quotes escaped as \\")'),
                value: title,
            },
            on: {
                input: (event: Event) => this._inputHandler(event, 'title'),
                paste: (event: Event) => this._inputHandler(event, 'title'),
                keydown: (event: Event) => this._handleKeyDown(event),
            },
        });

        const renderField = (label: string, hint: string, inputVNode: VNode) =>
            h('div.image-edit-field', [
                h('div.image-edit-field-header', [
                    h('label.image-edit-label', label),
                    h('span.image-edit-field-hint', hint),
                ]),
                inputVNode,
            ]);

        const fields = h('div.image-edit-fields', [
            renderField(
                i18n.t('Image source (Src)'),
                i18n.t('Relative paths or local images supported'),
                srcInput,
            ),
            renderField(
                i18n.t('Alt text (Alt)'),
                i18n.t('For accessibility and fallback when image fails to load'),
                altInput,
            ),
            renderField(
                i18n.t('Image caption (Title)'),
                i18n.t('Shown below standalone images, written as standard Markdown title'),
                titleInput,
            ),
        ]);

        const previewBar = h('div.image-markdown-preview', [
            h('code.image-markdown-preview-code', formatStandardMarkdownImage({ alt, src, title })),
        ]);

        const captionHint = !title
            ? [
                    h(
                        fallbackToAlt
                            ? 'div.image-caption-hint.is-fallback'
                            : 'div.image-caption-hint',
                        fallbackToAlt
                            ? i18n.t('Will fall back to displaying full raw Alt text as caption (punctuation preserved, source unchanged).')
                            : i18n.t('No caption entered; nothing will be shown below standalone images (enable Alt fallback in Preferences → Image).'),
                    ),
                ]
            : [];

        const actions = h('div.image-edit-actions', [
            h(
                'button.role-button.cancel',
                {
                    attrs: { type: 'button' },
                    on: {
                        click: () => this.hide(),
                    },
                },
                i18n.t('Cancel'),
            ),
            h(
                'button.role-button.link.primary',
                {
                    attrs: { type: 'button' },
                    on: {
                        click: () => this._handleConfirm(),
                    },
                },
                i18n.t('Apply'),
            ),
        ]);

        return [
            fields,
            previewBar,
            ...captionHint,
            actions,
        ];
    }

    /**
     * Render the image edit tool UI as a tabbed selector matching the legacy
     * ImageSelector: a header (Select / Embed link) and the active tab body.
     */
    private _render() {
        const { _oldVNode: oldVNode, _imageSelectorContainer: imageSelectorContainer } = this;

        const body = this._tab === 'select'
            ? this._renderSelectBody()
            : this._renderLinkBody();

        const vnode = h('div', [
            this._renderHeader(),
            h('div.image-select-body', body),
            ...(this._replaceError
                ? [
                        h('span.image-action-error', {
                            attrs: { role: 'alert' },
                        }, this._replaceError),
                    ]
                : []),
        ]);

        patch(oldVNode || imageSelectorContainer, vnode);
        this._oldVNode = vnode;
    }
}

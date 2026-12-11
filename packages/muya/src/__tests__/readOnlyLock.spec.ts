// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { Muya } from '../index';

function makeContainer() {
    const el = document.createElement('div');
    document.body.appendChild(el);
    return el;
}

describe('muya readOnly lock & rendered block guards (AC-M1-09)', () => {
    it('toggles options.readOnly, data-readonly, and contenteditable via setReadOnly', () => {
        const container = makeContainer();
        const muya = new Muya(container, { markdown: '# Title\n\nHello' });
        muya.init();

        muya.setReadOnly(true);
        expect(muya.options.readOnly).toBe(true);
        expect(muya.domNode.getAttribute('data-readonly')).toBe('true');
        expect(muya.domNode.getAttribute('contenteditable')).toBe('false');

        muya.setReadOnly(false);
        expect(muya.options.readOnly).toBe(false);
        expect(muya.domNode.hasAttribute('data-readonly')).toBe(false);
        expect(muya.domNode.getAttribute('contenteditable')).toBe('true');

        muya.destroy();
        container.remove();
    });

    it('blocks Parent.active = true on rendered blocks when readOnly and emits readonly-blocked', () => {
        const container = makeContainer();
        const muya = new Muya(container, {
            markdown: '```mermaid\ngraph TD\n  A-->B\n```\n\n$$\nx^2\n$$',
        });
        muya.init();

        const blocked = vi.fn();
        muya.eventCenter.on('readonly-blocked', blocked);

        const diagram = muya.editor.scrollPage?.children.head;
        expect(diagram?.blockName).toBe('diagram');

        // Enter edit mode first, then lock read-only — must force-close active state.
        if (diagram && 'active' in diagram) {
            (diagram as { active: boolean }).active = true;
            expect((diagram as { active: boolean }).active).toBe(true);
        }

        muya.setReadOnly(true);
        if (diagram && 'active' in diagram) {
            expect((diagram as { active: boolean }).active).toBe(false);
            (diagram as { active: boolean }).active = true;
            expect((diagram as { active: boolean }).active).toBe(false);
        }

        expect(blocked).toHaveBeenCalled();

        muya.destroy();
        container.remove();
    });

    it('blocks diagramPreview and mathPreview clickHandler from entering source mode while allowing error retry', () => {
        const container = makeContainer();
        const muya = new Muya(container, {
            markdown: '```mermaid\ngraph TD\n  A-->B\n```\n\n$$\nx^2\n$$',
        });
        muya.init();
        muya.setReadOnly(true);

        const blocked = vi.fn();
        muya.eventCenter.on('readonly-blocked', blocked);

        const diagram = muya.editor.scrollPage?.children.head as unknown as {
            attachments?: { head?: { clickHandler: (e: Event) => void; showSource: () => void; _renderImmediately: () => Promise<void> } };
        };
        const diagramPreview = diagram?.attachments?.head;
        expect(diagramPreview).toBeTruthy();

        const showSourceSpy = vi.spyOn(diagramPreview!, 'showSource');
        diagramPreview!.clickHandler(new MouseEvent('click'));
        expect(showSourceSpy).not.toHaveBeenCalled();
        expect(blocked).toHaveBeenCalledTimes(1);

        // Retry button inside error state remains allowed
        const retryBtn = document.createElement('button');
        retryBtn.className = 'mu-diagram-error-retry';
        const retryEvent = new MouseEvent('click');
        Object.defineProperty(retryEvent, 'target', { value: retryBtn });
        const retrySpy = vi.spyOn(diagramPreview!, '_renderImmediately').mockResolvedValue(undefined);
        diagramPreview!.clickHandler(retryEvent);
        expect(retrySpy).toHaveBeenCalledTimes(1);

        // Math preview clickHandler is also blocked
        const mathBlock = muya.editor.scrollPage?.children.tail as unknown as {
            attachments?: { head?: { clickHandler: (e: Event) => void } };
        };
        const mathPreview = mathBlock?.attachments?.head;
        expect(mathPreview).toBeTruthy();
        mathPreview!.clickHandler(new MouseEvent('click'));
        expect(blocked).toHaveBeenCalledTimes(2);

        muya.destroy();
        container.remove();
    });

    it('allows replaceContent (external hot reload) while readOnly is enabled', () => {
        const container = makeContainer();
        const muya = new Muya(container, { markdown: '# Before\n\nOld' });
        muya.init();
        muya.setReadOnly(true);

        muya.replaceContent('# After\n\nNew from AI');
        expect(muya.getMarkdown()).toContain('New from AI');
        expect(muya.options.readOnly).toBe(true);

        muya.destroy();
        container.remove();
    });

    it('recursively closes nested rendered blocks, clears activeContentBlock, hides all uiPlugins, and guards mutation commands', () => {
        const container = makeContainer();
        const muya = new Muya(container, {
            markdown: '- item\n\n  ```mermaid\n  graph TD\n    A-->B\n  ```',
        });
        muya.init();

        const list = muya.editor.scrollPage?.children.head as unknown as {
            children?: { head?: { children?: { tail?: { active: boolean; blockName: string } } } };
        };
        const nestedDiagram = list?.children?.head?.children?.tail;
        expect(nestedDiagram?.blockName).toBe('diagram');
        if (nestedDiagram) {
            nestedDiagram.active = true;
            expect(nestedDiagram.active).toBe(true);
        }

        const pluginHide = vi.fn();
        (muya as unknown as { _uiPlugins: Record<string, { hide: () => void }> })._uiPlugins.customFloat = {
            hide: pluginHide,
        };

        muya.setReadOnly(true);
        expect(nestedDiagram?.active).toBe(false);
        expect(muya.editor.activeContentBlock).toBeNull();
        expect(pluginHide).toHaveBeenCalledTimes(1);

        const blocked = vi.fn();
        muya.eventCenter.on('readonly-blocked', blocked);
        const beforeMarkdown = muya.getMarkdown();

        muya.undo();
        muya.redo();
        muya.format('strong');
        muya.insertImage({ src: 'a.png', alt: 'a' });
        muya.updateParagraph('heading 1');

        expect(blocked).toHaveBeenCalledTimes(5);
        expect(muya.getMarkdown()).toBe(beforeMarkdown);

        muya.destroy();
        container.remove();
    });
});

// @vitest-environment happy-dom

import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Muya } from '../../muya';
import { FloatToolRegistry } from '../floatRegistry';

const hosts: HTMLElement[] = [];

beforeEach(() => {
    window.MUYA_VERSION = 'test';
});

afterEach(() => {
    while (hosts.length) {
        hosts.pop()!.remove();
    }
});

describe('floatToolRegistry (Seam 2) & rxjs removal', () => {
    it('isolates float tool instances per Muya instance and destroys cleanly', () => {
        const r1 = new FloatToolRegistry();
        const r2 = new FloatToolRegistry();
        const hide1 = vi.fn();
        const destroy1 = vi.fn();
        const hide2 = vi.fn();
        const destroy2 = vi.fn();

        r1.mount('toolA', { hide: hide1, destroy: destroy1 });
        r2.mount('toolA', { hide: hide2, destroy: destroy2 });

        expect(r1.get('toolA')).not.toBe(r2.get('toolA'));
        r1.hideAll();
        expect(hide1).toHaveBeenCalledTimes(1);
        expect(hide2).not.toHaveBeenCalled();

        r1.destroyAll();
        expect(destroy1).toHaveBeenCalledTimes(1);
        expect(destroy2).not.toHaveBeenCalled();
        expect(r1.has('toolA')).toBe(false);
        expect(r2.has('toolA')).toBe(true);
    });

    it('cleans up instance floatTools on muya.destroy()', () => {
        const host1 = document.createElement('div');
        const host2 = document.createElement('div');
        document.body.append(host1, host2);
        hosts.push(host1, host2);

        const m1 = new Muya(host1, { markdown: '# One' });
        const m2 = new Muya(host2, { markdown: '# Two' });
        m1.init();
        m2.init();

        const spyDestroy = vi.fn();
        m1.floatTools.mount('custom-float', {
            hide: vi.fn(),
            destroy: spyDestroy,
        });
        expect(m2.floatTools.has('custom-float')).toBe(false);

        m1.destroy();
        expect(spyDestroy).toHaveBeenCalledTimes(1);
        expect(m1.floatTools.listNames()).toEqual([]);

        m2.destroy();
    });

    it('has zero rxjs references left in packages/muya/package.json and src/', () => {
        const muyaRoot = path.resolve(import.meta.dirname, '../../..');
        const pkgJson = JSON.parse(fs.readFileSync(path.join(muyaRoot, 'package.json'), 'utf8'));
        expect(pkgJson.dependencies?.rxjs).toBeUndefined();
        expect(pkgJson.devDependencies?.rxjs).toBeUndefined();

        const stack = [
            path.join(muyaRoot, 'src'),
        ];
        while (stack.length > 0) {
            const dir = stack.pop()!;
            for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
                const full = path.join(dir, entry.name);
                if (entry.isDirectory()) {
                    stack.push(full);
                }
                else if (entry.isFile() && /\.(?:ts|js)$/.test(entry.name)) {
                    const content = fs.readFileSync(full, 'utf8');
                    expect(content).not.toMatch(/from\s+['"]rxjs['"]/);
                }
            }
        }
    });
});

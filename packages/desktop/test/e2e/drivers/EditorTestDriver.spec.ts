import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  SEMANTIC_SELECTORS,
  findPrivateMuSelectors,
  parseVirtualWindowAttr,
  validateSemanticContractProbe,
} from './EditorTestDriver.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));

describe('EditorTestDriver semantic contract', () => {
  it('contains zero private .mu-* selectors inside EditorTestDriver.ts', () => {
    const src = readFileSync(join(__dirname, 'EditorTestDriver.ts'), 'utf8');
    // Strip comment lines before checking selector literals
    const codeOnly = src
      .split('\n')
      .filter((line) => !line.trim().startsWith('*') && !line.trim().startsWith('//'))
      .join('\n');
    const hits = findPrivateMuSelectors(codeOnly);
    assert.deepEqual(hits, [], `Found forbidden .mu-* selectors: ${hits.join(', ')}`);
  });

  it('builds contract-compliant semantic selectors', () => {
    assert.equal(SEMANTIC_SELECTORS.editorRoot, '[data-inkiva-editor-root="true"]');
    assert.equal(
      SEMANTIC_SELECTORS.editorRootByKernel('inkivaya'),
      '[data-inkiva-editor-root="true"][data-inkiva-kernel="inkivaya"]',
    );
    assert.equal(SEMANTIC_SELECTORS.blockByKind('table'), '[data-block-kind="table"]');
    assert.equal(
      SEMANTIC_SELECTORS.headingByLevel(2),
      '[data-block-kind="heading"][data-heading-level="2"]',
    );
    assert.equal(SEMANTIC_SELECTORS.blockByIndex(42), '[data-block-index="42"]');
  });

  it('parses data-virtual-window strictly and fails closed on bad values', () => {
    assert.deepEqual(parseVirtualWindowAttr('mounted=24,total=1580'), {
      mounted: 24,
      total: 1580,
      mountedRatio: 24 / 1580,
    });
    assert.equal(parseVirtualWindowAttr('24/1580'), null);
    assert.equal(parseVirtualWindowAttr(null), null);
  });

  it('validates semantic DOM contract probes accurately', () => {
    const good = validateSemanticContractProbe({
      hasEditorRoot: true,
      kernel: 'inkivaya',
      blockCount: 25,
      blocksWithKind: 25,
      blocksWithIndex: 25,
      virtualWindowAttr: 'mounted=25,total=2000',
      composingAttr: 'false',
    });
    assert.equal(good.ok, true);

    const bad = validateSemanticContractProbe({
      hasEditorRoot: false,
      kernel: 'legacy',
      blockCount: 10,
      blocksWithKind: 4,
      blocksWithIndex: 10,
      virtualWindowAttr: '',
      composingAttr: null,
    });
    assert.equal(bad.ok, false);
    assert.ok(bad.errors.length >= 4);
  });
});

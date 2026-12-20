import { expect } from '@playwright/test'
import type { Locator, Page } from 'playwright'
import { KERNEL_SELECTORS } from './kernelSelectors'

export const VIRTUAL_ROOT_SELECTOR =
  '.mu-container[data-virtualization-enabled="true"], [data-inkiva-kernel="inkivaya"][data-virtualization-enabled="true"]'

export const MOUNTED_VIRTUAL_BLOCKS_SELECTOR =
  '.mu-container > .mu-virtual-segment > :not(.mu-virtual-render-placeholder), ' +
  '.mu-container > :not(.mu-virtual-segment):not(.mu-virtual-render-placeholder), ' +
  '[data-inkiva-kernel="inkivaya"] [data-block-index]'

export const VIRTUAL_PARAGRAPH_SELECTOR = KERNEL_SELECTORS.paragraphText
export const VIRTUAL_HEADING_SELECTOR = KERNEL_SELECTORS.heading

export interface VirtualizationSnapshot {
  enabled: boolean
  totalBlocks: number
  mountedBlocks: number
  materializedBlocks: number
  windowStart: number
  windowEnd: number
  domChildren: number
}

export const virtualRoot = (page: Page): Locator =>
  page.locator(VIRTUAL_ROOT_SELECTOR).first()

export const mountedBlocks = (page: Page): Locator =>
  page.locator(MOUNTED_VIRTUAL_BLOCKS_SELECTOR)

export const readVirtualSnapshot = async(page: Page): Promise<VirtualizationSnapshot> =>
  await page.evaluate((selector) => {
    const root = document.querySelector<HTMLElement>(selector)
    if (!root) {
      return {
        enabled: false,
        totalBlocks: 0,
        mountedBlocks: 0,
        materializedBlocks: 0,
        windowStart: 0,
        windowEnd: 0,
        domChildren: 0
      }
    }
    const isInkivaya = root.getAttribute('data-inkiva-kernel') === 'inkivaya'
    const domChildren = isInkivaya
      ? root.querySelectorAll('[data-block-index]').length
      : root.querySelectorAll(
        ':scope > .mu-virtual-segment > :not(.mu-virtual-render-placeholder), :scope > :not(.mu-virtual-segment):not(.mu-virtual-render-placeholder)'
      ).length
    return {
      enabled: root.dataset.virtualizationEnabled === 'true',
      totalBlocks: Number(root.dataset.virtualTotalBlocks ?? 0),
      mountedBlocks: Number(root.dataset.virtualMountedBlocks ?? 0),
      materializedBlocks: Number(root.dataset.virtualMaterializedBlocks ?? 0),
      windowStart: Number(root.dataset.virtualWindowStart ?? 0),
      windowEnd: Number(root.dataset.virtualWindowEnd ?? 0),
      domChildren
    }
  }, VIRTUAL_ROOT_SELECTOR)

export const expectBoundedVirtualization = async(page: Page): Promise<VirtualizationSnapshot> => {
  await expect.poll(async() => (await readVirtualSnapshot(page)).enabled, { timeout: 10000 }).toBe(true)
  const snapshot = await readVirtualSnapshot(page)
  expect(snapshot.enabled).toBe(true)
  expect(snapshot.totalBlocks).toBeGreaterThan(200)
  expect(snapshot.mountedBlocks).toBeGreaterThan(0)
  expect(snapshot.mountedBlocks).toBeLessThan(snapshot.totalBlocks / 2)
  return snapshot
}

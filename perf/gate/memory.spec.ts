import assert from 'node:assert/strict'
import test from 'node:test'

import {
  createMemoryLeakCyclePlan,
  evaluateMemoryLeakSeries,
  parseColdTabBytesPerTab
} from './memory.js'

const stableSamples = (): number[] =>
  Array.from({ length: 200 }, (_, index) => 100_000 + (index % 2) * 20)

test('memory leak evaluation requires a complete 200-cycle series', () => {
  assert.throws(() => evaluateMemoryLeakSeries(stableSamples().slice(0, 199)), /200 samples/)
})

test('stable post-GC heap samples pass both the 50 and 200 cycle checks', () => {
  const result = evaluateMemoryLeakSeries(stableSamples())

  assert.equal(result.growth50Ratio !== undefined, true)
  assert.equal(result.linearGrowth50, false)
  assert.equal(result.linearGrowth200, false)
})

test('sustained heap growth is visible in both leak windows', () => {
  const result = evaluateMemoryLeakSeries(
    Array.from({ length: 200 }, (_, index) => 100_000 + index * 1_000)
  )

  assert.equal(result.linearGrowth50, true)
  assert.equal(result.linearGrowth200, true)
})

test('memory leak evaluation rejects invalid samples and invalid window contracts', () => {
  assert.throws(() => evaluateMemoryLeakSeries([100, Number.NaN]), /finite non-negative/)
  assert.throws(
    () => evaluateMemoryLeakSeries(stableSamples(), { shortWindowSize: 1 }),
    /window sizes/
  )
  assert.throws(
    () => evaluateMemoryLeakSeries(stableSamples(), { shortWindowSize: 60, longWindowSize: 50 }),
    /window sizes/
  )
})

test('memory cycle planning keeps warmup separate from measured samples', () => {
  assert.deepEqual(
    createMemoryLeakCyclePlan({
      longWindowSize: 20,
      cycleCount: 39,
      warmupCycleCount: 20
    }),
    {
      warmupCycleCount: 20,
      measuredCycleCount: 39,
      totalCycleCount: 59
    }
  )
})

test('memory cycle planning rejects invalid warmup and measurement counts', () => {
  assert.throws(
    () => createMemoryLeakCyclePlan({ longWindowSize: 20, cycleCount: 19 }),
    /cover the evaluation window/
  )
  assert.throws(
    () => createMemoryLeakCyclePlan({ longWindowSize: 20, cycleCount: 20, warmupCycleCount: -1 }),
    /warmup cycle count/
  )
})

test('parseColdTabBytesPerTab converts aggregate cold-tab bytes to a rounded per-tab value', () => {
  assert.equal(parseColdTabBytesPerTab('217840', 7), 31120)
  assert.equal(parseColdTabBytesPerTab('100', 7), 14)
  assert.equal(parseColdTabBytesPerTab('31120', 1), 31120)
})

test('parseColdTabBytesPerTab fails closed for missing, non-finite, or non-positive values', () => {
  for (const invalid of [null, undefined, '', '   ', 'NaN', 'Infinity', '-5', '0', 'abc']) {
    assert.throws(
      () => parseColdTabBytesPerTab(invalid, 7),
      /data-inkiva-cold-tab-bytes/,
      `should reject ${String(invalid)}`
    )
  }
  assert.throws(() => parseColdTabBytesPerTab('1000', 0), /coldTabCount/)
  assert.throws(() => parseColdTabBytesPerTab('1000', -1), /coldTabCount/)
  assert.throws(() => parseColdTabBytesPerTab('1000', 2.5), /coldTabCount/)
})

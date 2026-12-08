import { test } from '@playwright/test'
import {
  LONG_REPORT,
  MEDIUM_REPORT,
  runFooterReservationScenario,
  type Scenario
} from './footerReservationHelpers'

const BORDER_SCENARIOS: Scenario[] = [
  {
    name: 'f12-3col',
    markdown: LONG_REPORT,
    footerType: 2,
    mainText: '内部资料',
    left: '内部资料',
    right: '第 1 页',
    expectFooter: true,
    expectBorder: false
  },
  {
    name: 'f20-3col',
    markdown: LONG_REPORT,
    footerType: 2,
    mainText: '内部资料',
    left: '内部资料',
    right: '第 1 页',
    fontPx: 20,
    expectFooter: true
  },
  {
    name: 'single-short-academic-border',
    markdown: LONG_REPORT,
    footerType: 1,
    mainText: '内部资料',
    theme: 'academic',
    expectFooter: true,
    expectBorder: true
  },
  {
    name: 'three-col-left-only-border',
    markdown: MEDIUM_REPORT,
    footerType: 2,
    mainText: '',
    left: '左栏唯一 LEFT-ONLY-FOOTER',
    right: '',
    headerFooterStyled: true,
    expectFooter: true,
    expectBorder: true
  },
  {
    name: 'margin0-f12',
    markdown: LONG_REPORT,
    footerType: 1,
    mainText: '内部资料',
    marginBottomMm: 0,
    headerFooterStyled: true,
    expectFooter: true,
    expectBorder: true
  }
]

test.describe.configure({ timeout: 600000 })

for (const scenario of BORDER_SCENARIOS) {
  test('footer reservation: ' + scenario.name, async() => {
    await runFooterReservationScenario(scenario)
  })
}

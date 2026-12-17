import { beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import staticPreferences from '../../../static/preference.json'
import preferenceSchema from '../../../src/main/preferences/schema.json'
import { usePreferencesStore } from '@/store/preferences'

const defaultEntries = preferenceSchema as Record<string, { default?: unknown }>

describe('private build first-run defaults', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('keeps the static preference file, schema and renderer store aligned', () => {
    const preferences = usePreferencesStore()

    for (const [key, value] of Object.entries({
      autoSave: true,
      autoReloadOnExternalChange: true,
      openFilesReadOnlyByDefault: false,
      editorBottomOverscroll: false,
      editorAutoNumberingHeadings: false,
      language: 'zh-CN',
      shortcutStyle: 'typora',
      fontSize: 18,
      lineHeight: 1.7,
      paragraphSpacing: 0.75,
      editorFontFamily: 'Georgia',
      editorLineWidth: '80%',
      trimUnnecessaryCodeBlockEmptyLines: false,
      sideBarVisibility: true,
      tabBarVisibility: true
    })) {
      expect(staticPreferences[key as keyof typeof staticPreferences]).toBe(value)
      expect(defaultEntries[key]?.default).toBe(value)
      expect(preferences[key as keyof typeof preferences]).toBe(value)
    }
  })

  // BL-059 removed the former `'780px' → '80%'` normalization: with the
  // edge-drag width control, whole-`px` values are first-class and every legal
  // value must survive hydration/persistence verbatim (no silent rewrites).
  it('preserves a stored pixel editorLineWidth verbatim without legacy migration', () => {
    const preferences = usePreferencesStore()

    preferences.SET_USER_PREFERENCE({ editorLineWidth: '780px' })

    expect(preferences.editorLineWidth).toBe('780px')
  })

  it('preserves an explicit true trimUnnecessaryCodeBlockEmptyLines from existing users without migration', () => {
    const preferences = usePreferencesStore()
    expect(preferences.trimUnnecessaryCodeBlockEmptyLines).toBe(false)

    preferences.SET_USER_PREFERENCE({ trimUnnecessaryCodeBlockEmptyLines: true })

    expect(preferences.trimUnnecessaryCodeBlockEmptyLines).toBe(true)
  })
})

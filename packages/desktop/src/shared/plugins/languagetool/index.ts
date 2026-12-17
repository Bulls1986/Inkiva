export {
  LANGUAGETOOL_DEFAULT_DEBOUNCE_MS,
  LANGUAGETOOL_DEFAULT_ENDPOINT,
  LANGUAGETOOL_DEFAULT_LANGUAGE,
  LANGUAGETOOL_MAX_REPLACEMENTS,
  LANGUAGETOOL_PLUGIN_ID,
  LANGUAGETOOL_SERVICE_NAME
} from '@shared/types/languagetool'
export {
  LanguagetoolService,
  languagetoolPlugin,
  type LanguagetoolPluginConfig
} from './plugin'
export {
  applyDiagnosticReplacement,
  extractParagraphSegments,
  mapMatchesToDiagnostics,
  prepareLanguageToolDocument,
  type ParagraphSegment,
  type PreparedLanguageToolDocument
} from './markdownStripper'

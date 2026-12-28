import { ASSETS_RENAME_CHANNELS } from '@shared/types/assetsRename'
import { BATCH_EXPORT_CHANNELS } from '@shared/types/batchExport'
import { BATCH_REPLACE_CHANNELS } from '@shared/types/batchReplace'
import { BOOK_EXPORT_CHANNELS } from '@shared/types/bookExport'
import { CITATION_CHANNELS } from '@shared/types/citation'
import { CODE_RUN_CHANNELS } from '@shared/types/codeRun'
import { DIAGRAM_CLI_CHANNELS } from '@shared/types/diagramCli'
import { DOCUMENT_EXPORT_CHANNELS } from '@shared/types/documentExport'
import { DOCUMENT_INTELLIGENCE_CHANNELS } from '@shared/types/documentIntelligence'
import { EMBED_CHANNELS } from '@shared/types/embed'
import { ENCRYPTION_CHANNELS } from '@shared/types/encryption'
import { GIT_CHANNELS } from '@shared/types/git'
import { HTML_EXPORT_CHANNELS } from '@shared/types/htmlExport'
import { IMAGE_LOCALIZE_CHANNELS } from '@shared/types/imageLocalize'
import { IMAGE_ASSETS_CHANNELS } from '@shared/types/imageAssets'
import { INLINE_REVIEW_CHANNELS } from '@shared/types/inlineReview'
import { LANGUAGETOOL_CHANNELS } from '@shared/types/languagetool'
import { LIGHTBOX_REDACT_CHANNELS } from '@shared/types/lightboxRedact'
import { LINK_REFACTOR_CHANNELS } from '@shared/types/linkRefactor'
import { LIVE_LINKS_CHANNELS } from '@shared/types/liveLinks'
import { MEDIA_DIMENSION_CHANNELS } from '@shared/types/mediaDimension'
import { NATIVE_OCR_CHANNELS } from '@shared/types/nativeOcr'
import { ORPHAN_IMAGES_CHANNELS } from '@shared/types/orphanImages'
import { OUTLINE_STUDIO_CHANNELS } from '@shared/types/outlineStudio'
import { PDF_PREVIEW_CHANNELS } from '@shared/types/pdfPreview'
import { PREFLIGHT_CHANNELS } from '@shared/types/preflight'
import { PREFLIGHT_EXT_CHANNELS } from '@shared/types/preflightExt'
import { PUBLISH_COPY_CHANNELS } from '@shared/types/publishCopy'
import { REVIEW_ANNOTATION_CHANNELS } from '@shared/types/reviewAnnotation'
import { TAGS_TASKS_CHANNELS } from '@shared/types/tagsTasks'
import { TEXTBUNDLE_CHANNELS } from '@shared/types/textBundle'
import { TYPST_EXPORT_CHANNELS } from '@shared/types/typstExport'
import { WEB_CLIPPER_CHANNELS } from '@shared/types/webClipper'
import { WORD_GOAL_CHANNELS } from '@shared/types/wordGoal'
import { WORKSPACE_EXT_CHANNELS } from '@shared/types/workspaceExt'
import { WORKSPACE_INDEX_CHANNELS } from '@shared/types/workspaceIndex'

/**
 * Complete manifest of `ipcMain.handle` channels registered at startup by the
 * 43 deferred IPC modules (excludes `authorship`, which stays in core because
 * `AUTHORSHIP_CHANNELS.saveSync` uses synchronous `ipcRenderer.sendSync`).
 *
 * Pure constant references only — zero heavy runtime imports.
 */
export const DEFERRED_HANDLE_CHANNELS: readonly string[] = [
  // ripgrep
  'mt::rg::start',
  // uploader
  'mt::uploader::upload',
  'mt::uploader::test-picgo-app',
  'mt::uploader::test-piclist',
  'mt::uploader::test-custom-cli',
  'mt::uploader::check-piclist',
  'mt::uploader::pick-picgo-app',
  'mt::uploader::pick-executable',
  // fonts
  'mt::fonts::list',
  // shell
  'mt::shell::open-external',
  'mt::shell::open-path',
  'mt::clipboard::read-text',
  'mt::clipboard::guess-file-path',
  // documentIntelligence
  DOCUMENT_INTELLIGENCE_CHANNELS.indexWorkspace,
  DOCUMENT_INTELLIGENCE_CHANNELS.refreshWorkspaceFile,
  DOCUMENT_INTELLIGENCE_CHANNELS.indexDocument,
  DOCUMENT_INTELLIGENCE_CHANNELS.removeDocument,
  DOCUMENT_INTELLIGENCE_CHANNELS.getBacklinks,
  DOCUMENT_INTELLIGENCE_CHANNELS.getBrokenMarkdownLinks,
  DOCUMENT_INTELLIGENCE_CHANNELS.getLinkCandidates,
  DOCUMENT_INTELLIGENCE_CHANNELS.searchWorkspaceLinkCandidates,
  DOCUMENT_INTELLIGENCE_CHANNELS.prepareRenameRepair,
  DOCUMENT_INTELLIGENCE_CHANNELS.applyRenameRepair,
  DOCUMENT_INTELLIGENCE_CHANNELS.createSnapshot,
  DOCUMENT_INTELLIGENCE_CHANNELS.listSnapshots,
  DOCUMENT_INTELLIGENCE_CHANNELS.getSnapshot,
  DOCUMENT_INTELLIGENCE_CHANNELS.deleteSnapshot,
  DOCUMENT_INTELLIGENCE_CHANNELS.renameSnapshot,
  DOCUMENT_INTELLIGENCE_CHANNELS.restoreSnapshot,
  DOCUMENT_INTELLIGENCE_CHANNELS.moveHistoryPath,
  DOCUMENT_INTELLIGENCE_CHANNELS.pruneHistory,
  // reviewAnnotation
  REVIEW_ANNOTATION_CHANNELS.load,
  REVIEW_ANNOTATION_CHANNELS.save,
  REVIEW_ANNOTATION_CHANNELS.reanchor,
  REVIEW_ANNOTATION_CHANNELS.clear,
  REVIEW_ANNOTATION_CHANNELS.buildPrompt,
  // pdfPreview
  PDF_PREVIEW_CHANNELS.prepareSave,
  PDF_PREVIEW_CHANNELS.commitSave,
  PDF_PREVIEW_CHANNELS.generate,
  PDF_PREVIEW_CHANNELS.read,
  PDF_PREVIEW_CHANNELS.save,
  PDF_PREVIEW_CHANNELS.resolveImageDimensions,
  // orphanImages
  ORPHAN_IMAGES_CHANNELS.scan,
  ORPHAN_IMAGES_CHANNELS.trash,
  // assetsRename
  ASSETS_RENAME_CHANNELS.inspect,
  ASSETS_RENAME_CHANNELS.execute,
  // batchReplace
  BATCH_REPLACE_CHANNELS.validatePattern,
  BATCH_REPLACE_CHANNELS.preview,
  BATCH_REPLACE_CHANNELS.apply,
  BATCH_REPLACE_CHANNELS.cancel,
  // htmlExport
  HTML_EXPORT_CHANNELS.inspect,
  // batchExport
  BATCH_EXPORT_CHANNELS.scan,
  BATCH_EXPORT_CHANNELS.pickFolder,
  BATCH_EXPORT_CHANNELS.pickOutputDir,
  BATCH_EXPORT_CHANNELS.openOutputDir,
  BATCH_EXPORT_CHANNELS.start,
  BATCH_EXPORT_CHANNELS.cancel,
  // cli
  'mt::cli::get-status',
  'mt::cli::install',
  'mt::cli::uninstall',
  // cssSnippets
  'mt::css-snippets::list',
  'mt::css-snippets::save',
  'mt::css-snippets::toggle',
  'mt::css-snippets::delete',
  'mt::css-snippets::open-dir',
  'mt::css-snippets::open-file',
  'mt::css-snippets::import-typora',
  // imageExport
  'mt::estimate-long-png',
  'mt::export-long-png',
  // documentExport
  DOCUMENT_EXPORT_CHANNELS.checkPandoc,
  DOCUMENT_EXPORT_CHANNELS.run,
  // textBundle
  TEXTBUNDLE_CHANNELS.pickAndImport,
  TEXTBUNDLE_CHANNELS.importPath,
  // imageLocalize
  IMAGE_LOCALIZE_CHANNELS.localizeRemote,
  IMAGE_LOCALIZE_CHANNELS.readLocalForBase64,
  IMAGE_LOCALIZE_CHANNELS.extractBase64,
  // imageAssets
  IMAGE_ASSETS_CHANNELS.saveToTemp,
  IMAGE_ASSETS_CHANNELS.migrateTemp,
  IMAGE_ASSETS_CHANNELS.cleanupTemp,
  IMAGE_ASSETS_CHANNELS.cleanupStaleTemp,
  IMAGE_ASSETS_CHANNELS.deleteCreatedCopy,
  IMAGE_ASSETS_CHANNELS.checkTargetExists,
  IMAGE_ASSETS_CHANNELS.pickFolder,
  IMAGE_ASSETS_CHANNELS.scanFolderMatches,
  IMAGE_ASSETS_CHANNELS.copyMatchedImage,
  IMAGE_ASSETS_CHANNELS.checkMissingLocal,
  // templates
  'mt::templates::list',
  'mt::templates::read',
  'mt::templates::open-dir',
  // citation
  CITATION_CHANNELS.loadLibrary,
  CITATION_CHANNELS.unwatch,
  CITATION_CHANNELS.pickFile,
  CITATION_CHANNELS.openDoi,
  // tagsTasks
  TAGS_TASKS_CHANNELS.scan,
  TAGS_TASKS_CHANNELS.toggleTask,
  // git
  GIT_CHANNELS.probeRepo,
  GIT_CHANNELS.getStatus,
  GIT_CHANNELS.showHead,
  GIT_CHANNELS.invalidateCache,
  // bookExport
  BOOK_EXPORT_CHANNELS.scan,
  BOOK_EXPORT_CHANNELS.pickFolder,
  BOOK_EXPORT_CHANNELS.pickFiles,
  BOOK_EXPORT_CHANNELS.pickSaveTarget,
  BOOK_EXPORT_CHANNELS.start,
  BOOK_EXPORT_CHANNELS.cancel,
  BOOK_EXPORT_CHANNELS.showItemInFolder,
  // preflight
  PREFLIGHT_CHANNELS.checkLocalTargets,
  PREFLIGHT_CHANNELS.loadGlossary,
  // webClipper
  WEB_CLIPPER_CHANNELS.clip,
  // linkRefactor
  LINK_REFACTOR_CHANNELS.inspect,
  LINK_REFACTOR_CHANNELS.apply,
  // wordGoal
  WORD_GOAL_CHANNELS.load,
  WORD_GOAL_CHANNELS.save,
  WORD_GOAL_CHANNELS.clear,
  // diagramCli
  DIAGRAM_CLI_CHANNELS.probe,
  DIAGRAM_CLI_CHANNELS.render,
  // languagetool
  LANGUAGETOOL_CHANNELS.checkText,
  LANGUAGETOOL_CHANNELS.testConnection,
  // embed
  EMBED_CHANNELS.resolve,
  // typstExport
  TYPST_EXPORT_CHANNELS.probe,
  TYPST_EXPORT_CHANNELS.exportPdf,
  // encryption
  ENCRYPTION_CHANNELS.encrypt,
  ENCRYPTION_CHANNELS.unlock,
  ENCRYPTION_CHANNELS.changePassword,
  ENCRYPTION_CHANNELS.removeEncryption,
  ENCRYPTION_CHANNELS.lock,
  // publishCopy
  PUBLISH_COPY_CHANNELS.writeRichClipboard,
  PUBLISH_COPY_CHANNELS.saveDraftToken,
  PUBLISH_COPY_CHANNELS.clearDraftToken,
  PUBLISH_COPY_CHANNELS.getDraftTokenStatus,
  PUBLISH_COPY_CHANNELS.pushDraft,
  // lightboxRedact
  LIGHTBOX_REDACT_CHANNELS.overwrite,
  LIGHTBOX_REDACT_CHANNELS.revert,
  LIGHTBOX_REDACT_CHANNELS.clearTab,
  // codeRun
  CODE_RUN_CHANNELS.probe,
  CODE_RUN_CHANNELS.execute,
  CODE_RUN_CHANNELS.abort,
  // liveLinks
  LIVE_LINKS_CHANNELS.readTarget,
  // workspaceIndex
  WORKSPACE_INDEX_CHANNELS.scanWorkspace,
  WORKSPACE_INDEX_CHANNELS.updateFrontmatter,
  WORKSPACE_INDEX_CHANNELS.listStarredViews,
  WORKSPACE_INDEX_CHANNELS.saveStarredView,
  WORKSPACE_INDEX_CHANNELS.deleteStarredView,
  // workspaceExt
  WORKSPACE_EXT_CHANNELS.batchUpdateFrontmatter,
  WORKSPACE_EXT_CHANNELS.exportMocPage,
  WORKSPACE_EXT_CHANNELS.createTodayNote,
  WORKSPACE_EXT_CHANNELS.exportPortableBundle,
  WORKSPACE_EXT_CHANNELS.listCanvasFiles,
  WORKSPACE_EXT_CHANNELS.readCanvasFile,
  WORKSPACE_EXT_CHANNELS.writeCanvasFile,
  WORKSPACE_EXT_CHANNELS.previewBatchRefactor,
  WORKSPACE_EXT_CHANNELS.executeBatchRefactor,
  WORKSPACE_EXT_CHANNELS.rollbackBatchRefactor,
  WORKSPACE_EXT_CHANNELS.listRecentWorkspaces,
  WORKSPACE_EXT_CHANNELS.recordWorkspaceMemory,
  WORKSPACE_EXT_CHANNELS.loadWorkspaceMemory,
  WORKSPACE_EXT_CHANNELS.removeWorkspaceMemory,
  // nativeOcr
  NATIVE_OCR_CHANNELS.recognizeImage,
  NATIVE_OCR_CHANNELS.checkCapability,
  // preflightExt
  PREFLIGHT_EXT_CHANNELS.convertClipboardHtml,
  PREFLIGHT_EXT_CHANNELS.importNotebook,
  PREFLIGHT_EXT_CHANNELS.stripImageExif,
  PREFLIGHT_EXT_CHANNELS.createCleanCopy,
  PREFLIGHT_EXT_CHANNELS.loadProjectRules,
  PREFLIGHT_EXT_CHANNELS.listTrustedHookDirs,
  PREFLIGHT_EXT_CHANNELS.trustHookDir,
  PREFLIGHT_EXT_CHANNELS.revokeHookDir,
  PREFLIGHT_EXT_CHANNELS.runLocalHook,
  // outlineStudio
  OUTLINE_STUDIO_CHANNELS.compileManuscript,
  OUTLINE_STUDIO_CHANNELS.recordWritingDelta,
  OUTLINE_STUDIO_CHANNELS.getHeatmap,
  OUTLINE_STUDIO_CHANNELS.ttsSpeak,
  OUTLINE_STUDIO_CHANNELS.ttsStop,
  OUTLINE_STUDIO_CHANNELS.ttsCapability,
  // inlineReview
  INLINE_REVIEW_CHANNELS.loadState,
  INLINE_REVIEW_CHANNELS.saveState,
  INLINE_REVIEW_CHANNELS.clearState,
  // mediaDimension
  MEDIA_DIMENSION_CHANNELS.probe,
  MEDIA_DIMENSION_CHANNELS.record
]

/**
 * Complete manifest of `ipcMain.on` channels registered at startup by the
 * deferred IPC modules. Per-request dynamic listeners (`renderResponse`) are
 * intentionally excluded.
 */
export const DEFERRED_ON_CHANNELS: readonly string[] = [
  // ripgrep
  'mt::rg::cancel',
  'mt::rg::ack',
  // shell
  'mt::shell::open-external',
  'mt::shell::show-item',
  'mt::clipboard::write-text',
  // pdfPreview
  PDF_PREVIEW_CHANNELS.cancel,
  PDF_PREVIEW_CHANNELS.release,
  PDF_PREVIEW_CHANNELS.invalidate,
  PDF_PREVIEW_CHANNELS.recordImageDimension,
  // assetsRename
  'mt::assets-rename::tabs-probe-response'
]

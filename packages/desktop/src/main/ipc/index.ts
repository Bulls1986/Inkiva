import { registerBootInfo } from './bootInfo'
import { registerFsHandlers } from './fs'
import { registerPathHandlers } from './paths'
import { registerRipgrepHandlers } from './ripgrep'
import { registerUploaderHandlers } from './uploader'
import { registerFontsHandlers } from './fonts'
import { registerShellHandlers } from './shell'
import { registerWindowHandlers } from './window'
import { registerCmdHandlers } from './cmd'
import { registerI18nHandlers } from './i18n'
import { registerPerformanceHandlers } from './performance'
import { registerDocumentIntelligenceHandlers } from './documentIntelligence'
import { registerRecoveryHandlers } from './recovery'
import { registerCollapseStateHandlers } from './collapseState'
import { registerReviewAnnotationHandlers } from './reviewAnnotation'
import { registerPdfPreviewHandlers } from './pdfPreview'
import { registerOrphanImagesHandlers } from './orphanImages'
import { registerAssetsRenameHandlers } from './assetsRename'
import { registerBatchReplaceHandlers } from './batchReplace'
import { registerHtmlExportHandlers } from './htmlExport'
import { registerBatchExportHandlers } from './batchExport'
import { registerCliHandlers } from './cli'
import { registerWorkspaceReadHandlers } from './workspaceRead'
import { registerViewStateHandlers } from './viewState'
import { registerCssSnippetsHandlers } from './cssSnippets'
import { registerImageExportHandlers } from './imageExport'
import { registerDocumentExportHandlers } from './documentExport'
import { registerTextBundleHandlers } from './textBundle'
import { registerImageLocalizeHandlers } from './imageLocalize'
import { registerTemplatesHandlers } from './templates'
import { registerCitationHandlers } from './citation'
import { registerTagsTasksHandlers } from './tagsTasks'
import { registerSidebarStateHandlers } from './sidebarState'
import { registerGitHandlers } from './git'
import { registerAuthorshipHandlers } from './authorship'
import { registerBookExportHandlers } from './bookExport'
import { registerPreflightHandlers } from './preflight'
import { registerWebClipperHandlers } from './webClipper'
import { registerLinkRefactorHandlers } from './linkRefactor'
import { registerWordGoalHandlers } from './wordGoal'
import { registerDiagramCliHandlers } from './diagramCli'
import { registerLanguageToolHandlers } from './languagetool'
import { registerEmbedHandlers } from './embed'
import { registerTypstExportHandlers } from './typstExport'
import { registerEncryptionHandlers } from './encryption'
import { registerPublishCopyHandlers } from './publishCopy'
import { registerLightboxRedactHandlers } from './lightboxRedact'
import { registerCodeRunHandlers } from './codeRun'
import { registerLiveLinksHandlers } from './liveLinks'
import { registerWorkspaceIndexHandlers } from './workspaceIndex'
import { registerWorkspaceExtHandlers } from './workspaceExt'
import { registerNativeOcrHandlers } from './nativeOcr'
import { registerPreflightExtHandlers } from './preflightExt'
import { registerOutlineStudioHandlers } from './outlineStudio'
import { registerInlineReviewHandlers } from './inlineReview'
import { registerInkivaBenchHandlers } from './inkivaBench'

export const registerSandboxIpcHandlers = (): void => {
  registerBootInfo()
  registerFsHandlers()
  registerPathHandlers()
  registerRipgrepHandlers()
  registerUploaderHandlers()
  registerFontsHandlers()
  registerShellHandlers()
  registerWindowHandlers()
  registerCmdHandlers()
  registerI18nHandlers()
  registerPerformanceHandlers()
  registerDocumentIntelligenceHandlers()
  registerRecoveryHandlers()
  registerCollapseStateHandlers()
  registerReviewAnnotationHandlers()
  registerPdfPreviewHandlers()
  registerOrphanImagesHandlers()
  registerAssetsRenameHandlers()
  registerBatchReplaceHandlers()
  registerHtmlExportHandlers()
  registerBatchExportHandlers()
  registerCliHandlers()
  registerWorkspaceReadHandlers()
  registerViewStateHandlers()
  registerCssSnippetsHandlers()
  registerImageExportHandlers()
  registerImageLocalizeHandlers()
  registerDocumentExportHandlers()
  registerTextBundleHandlers()
  registerTemplatesHandlers()
  registerCitationHandlers()
  registerTagsTasksHandlers()
  registerSidebarStateHandlers()
  registerGitHandlers()
  registerAuthorshipHandlers()
  registerBookExportHandlers()
  registerPreflightHandlers()
  registerWebClipperHandlers()
  registerLinkRefactorHandlers()
  registerWordGoalHandlers()
  registerDiagramCliHandlers()
  registerLanguageToolHandlers()
  registerEmbedHandlers()
  registerTypstExportHandlers()
  registerEncryptionHandlers()
  registerPublishCopyHandlers()
  registerLightboxRedactHandlers()
  registerCodeRunHandlers()
  registerLiveLinksHandlers()
  registerWorkspaceIndexHandlers()
  registerWorkspaceExtHandlers()
  registerNativeOcrHandlers()
  registerPreflightExtHandlers()
  registerOutlineStudioHandlers()
  registerInlineReviewHandlers()
  registerInkivaBenchHandlers()
}

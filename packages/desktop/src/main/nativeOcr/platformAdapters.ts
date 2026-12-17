import type { NativeOcrCapabilityResult, NativeOcrEngine } from '@shared/types/nativeOcr'
import { probeCliTool } from '../utils/externalCliRunner'

export interface NativeOcrPlatformSpec {
  engine: NativeOcrEngine
  command: string
  args: string[]
  stdin?: string
  env?: NodeJS.ProcessEnv
}

export interface ParsedNativeOcrOutput {
  text: string
  lines: string[]
  confidence: number | null
  languageUsed: string | null
}

/**
 * Static macOS Vision Framework OCR Swift script.
 * Image path and optional comma-separated languages are passed via positional
 * CommandLine.arguments (zero source-code string interpolation).
 */
const MACOS_VISION_SWIFT_SCRIPT = [
  'import Foundation',
  'import AppKit',
  'import Vision',
  '',
  'guard CommandLine.arguments.count > 1 else {',
  '  fputs("missing image path\\n", stderr)',
  '  exit(2)',
  '}',
  'let imagePath = CommandLine.arguments[1]',
  'guard let image = NSImage(contentsOfFile: imagePath),',
  '      let cgImage = image.cgImage(forProposedRect: nil, context: nil, hints: nil) else {',
  '  fputs("unable to decode bitmap\\n", stderr)',
  '  exit(3)',
  '}',
  'let request = VNRecognizeTextRequest()',
  'request.recognitionLevel = .accurate',
  'request.usesLanguageCorrection = true',
  'if CommandLine.arguments.count > 2 {',
  '  let rawLangs = CommandLine.arguments[2]',
  '    .split(separator: ",")',
  '    .map { String($0).trimmingCharacters(in: .whitespacesAndNewlines) }',
  '    .filter { !$0.isEmpty }',
  '  if !rawLangs.isEmpty {',
  '    request.recognitionLanguages = rawLangs',
  '  }',
  '}',
  'let handler = VNImageRequestHandler(cgImage: cgImage, options: [:])',
  'do {',
  '  try handler.perform([request])',
  '  let observations = request.results ?? []',
  '  var lines: [String] = []',
  '  var totalConf: Double = 0',
  '  for obs in observations {',
  '    if let top = obs.topCandidates(1).first {',
  '      lines.append(top.string)',
  '      totalConf += Double(top.confidence)',
  '    }',
  '  }',
  '  let avgConf = lines.isEmpty ? 0.0 : (totalConf / Double(lines.count))',
  '  let payload: [String: Any] = ["lines": lines, "confidence": avgConf]',
  '  let data = try JSONSerialization.data(withJSONObject: payload, options: [])',
  '  if let json = String(data: data, encoding: .utf8) {',
  '    print(json)',
  '  }',
  '} catch {',
  '  fputs("vision error: \\(error.localizedDescription)\\n", stderr)',
  '  exit(4)',
  '}'
].join('\n')

/**
 * Static Windows WinRT OcrEngine PowerShell script.
 * Image path is read strictly from $env:INKIVA_OCR_IMAGE_PATH (never interpolated).
 */
const WINDOWS_WINRT_OCR_SCRIPT = [
  '$ErrorActionPreference = "Stop"',
  '$imgPath = $env:INKIVA_OCR_IMAGE_PATH',
  'if ([string]::IsNullOrWhiteSpace($imgPath)) { throw "missing INKIVA_OCR_IMAGE_PATH" }',
  'Add-Type -AssemblyName System.Runtime.WindowsRuntime | Out-Null',
  '[void][Windows.Storage.StorageFile, Windows.Storage, ContentType=WindowsRuntime]',
  '[void][Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics, ContentType=WindowsRuntime]',
  '[void][Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType=WindowsRuntime]',
  '$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq "AsTask" -and $_.GetParameters().Count -eq 1 -and $_.IsGenericMethod })[0]',
  'function Await-WinRt($asyncOp, $resultType) { $m = $asTaskGeneric.MakeGenericMethod($resultType); $t = $m.Invoke($null, @($asyncOp)); $t.Wait(); return $t.Result }',
  '$file = Await-WinRt ([Windows.Storage.StorageFile]::GetFileFromPathAsync($imgPath)) ([Windows.Storage.StorageFile])',
  '$stream = Await-WinRt ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])',
  '$decoder = Await-WinRt ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])',
  '$bitmap = Await-WinRt ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])',
  '$engine = $null',
  'if (-not [string]::IsNullOrWhiteSpace($env:INKIVA_OCR_LANG)) {',
  '  try { $lang = [Windows.Globalization.Language]::new($env:INKIVA_OCR_LANG); $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($lang) } catch {}',
  '}',
  'if ($null -eq $engine) { $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages() }',
  'if ($null -eq $engine) { throw "No WinRT OCR language pack available" }',
  '$ocrResult = Await-WinRt ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])',
  '$lines = @($ocrResult.Lines | ForEach-Object { $_.Text })',
  '@{ lines = $lines; text = $ocrResult.Text; languageUsed = $engine.RecognizerLanguage.LanguageTag } | ConvertTo-Json -Compress'
].join('\n')

export function buildMacVisionOcrSpec(
  imagePath: string,
  languages?: readonly string[],
  executablePath = '/usr/bin/swift'
): NativeOcrPlatformSpec {
  const langsArg = Array.isArray(languages)
    ? languages
      .map((lang) => lang.trim())
      .filter((lang) => /^[A-Za-z0-9-]+$/.test(lang))
      .join(',')
    : ''
  const args = ['-', imagePath]
  if (langsArg) args.push(langsArg)
  return {
    engine: 'macos-vision',
    command: executablePath,
    args,
    stdin: MACOS_VISION_SWIFT_SCRIPT
  }
}

export function buildWindowsWinRtOcrSpec(
  imagePath: string,
  languages?: readonly string[],
  executablePath = 'powershell.exe'
): NativeOcrPlatformSpec {
  const encodedCommand = Buffer.from(WINDOWS_WINRT_OCR_SCRIPT, 'utf16le').toString('base64')
  const firstLang = Array.isArray(languages)
    ? languages.find((lang) => /^[A-Za-z0-9-]+$/.test(lang.trim()))?.trim() ?? ''
    : ''
  return {
    engine: 'windows-ocr',
    command: executablePath,
    args: ['-NoProfile', '-NonInteractive', '-EncodedCommand', encodedCommand],
    env: {
      ...process.env,
      INKIVA_OCR_IMAGE_PATH: imagePath,
      INKIVA_OCR_LANG: firstLang
    }
  }
}

export function probeNativeOcrCapability(
  platform: NodeJS.Platform = process.platform
): NativeOcrCapabilityResult {
  if (platform === 'darwin') {
    const swiftProbe = probeCliTool('swift', {
      explicitPath: '/usr/bin/swift',
      platform: 'darwin'
    })
    return {
      available: swiftProbe.available,
      platform,
      engine: 'macos-vision',
      executablePath: swiftProbe.executablePath,
      status: swiftProbe.available ? 'ready' : 'cli-missing'
    }
  }
  if (platform === 'win32') {
    const psProbe = probeCliTool('powershell.exe', { platform: 'win32' })
    return {
      available: psProbe.available,
      platform,
      engine: 'windows-ocr',
      executablePath: psProbe.executablePath,
      status: psProbe.available ? 'ready' : 'cli-missing'
    }
  }
  return {
    available: false,
    platform,
    engine: 'none',
    executablePath: null,
    status: 'unsupported-platform'
  }
}

export function parseNativeOcrOutput(stdout: string): ParsedNativeOcrOutput {
  const trimmed = (stdout ?? '').trim()
  if (!trimmed) {
    return { text: '', lines: [], confidence: null, languageUsed: null }
  }

  try {
    const parsed = JSON.parse(trimmed) as {
      lines?: unknown
      text?: unknown
      confidence?: unknown
      languageUsed?: unknown
    }
    if (parsed && typeof parsed === 'object') {
      const lines = Array.isArray(parsed.lines)
        ? parsed.lines
          .filter((line): line is string => typeof line === 'string')
          .map((line) => line.replace(/\r?\n/g, ' ').trimEnd())
        : typeof parsed.text === 'string'
          ? parsed.text.replace(/\r\n?/g, '\n').split('\n').filter(Boolean)
          : []
      const text =
        typeof parsed.text === 'string' && parsed.text.trim().length > 0
          ? parsed.text.replace(/\r\n?/g, '\n').trim()
          : lines.join('\n')
      const confidence =
        typeof parsed.confidence === 'number' && Number.isFinite(parsed.confidence)
          ? Math.max(0, Math.min(1, parsed.confidence))
          : null
      const languageUsed =
        typeof parsed.languageUsed === 'string' && parsed.languageUsed.trim()
          ? parsed.languageUsed.trim()
          : null
      return { text, lines, confidence, languageUsed }
    }
  } catch {
    // Fallback to raw text output when stdout is plain lines
  }

  const lines = trimmed
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.trimEnd())
    .filter((line) => line.length > 0)
  return {
    text: lines.join('\n'),
    lines,
    confidence: null,
    languageUsed: null
  }
}

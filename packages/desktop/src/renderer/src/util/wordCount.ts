export interface WordCountOptions {
  excludeFrontmatter?: boolean
}

export interface WordCountResult {
  word: number
  paragraph: number
  character: number
  all: number
}

const CLOSED_YAML_FRONTMATTER_REG = /^\uFEFF?---[ \t]*(?:\r?\n[\s\S]*?)?\r?\n---[ \t]*(?:\r?\n|$)/

export function stripYamlFrontmatterForWordCount(markdown: string): string {
  if (!markdown) return markdown
  const match = CLOSED_YAML_FRONTMATTER_REG.exec(markdown)
  return match ? markdown.slice(match[0].length) : markdown
}

export function wordCount(markdown: string, options: WordCountOptions = {}): WordCountResult {
  const source = options.excludeFrontmatter
    ? stripYamlFrontmatterForWordCount(markdown)
    : markdown
  const paragraph = source.split(/\n{2,}/).filter((line) => line).length
  const removedChinese = source.replace(/[\u4E00-\u9FA5]/g, '')
  const tokens = removedChinese.split(/\s+/).filter((t) => t)
  const chineseWordLength = source.length - removedChinese.length
  return {
    word: chineseWordLength + tokens.length,
    paragraph,
    character: tokens.reduce((acc, t) => acc + t.length, 0) + chineseWordLength,
    all: source.length
  }
}

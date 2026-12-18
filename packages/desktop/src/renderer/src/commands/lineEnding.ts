import { delay } from '@/util'
import type { EditorState } from '@/store/editor'
import bus from '../bus'
import getCommandDescriptionById from './descriptions'
import { t } from '../i18n'

interface LineEndingSubcommand {
  id: string
  description: string
  value: 'crlf' | 'lf'
}

class LineEndingCommand {
  id: string
  description: string
  placeholder: string
  subcommands: LineEndingSubcommand[]
  subcommandSelectedIndex: number
  private _editorState: EditorState

  constructor(editorState: EditorState) {
    this.id = 'file.line-ending'
    this.description = getCommandDescriptionById('file.line-ending')
    this.placeholder = t('commandPalette.placeholders.selectOption')

    this.subcommands = [
      {
        id: 'file.line-ending-crlf',
        description: getCommandDescriptionById('file.line-ending-crlf'),
        value: 'crlf'
      },
      {
        id: 'file.line-ending-lf',
        description: getCommandDescriptionById('file.line-ending-lf'),
        value: 'lf'
      }
    ]
    this.subcommandSelectedIndex = -1

    this._editorState = editorState
  }

  run = async(): Promise<void> => {
    this.description = getCommandDescriptionById('file.line-ending')
    this.placeholder = t('commandPalette.placeholders.selectOption')
    const crlfLabel = getCommandDescriptionById('file.line-ending-crlf')
    const lfLabel = getCommandDescriptionById('file.line-ending-lf')
    const currentSuffix = t('commandPalette.currentOptionSuffix')

    const { currentFile } = this._editorState
    if (!currentFile) {
      this.subcommandSelectedIndex = -1
      this.subcommands[0].description = crlfLabel
      this.subcommands[1].description = lfLabel
      return
    }
    const { lineEnding } = currentFile
    if (lineEnding === 'crlf') {
      this.subcommandSelectedIndex = 0
      this.subcommands[0].description = `${crlfLabel}${currentSuffix}`
      this.subcommands[1].description = lfLabel
    } else {
      this.subcommandSelectedIndex = 1
      this.subcommands[0].description = crlfLabel
      this.subcommands[1].description = `${lfLabel}${currentSuffix}`
    }
  }

  execute = async(): Promise<void> => {
    await delay(100)
    bus.emit('show-command-palette', this)
  }

  executeSubcommand = async(_: string, value: 'crlf' | 'lf'): Promise<void> => {
    bus.emit('mt::set-line-ending', value)
  }

  unload = (): void => {}
}

export default LineEndingCommand

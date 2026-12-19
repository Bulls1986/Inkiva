import { ref } from 'vue'
import { defineStore } from 'pinia'
import log from 'electron-log'
import bus from '../bus'
import { installCommandCenterRuntimeListeners } from './commandCenterRuntime'
import { isOsx } from '@/util'
import { acceleratorToTokens } from '@/util/accelerator'

import staticCommands, {
  CORE_PALETTE_COMMAND_IDS,
  RootCommand,
  getCommandsWithDescriptions,
  nonPaletteCommands,
  type CommandDescriptor
} from '../commands'

type Command = CommandDescriptor
type Root = { subcommands: Command[] }

const staticCommandIds = new Set(staticCommands.map((command) => command.id))
const paletteVisibleIds = new Set<string>([...CORE_PALETTE_COMMAND_IDS, 'file.quick-open', 'publish.open-hub'])
const knownRuntimeCommandIds = new Set(['file.quick-open', 'publish.open-hub'])

const mergeDescribedCommands = (
  root: Root,
  describedCommands: Command[],
  allCommandsById: Map<string, Command>
): void => {
  for (const command of nonPaletteCommands) {
    allCommandsById.set(command.id, command)
  }
  for (const command of describedCommands) {
    allCommandsById.set(command.id, command)
  }

  // Keep runtime commands such as Quick Open alive while refreshing translated
  // static descriptions.
  const runtimeCommands = root.subcommands.filter((command) =>
    paletteVisibleIds.has(command.id) &&
    (knownRuntimeCommandIds.has(command.id) || !staticCommandIds.has(command.id))
  )
  const commandsById = new Map<string, Command>()

  for (const command of describedCommands) {
    commandsById.set(command.id, command)
  }
  for (const command of runtimeCommands) {
    commandsById.set(command.id, command)
  }

  root.subcommands = Array.from(commandsById.values())
}

export const useCommandCenterStore = defineStore('commandCenter', () => {
  const rootCommand = ref<Root>(
    new RootCommand(staticCommands as unknown as CommandDescriptor[]) as Root
  )
  const allCommandsById = new Map<string, Command>()
  for (const command of [...staticCommands, ...nonPaletteCommands]) {
    allCommandsById.set(command.id, command)
  }

  function REGISTER_COMMAND(command: Command): void {
    allCommandsById.set(command.id, command)
    if (!paletteVisibleIds.has(command.id)) return

    const existingIndex = rootCommand.value.subcommands.findIndex((item) => item.id === command.id)
    if (existingIndex >= 0) {
      rootCommand.value.subcommands.splice(existingIndex, 1, command)
      return
    }
    rootCommand.value.subcommands.push(command)
  }

  function SORT_COMMANDS(): void {
    rootCommand.value.subcommands.sort((a, b) =>
      (a.description ?? '').localeCompare(b.description ?? '')
    )
  }

  async function LISTEN_COMMAND_CENTER_BUS(): Promise<void> {
    let descriptionsRefreshId = 0

    const refreshCommands = async(): Promise<void> => {
      const refreshId = ++descriptionsRefreshId
      const describedCommands = await getCommandsWithDescriptions()
      if (refreshId !== descriptionsRefreshId) return

      mergeDescribedCommands(rootCommand.value, describedCommands, allCommandsById)
      SORT_COMMANDS()
    }

    bus.on('language-changed', async() => {
      await refreshCommands()
    })

    installCommandCenterRuntimeListeners(
      bus,
      {
        register: (command) => REGISTER_COMMAND(command as Command),
        sort: SORT_COMMANDS,
        execute: (commandId) => executeCommand(allCommandsById, rootCommand.value, String(commandId))
      }
    )

    window.electron.ipcRenderer.on('mt::keybindings-response', (_e, keybindingMap) => {
      const map = keybindingMap as Record<string, string>
      for (const entry of allCommandsById.values()) {
        const value = map[entry.id]
        if (value) {
          entry.shortcut = normalizeAccelerator(value)
        }
      }
      for (const entry of rootCommand.value.subcommands) {
        const value = map[entry.id]
        if (value) {
          entry.shortcut = normalizeAccelerator(value)
        }
      }
    })

    window.electron.ipcRenderer.on('mt::execute-command-by-id', (_e, commandId) => {
      executeCommand(allCommandsById, rootCommand.value, String(commandId))
    })

    await refreshCommands()
    window.electron.ipcRenderer.send('mt::request-keybindings')
  }

  return {
    rootCommand,
    REGISTER_COMMAND,
    SORT_COMMANDS,
    LISTEN_COMMAND_CENTER_BUS
  }
})

const executeCommand = (
  allCommandsById: Map<string, Command>,
  root: Root,
  commandId: string
): void => {
  const command = allCommandsById.get(commandId) ?? root.subcommands.find((c) => c.id === commandId)
  if (!command) {
    const errorMsg = `Cannot execute command "${commandId}" because it's missing.`
    log.error(errorMsg)
    throw new Error(errorMsg)
  }
  command.execute?.()
}

const normalizeAccelerator = (acc: string): string[] => {
  try {
    return acceleratorToTokens(acc, isOsx)
  } catch {
    return [acc]
  }
}

import type {
  CommandContribution,
  ContributionRegistry,
  Disposer,
  StatusBarSlotContribution
} from '@shared/types/contracts'

export function createContributionRegistry(): ContributionRegistry {
  const commands = new Map<string, CommandContribution>()
  const slots = new Map<string, StatusBarSlotContribution>()
  const changeListeners = new Set<() => void>()

  const notify = (): void => {
    for (const listener of [...changeListeners]) {
      listener()
    }
  }

  return {
    registerCommand(command: CommandContribution): Disposer {
      commands.set(command.id, command)
      notify()
      return () => {
        if (commands.get(command.id) === command) {
          commands.delete(command.id)
          notify()
        }
      }
    },

    registerStatusBarSlot(slot: StatusBarSlotContribution): Disposer {
      slots.set(slot.id, slot)
      notify()
      return () => {
        if (slots.get(slot.id) === slot) {
          slots.delete(slot.id)
          notify()
        }
      }
    },

    listCommands(): readonly CommandContribution[] {
      return [...commands.values()]
    },

    listStatusBarSlots(alignment?: 'left' | 'right'): readonly StatusBarSlotContribution[] {
      const list = [...slots.values()].filter((s) => !alignment || s.alignment === alignment)
      return list.sort((a, b) => a.priority - b.priority)
    },

    onChange(listener: () => void): Disposer {
      changeListeners.add(listener)
      return () => {
        changeListeners.delete(listener)
      }
    }
  }
}

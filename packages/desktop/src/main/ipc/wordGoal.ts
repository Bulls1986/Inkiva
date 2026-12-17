import { ipcMain } from 'electron'
import { WORD_GOAL_CHANNELS, type WordGoalSaveInput } from '@shared/types/wordGoal'
import { getWordGoalStore, type WordGoalStore } from '../documentState/wordGoalStore'

export const registerWordGoalHandlers = (
  store: WordGoalStore = getWordGoalStore()
): void => {
  ipcMain.handle(WORD_GOAL_CHANNELS.load, async(_event, pathname: string | null) => {
    return store.load(pathname)
  })

  ipcMain.handle(
    WORD_GOAL_CHANNELS.save,
    async(_event, pathname: string | null, input: WordGoalSaveInput) => {
      return store.save(pathname, input)
    }
  )

  ipcMain.handle(WORD_GOAL_CHANNELS.clear, async(_event, pathname: string | null) => {
    return store.clear(pathname)
  })
}

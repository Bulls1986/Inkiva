import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import path from 'path'
import { afterEach, describe, expect, it, vi } from 'vitest'

// The store registers ipcMain handlers in its constructor; stub electron so the
// module imports without a real main process. writeBufferStoreFile no longer
// touches `this`, so we exercise it via the prototype without booting the store.
vi.mock('electron', () => ({}))

const { default: EditorBufferStore } = await import('main_renderer/editorBufferStore')

// #4852 follow-up: the crash-recovery buffer holds unsaved tab content but used
// a temp+rename with no fsync — the same power-loss zero-fill gap the document
// save path had. writeBufferStoreFile now writes durably via write-file-atomic.
const writeBufferStoreFile = EditorBufferStore.prototype.writeBufferStoreFile

const dirs: string[] = []
function tempDir(): string {
  const d = mkdtempSync(path.join(tmpdir(), 'mt-buf-'))
  dirs.push(d)
  return d
}

afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

describe('EditorBufferStore.writeBufferStoreFile — durable atomic write (#4852 follow-up)', () => {
  it('writes the state as JSON and leaves no temp file behind', async() => {
    const dir = tempDir()
    const target = path.join(dir, 'buffer.json')
    const state = { tabs: [{ id: '1', markdown: 'hello' }] }

    await writeBufferStoreFile(target, state)

    expect(JSON.parse(readFileSync(target, 'utf8'))).toEqual(state)
    // write-file-atomic leaves no temp file behind after the durable replace.
    expect(readdirSync(dir)).toEqual(['buffer.json'])
  })

  it('overwrites an existing buffer file', async() => {
    const dir = tempDir()
    const target = path.join(dir, 'buffer.json')

    await writeBufferStoreFile(target, { tabs: ['old'] })
    await writeBufferStoreFile(target, { tabs: ['new'] })

    expect(JSON.parse(readFileSync(target, 'utf8'))).toEqual({ tabs: ['new'] })
    expect(readdirSync(dir)).toEqual(['buffer.json'])
  })

  it('stringifies an unencrypted buffer state only once across enqueue -> drain -> write (R5-4-3)', async() => {
    const dir = tempDir()
    const target = path.join(dir, 'single-stringify.json')
    const store = Object.create(EditorBufferStore.prototype) as {
      _enqueueBufferWrite(filePath: string, newState: unknown): Promise<void>
    }
    const stringifySpy = vi.spyOn(JSON, 'stringify')
    const state = {
      version: 1,
      tabs: [
        {
          id: 'tab-1',
          pathname: '',
          filename: 'Untitled-1',
          markdown: 'plain text content',
          isSaved: false
        }
      ],
      retainedRecoveryTabs: []
    }

    await store._enqueueBufferWrite(target, state)

    expect(stringifySpy).toHaveBeenCalledTimes(1)
    expect(JSON.parse(readFileSync(target, 'utf8')).tabs[0].markdown).toBe('plain text content')
    stringifySpy.mockRestore()
  })
})

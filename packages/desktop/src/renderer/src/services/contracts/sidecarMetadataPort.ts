import type { SidecarMetadataStoreContract } from '@shared/types/contracts'

export interface SidecarMetadataAdapter<TPayload> {
  load(namespace: string, pathname: string): Promise<TPayload | null>
  save(namespace: string, pathname: string, payload: TPayload): Promise<void>
  clear(namespace: string, pathname: string): Promise<void>
  rekey(namespace: string, previousIdentity: string, nextIdentity: string): Promise<void>
}

export function createSidecarMetadataPort<TPayload>(
  namespace: string,
  adapter: SidecarMetadataAdapter<TPayload>
): SidecarMetadataStoreContract<TPayload> {
  return {
    namespace,
    load: (pathname) => adapter.load(namespace, pathname),
    save: (pathname, payload) => adapter.save(namespace, pathname, payload),
    clear: (pathname) => adapter.clear(namespace, pathname),
    rekey: (previousIdentity, nextIdentity) =>
      adapter.rekey(namespace, previousIdentity, nextIdentity)
  }
}

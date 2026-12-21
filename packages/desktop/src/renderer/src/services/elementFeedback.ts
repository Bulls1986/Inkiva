import type {
  ElMessage,
  ElMessageBox,
  ElMessageBoxOptions,
  ElNotification,
  MessageBoxData,
  MessageOptions,
  NotificationOptions
} from 'element-plus'

let messagePromise: Promise<typeof ElMessage> | null = null
let messageBoxPromise: Promise<typeof ElMessageBox> | null = null
let notificationPromise: Promise<typeof ElNotification> | null = null

const loadStyleSafely = (loader: () => Promise<unknown>): Promise<void> =>
  loader().then(
    () => undefined,
    () => undefined
  )

export const loadElMessage = (): Promise<typeof ElMessage> => {
  if (!messagePromise) {
    messagePromise = Promise.all([
      loadStyleSafely(() => import('element-plus/es/components/message/style/css')),
      import('element-plus')
    ])
      .then(([, mod]) => mod.ElMessage)
      .catch((error: unknown) => {
        messagePromise = null
        throw error
      })
  }
  return messagePromise
}

export const loadElMessageBox = (): Promise<typeof ElMessageBox> => {
  if (!messageBoxPromise) {
    messageBoxPromise = Promise.all([
      loadStyleSafely(() => import('element-plus/es/components/message-box/style/css')),
      import('element-plus')
    ])
      .then(([, mod]) => mod.ElMessageBox)
      .catch((error: unknown) => {
        messageBoxPromise = null
        throw error
      })
  }
  return messageBoxPromise
}

export const loadElNotification = (): Promise<typeof ElNotification> => {
  if (!notificationPromise) {
    notificationPromise = Promise.all([
      loadStyleSafely(() => import('element-plus/es/components/notification/style/css')),
      import('element-plus')
    ])
      .then(([, mod]) => mod.ElNotification)
      .catch((error: unknown) => {
        notificationPromise = null
        throw error
      })
  }
  return notificationPromise
}

export const showElMessage = async(options: MessageOptions | string): Promise<void> => {
  const message = await loadElMessage()
  message(options)
}

export const confirmWithElMessageBox = async(
  message: ElMessageBoxOptions['message'],
  title: ElMessageBoxOptions['title'],
  options?: ElMessageBoxOptions
): Promise<MessageBoxData> => {
  const messageBox = await loadElMessageBox()
  return await messageBox.confirm(message, title, options)
}

export const showElNotification = async(options: NotificationOptions | string): Promise<void> => {
  const notification = await loadElNotification()
  notification(options)
}

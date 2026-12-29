import template from './index.html?raw'
import { getUniqueId } from '../../util'
import { sanitize, EXPORT_DOMPURIFY_CONFIG } from '../../util/dompurify'
import './index.css'

export type NotificationType = 'primary' | 'error' | 'warning' | 'info'

const INON_HASH: Record<NotificationType, string> = {
  primary: 'icon-message',
  error: 'icon-error',
  warning: 'icon-warn',
  info: 'icon-info'
}
const TYPE_HASH: Record<NotificationType, string> = {
  primary: 'mt-primary',
  error: 'mt-error',
  warning: 'mt-warn',
  info: 'mt-info'
}

const fillTemplate = (type: NotificationType, title: string, message: string): string => {
  return template
    .replace(/\{\{icon\}\}/, INON_HASH[type])
    .replace(/\{\{title\}\}/, sanitize(title, EXPORT_DOMPURIFY_CONFIG))
    .replace(/\{\{message\}\}/, sanitize(message, EXPORT_DOMPURIFY_CONFIG))
}

export interface NotifyOptions {
  time?: number
  title?: string
  message?: string
  type?: NotificationType
  showConfirm?: boolean
  dedupeKey?: string
}

interface NoticeCacheEntry {
  remove: () => void
  update?: (opts: { title: string; message: string; type: NotificationType; time: number }) => void
}

interface NotificationService {
  name: string
  noticeCache: Record<string, NoticeCacheEntry>
  keyedNoticeIds: Record<string, string>
  clear(): void
  dismissByKey(key: string): void
  notify(opts: NotifyOptions): Promise<void>
}

const notification: NotificationService = {
  name: 'notify',
  noticeCache: {} as Record<string, NoticeCacheEntry>,
  keyedNoticeIds: {} as Record<string, string>,
  clear() {
    Object.keys(this.noticeCache).forEach((key) => {
      this.noticeCache[key].remove()
    })
    this.keyedNoticeIds = {}
  },
  dismissByKey(key: string) {
    const id = this.keyedNoticeIds[key]
    if (!id) return
    delete this.keyedNoticeIds[key]
    this.noticeCache[id]?.remove()
  },
  notify({
    time = 10000,
    title = '',
    message = '',
    type = 'primary', // primary, error, warning or info
    showConfirm = false,
    dedupeKey
  }: NotifyOptions): Promise<void> {
    if (dedupeKey) {
      const existingId = this.keyedNoticeIds[dedupeKey]
      const existingEntry = existingId ? this.noticeCache[existingId] : undefined
      if (existingEntry?.update) {
        existingEntry.update({ title, message, type, time })
        return Promise.resolve()
      }
    }

    let rs: (() => void) | undefined
    let rj: (() => void) | undefined
    let timer: ReturnType<typeof setTimeout> | null = null
    let currentTime = time
    let currentType: NotificationType = type
    let removed = false
    const id = getUniqueId()

    const fragment = document.createElement('div')
    fragment.innerHTML = fillTemplate(type, title, message)

    const noticeContainer = fragment.querySelector('.mt-notification') as HTMLElement
    const contentContainer = noticeContainer.querySelector('.content') as HTMLElement
    const titleTextEl = noticeContainer.querySelector('.title > span') as HTMLElement | null
    const iconUseEl = noticeContainer.querySelector('.title .icon use') as SVGUseElement | null
    const messageEl = noticeContainer.querySelector('.body .left-text') as HTMLElement | null
    const close = noticeContainer.querySelector('.close') as HTMLElement
    let target: HTMLElement = noticeContainer

    if (showConfirm) {
      noticeContainer.classList.add('mt-confirm')
      target = noticeContainer.querySelector('.confirm') as HTMLElement
    }

    noticeContainer.classList.add(TYPE_HASH[type])
    contentContainer.classList.add(TYPE_HASH[type])

    const setCloseTimer = (): void => {
      if (timer) {
        clearTimeout(timer)
        timer = null
      }
      if (typeof currentTime === 'number' && currentTime > 0) {
        timer = setTimeout(() => {
          remove()
        }, currentTime)
      }
    }

    const mousemoveHandler = (): void => {
      if (timer) clearTimeout(timer)
    }

    const mouseleaveHandler = (): void => {
      setCloseTimer()
    }

    const clickHandler = (event: MouseEvent): void => {
      event.preventDefault()
      event.stopPropagation()
      remove()
      if (rs) rs()
    }

    const closeHandler = (event: MouseEvent): void => {
      event.preventDefault()
      event.stopPropagation()
      remove()
      if (rj) rj()
    }

    const rePositionNotices = (): void => {
      const notices = document.querySelectorAll('.mt-notification')
      let i
      let hx = 0
      const len = notices.length
      for (i = 0; i < len; i++) {
        const el = notices[i] as HTMLElement
        el.style.transform = `translate(0, -${hx}px)`
        el.style.zIndex = String(10000 - i)
        hx += el.offsetHeight + 10
      }
    }

    const remove = (): void => {
      if (removed) return
      removed = true
      if (timer) {
        clearTimeout(timer)
        timer = null
      }
      if (dedupeKey && notification.keyedNoticeIds[dedupeKey] === id) {
        delete notification.keyedNoticeIds[dedupeKey]
      }
      if (notification.noticeCache[id]) {
        delete notification.noticeCache[id]
      }
      noticeContainer.style.opacity = '0'
      noticeContainer.style.transform = 'translateX(120%)'

      setTimeout(() => {
        noticeContainer.removeEventListener('mousemove', mousemoveHandler)
        noticeContainer.removeEventListener('mouseleave', mouseleaveHandler)
        target.removeEventListener('click', clickHandler)
        close.removeEventListener('click', closeHandler)
        noticeContainer.remove()
        rePositionNotices()
      }, 180)
    }

    const update = (next: {
      title: string
      message: string
      type: NotificationType
      time: number
    }): void => {
      if (removed) return
      currentTime = next.time
      if (next.type !== currentType) {
        noticeContainer.classList.remove(TYPE_HASH[currentType])
        contentContainer.classList.remove(TYPE_HASH[currentType])
        currentType = next.type
        noticeContainer.classList.add(TYPE_HASH[currentType])
        contentContainer.classList.add(TYPE_HASH[currentType])
        iconUseEl?.setAttribute('xlink:href', `#${INON_HASH[currentType]}`)
      }
      if (titleTextEl) {
        titleTextEl.innerHTML = sanitize(next.title, EXPORT_DOMPURIFY_CONFIG)
      }
      if (messageEl) {
        messageEl.innerHTML = sanitize(next.message, EXPORT_DOMPURIFY_CONFIG)
      }
      setCloseTimer()
    }

    notification.noticeCache[id] = { remove, update }
    if (dedupeKey) {
      notification.keyedNoticeIds[dedupeKey] = id
    }

    noticeContainer.addEventListener('mousemove', mousemoveHandler)
    noticeContainer.addEventListener('mouseleave', mouseleaveHandler)
    target.addEventListener('click', clickHandler)
    close.addEventListener('click', closeHandler)

    setCloseTimer()

    document.body.prepend(noticeContainer, document.body.firstChild as Node)
    setTimeout(rePositionNotices, 0)

    return new Promise<void>((resolve, reject) => {
      rs = resolve
      rj = reject
    })
  }
}

export default notification

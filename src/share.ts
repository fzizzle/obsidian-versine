import { Modal, Notice, Platform, type App } from 'obsidian'
import type { Drawing } from './packed'
import type { StudyState } from './player'
import { makeGif } from './gif'

// Chromium often flattens clipboard images to PNG. On Linux, copy a file URI
// instead, so applications accepting file pastes get the full animation.
class FileClipboard {
  private cleanup?: () => void
  private disposed = false

  async copy(file: File) {
    const fs: typeof import('node:fs/promises') = require('node:fs/promises')
    const os: typeof import('node:os') = require('node:os')
    const path: typeof import('node:path') = require('node:path')
    const { pathToFileURL }: typeof import('node:url') = require('node:url')
    const { clipboard } = require('electron')
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'obsidian-gif-'))
    const target = path.join(dir, path.basename(file.name))
    const remove = () =>
      void fs
        .unlink(target)
        .catch(() => {})
        .then(() => fs.rmdir(dir))
        .catch(() => {})
    try {
      await fs.writeFile(target, new Uint8Array(await file.arrayBuffer()), { flag: 'wx', mode: 0o600 })
      if (this.disposed) throw Error('Plugin unloaded')
      const body = Buffer.from(pathToFileURL(target).href + '\r\n')
      clipboard.writeBuffer('text/uri-list', body)
      if (!body.equals(Buffer.from(clipboard.readBuffer('text/uri-list')))) throw Error('Copy failed')
      this.cleanup?.()
      const timer = window.setTimeout(() => this.clear(), 30 * 60 * 1000)
      this.cleanup = () => {
        window.clearTimeout(timer)
        remove()
      }
    } catch (error) {
      remove()
      throw error
    }
  }
  clear() {
    this.cleanup?.()
    this.cleanup = undefined
  }
  destroy() {
    this.disposed = true
    this.clear()
  }
}

export class GifExports {
  private modal?: Modal
  private clipboard = new FileClipboard()
  destroy() {
    this.modal?.close()
    this.clipboard.destroy()
  }

  open(app: App, name: string, diagram: Drawing, state: StudyState) {
    if (this.modal) return
    const modal = (this.modal = new Modal(app))
    const controller = new AbortController()
    const { signal } = controller
    let preview: string | undefined
    modal.onClose = () => {
      controller.abort()
      if (preview) URL.revokeObjectURL(preview)
      this.modal = undefined
    }
    modal.setTitle('Animated GIF')
    const content = modal.contentEl
    content.classList.add('isvg-export')
    const doc = content.ownerDocument
    const navigator = doc.defaultView!.navigator
    const caption = content.createEl('div', { cls: 'isvg-caption' })
    const status = caption.createSpan({ text: state.looping ? 'Loop between A and B' : 'Full diagram' })
    const detail = caption.createSpan({ text: state.speed + '×' })
    const progress = content.createEl('progress')
    progress.setAttribute('aria-label', 'Preparing animation')
    const bar = content.createDiv({ cls: 'isvg-actions' })
    const button = (label: string, action: () => void) => {
      const el = bar.createEl('button', { text: label })
      el.onclick = action
      return el
    }
    const close = button('Cancel', () => modal.close())
    modal.open()
    void makeGif(doc, diagram, state, signal, (value) => (progress.value = value))
      .then((blob) => {
        if (signal.aborted) return
        const file = new File([blob], name + '.gif', { type: 'image/gif' })
        preview = URL.createObjectURL(file)
        const image = doc.createElement('img')
        image.src = preview
        image.alt = name
        if (doc.defaultView!.matchMedia('(prefers-reduced-motion: reduce)').matches) {
          const show = doc.createElement('button')
          show.textContent = 'Preview animation'
          show.onclick = () => show.replaceWith(image)
          progress.replaceWith(show)
        } else progress.replaceWith(image)
        status.textContent = file.name
        detail.textContent = Math.ceil(file.size / 1024) + ' KB'
        close.textContent = 'Close'
        const native = typeof ClipboardItem !== 'undefined' && ClipboardItem.supports?.('image/gif')
        if (native || (Platform.isDesktopApp && process.platform === 'linux')) {
          button('Copy GIF file', async () => {
            try {
              if (native) await navigator.clipboard.write([new ClipboardItem({ 'image/gif': file })])
              else await this.clipboard.copy(file)
              new Notice(
                native ? 'GIF copied' : 'GIF file copied. Paste within 30 minutes while Obsidian is open.',
              )
            } catch {
              new Notice('Copy failed. Use Save GIF to attach the file.')
            }
          })
        }
        if (navigator.canShare?.({ files: [file] })) {
          button(
            'Share…',
            () =>
              void navigator.share({ files: [file] }).catch((e) => {
                if (e.name !== 'AbortError') new Notice('Sharing failed. Try Save GIF.')
              }),
          )
        }
        button('Save GIF', () => {
          const link = doc.createElement('a')
          const url = (link.href = URL.createObjectURL(file))
          link.download = file.name
          link.click()
          window.setTimeout(() => URL.revokeObjectURL(url), 10000)
        }).classList.add('mod-cta')
      })
      .catch(() => {
        if (signal.aborted) return
        progress.remove()
        status.textContent = 'Could not create the GIF. Try a shorter A/B loop.'
        detail.textContent = ''
        close.textContent = 'Close'
      })
  }
}

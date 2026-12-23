import { editorInfoField, editorLivePreviewField, MarkdownRenderChild, Plugin, TFile } from 'obsidian'
import { ViewPlugin, type EditorView, type ViewUpdate } from '@codemirror/view'
import { Player, type StudyState } from './player'
import { Store } from './store'
import { pictureMenu } from './export'
import { GifExports } from './share'
import { embedAt } from './values'

const selector = '.internal-embed[src$=".svg" i],.internal-embed[src$=".html" i],iframe[src]'
const eligible = /\.(svg|html)$/i

function candidates(root: HTMLElement, add: (el: HTMLElement) => void) {
  if (root.matches(selector)) add(root)
  root.querySelectorAll<HTMLElement>(selector).forEach(add)
}

export default class InteractiveSVG extends Plugin {
  store = new Store(this.app.vault)
  exports = new GifExports()
  slots = new Map<HTMLElement, Slot>()
  private windows = new Map<Window, Viewport>()
  private stopped = false

  onload() {
    this.registerMarkdownPostProcessor((el, ctx) => {
      const owned: Slot[] = []
      candidates(el, (node) => {
        if (node.closest('.cm-content') || this.slots.has(node)) return
        const slot = this.attach(node, ctx.sourcePath)
        if (slot) owned.push(slot)
      })
      if (owned.length) {
        const child = new MarkdownRenderChild(el)
        child.register(() => owned.forEach((slot) => slot.destroy()))
        ctx.addChild(child)
      }
    }, 100)
    this.registerEditorExtension(ViewPlugin.define((view) => new LiveView(view, this)))
    this.registerEvent(
      this.app.workspace.on('css-change', () => {
        for (const viewport of this.windows.values()) viewport.refresh()
      }),
    )
    const changed = (file: unknown, oldPath?: string) => {
      if (!(file instanceof TFile) || !(eligible.test(file.path) || eligible.test(oldPath ?? ''))) return
      this.store.invalidate(file)
      for (const slot of this.slots.values()) if (slot.uses(file, oldPath)) slot.reload()
    }
    const vault = this.app.vault
    this.registerEvent(vault.on('modify', (file) => changed(file)))
    this.registerEvent(vault.on('rename', changed))
    this.registerEvent(vault.on('delete', (file) => changed(file)))
    this.app.workspace.onLayoutReady(() => {
      if (!this.stopped) this.registerEvent(vault.on('create', (file) => changed(file)))
    })
  }

  attach(el: HTMLElement, source: string, editor?: EditorView) {
    let path = el.getAttribute('src') ?? ''
    if (el.tagName === 'IFRAME') {
      if (!/^(app|file):\/\//i.test(path)) return
      try {
        const url = new URL(path)
        path = decodeURIComponent(url.pathname)
        if (!/\.html$/i.test(path)) return
        const root = decodeURIComponent(new URL(this.app.vault.adapter.getResourcePath('')).pathname)
        path = path.startsWith(root) ? path.slice(root.length).replace(/^\//, '') : path.split('/').pop()!
      } catch {
        return
      }
    }
    if (!eligible.test(path) || this.slots.has(el)) return
    const win = el.ownerDocument.defaultView
    if (!win) return
    let viewport = this.windows.get(win)
    if (!viewport) {
      viewport = new Viewport(win, () => this.windows.delete(win))
      this.windows.set(win, viewport)
    }
    const slot = new Slot(this, viewport, el, path, source, editor)
    this.slots.set(el, slot)
    return slot
  }

  onunload() {
    this.stopped = true
    for (const slot of this.slots.values()) slot.destroy()
    this.exports.destroy()
    this.store.destroy()
  }
}

// Live Preview owns the embed nodes. Observe just its content and process inserted
// subtrees so that typing a character never walks the entire note or redraws SVG.
class LiveView {
  private owned = new Set<Slot>()
  // CodeMirror removes distant widgets entirely. Only remember a setting and
  // its document offset. A second occurrence of the same file stays independent.
  private saved = new Map<
    number,
    { path: string; alias: string | null; position: number; study?: StudyState }
  >()
  private observer: MutationObserver
  private source = ''
  constructor(
    private view: EditorView,
    private plugin: InteractiveSVG,
  ) {
    this.observer = new MutationObserver((records) => {
      let removed = false
      for (const r of records) {
        if ((r.target as Element).closest?.('.isvg')) continue
        if (r.removedNodes.length) removed = true
        for (const node of r.addedNodes) {
          if (node.nodeType === 1 && (node as Element).namespaceURI === 'http://www.w3.org/1999/xhtml')
            candidates(node as HTMLElement, this.add)
        }
      }
      if (removed)
        for (const slot of this.owned) {
          if (!view.contentDOM.contains(slot.anchor)) {
            this.owned.delete(slot)
            slot.destroy()
            if (slot.offset !== undefined && slot.position !== undefined) {
              if (this.saved.size >= 256) this.saved.delete(this.saved.keys().next().value!)
              this.saved.set(slot.offset, {
                path: slot.path,
                alias: slot.alias,
                position: slot.position,
                study: slot.study,
              })
            }
          }
        }
    })
    view.contentDOM.addEventListener('keydown', this.enter, true)
    this.sync()
  }
  private enter = (event: KeyboardEvent) => {
    if (
      !this.owned.size ||
      event.target !== this.view.contentDOM ||
      event.shiftKey ||
      event.ctrlKey ||
      event.altKey ||
      event.metaKey ||
      event.isComposing
    )
      return
    const direction = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0
    const { doc, selection } = this.view.state
    if (!direction || !selection.main.empty || selection.ranges.length > 1) return
    const line = doc.lineAt(selection.main.head)
    // Keep normal cursor movement through wrapped paragraphs.
    const wrap = this.view.lineBlockAt(selection.main.head)
    if (wrap.height > this.view.defaultLineHeight * 1.6 && line.length) return
    for (const slot of this.owned) {
      if (!slot.player || !slot.anchor.isConnected) continue
      const target = doc.lineAt(this.view.posAtDOM(slot.anchor))
      if (target.number !== line.number + direction) continue
      const slider = slot.player.root.querySelector<HTMLElement>('.isvg-range')
      if (!slider) continue
      event.preventDefault()
      event.stopPropagation()
      slider.focus()
      return
    }
  }
  private add = (node: HTMLElement) => {
    if (node.closest('.markdown-embed-content') || !this.view.contentDOM.contains(node)) return
    const slot = this.plugin.attach(node, this.source, this.view)
    if (!slot) return
    this.owned.add(slot)
    // The initial DOM tree is still under construction inside the view constructor.
    queueMicrotask(() => {
      if (!this.owned.has(slot) || !this.view.contentDOM.contains(slot.anchor)) return
      const at = (slot.offset = this.view.posAtDOM(slot.anchor))
      const old = this.saved.get(at)
      if (old?.path === slot.path && old.alias === slot.alias) {
        slot.position = old.position
        slot.study = old.study
      }
      this.saved.delete(at)
    })
  }
  private sync() {
    const state = this.view.state
    const source = state.field(editorLivePreviewField, false)
      ? (state.field(editorInfoField, false)?.file?.path ?? '')
      : ''
    if (source === this.source) return
    this.detach()
    if (!(this.source = source)) return
    this.observer.observe(this.view.contentDOM, { childList: true, subtree: true })
    candidates(this.view.contentDOM, this.add)
  }
  update(update: ViewUpdate) {
    if (update.docChanged) {
      for (const slot of this.owned) {
        if (slot.offset !== undefined) slot.offset = update.changes.mapPos(slot.offset, 1)
      }
      if (this.saved.size) {
        const mapped: typeof this.saved = new Map()
        for (const [at, setting] of this.saved) mapped.set(update.changes.mapPos(at, 1), setting)
        this.saved = mapped
      }
    }
    this.sync()
  }
  destroy() {
    this.view.contentDOM.removeEventListener('keydown', this.enter, true)
    this.detach()
  }
  private detach() {
    this.observer.disconnect()
    for (const slot of this.owned) slot.destroy()
    this.owned.clear()
    this.saved.clear()
  }
}

class Viewport {
  private nodes = new Map<Element, Slot>()
  private near: IntersectionObserver
  private visible: IntersectionObserver
  private listeners = new AbortController()
  private printing = false
  constructor(
    readonly win: Window,
    private done: () => void,
  ) {
    const { signal } = this.listeners
    const Observer = (win as Window & typeof globalThis).IntersectionObserver
    this.near = new Observer(
      (entries) => {
        for (const e of entries) this.nodes.get(e.target)?.nearby(e.isIntersecting)
      },
      { rootMargin: '320px 0px' },
    )
    this.visible = new Observer((entries) => {
      for (const e of entries) this.nodes.get(e.target)?.update(e.isIntersecting)
    })
    for (const event of ['focus', 'blur']) win.addEventListener(event, this.refresh, { signal })
    win.document.addEventListener('visibilitychange', this.refresh, { signal })
    win.addEventListener(
      'beforeprint',
      () => {
        this.printing = true
        this.refresh()
        this.nodes.forEach((s) => s.player?.print())
      },
      { signal },
    )
    win.addEventListener(
      'afterprint',
      () => {
        this.printing = false
        this.nodes.forEach((s) => s.player?.restore())
        this.refresh()
      },
      { signal },
    )
  }
  private expanded?: Slot
  setExpanded(slot?: Slot) {
    this.expanded = slot
    this.refresh()
  }
  activeFor(slot: Slot) {
    return (
      (!this.expanded || this.expanded === slot) &&
      !this.printing &&
      !this.win.document.hidden &&
      this.win.document.hasFocus()
    )
  }
  refresh = () => this.nodes.forEach((slot) => slot.update())
  add(slot: Slot) {
    this.nodes.set(slot.anchor, slot)
    this.near.observe(slot.anchor)
    this.visible.observe(slot.anchor)
  }
  swap(slot: Slot, next: HTMLElement) {
    const old = slot.anchor
    this.near.unobserve(old)
    this.visible.unobserve(old)
    this.nodes.delete(old)
    old.replaceWith(next)
    slot.anchor = next
    this.add(slot)
  }
  remove(slot: Slot) {
    this.near.unobserve(slot.anchor)
    this.visible.unobserve(slot.anchor)
    this.nodes.delete(slot.anchor)
    if (!this.nodes.size) {
      this.listeners.abort()
      this.done()
    }
  }
  claim(slot: Slot) {
    const view = slot.anchor.closest('.workspace-leaf')
    for (const other of this.nodes.values()) {
      if (other !== slot && other.anchor.closest('.workspace-leaf') === view) {
        other.resume = false
        if (other.player?.playing) other.player.pause()
      }
    }
  }
}

class Slot {
  player?: Player
  resume = false
  anchor: HTMLElement
  readonly alias: string | null
  private release?: () => void
  private version = 0
  private timer?: number
  private near = false
  private visible = false
  offset?: number
  position?: number
  study?: StudyState
  private file?: TFile
  private destroyed = false
  private unsupported = false

  constructor(
    private plugin: InteractiveSVG,
    private viewport: Viewport,
    private el: HTMLElement,
    readonly path: string,
    private source: string,
    private editor?: EditorView,
  ) {
    this.alias = el.getAttribute('alt')
    this.anchor = el
    viewport.add(this)
  }

  uses(file: TFile, old?: string) {
    const name = this.path
      .split('/')
      .pop()!
      .replace(/\.svg$/i, '.html')
    return (
      file === this.file ||
      file.name === name ||
      old?.split('/').pop() === name ||
      file.name === this.path.split('/').pop()
    )
  }

  nearby(near: boolean) {
    this.near = near
    window.clearTimeout(this.timer)
    if (near) {
      if (!this.release && !this.unsupported) void this.load()
    } else if (this.release) {
      this.timer = window.setTimeout(() => {
        if (!this.player?.focused) this.clear(true)
      }, 5000)
    }
  }

  update(visible = this.visible) {
    this.visible = visible
    const doc = this.anchor.ownerDocument
    this.player?.update(
      visible || this.player.focused,
      this.viewport.activeFor(this),
      doc.body.classList.contains('theme-dark'),
    )
  }

  private async load() {
    const { app, store } = this.plugin
    const file = app.metadataCache.getFirstLinkpathDest(this.path, this.source)
    if (!file) return
    const version = ++this.version
    const sidecar =
      file.extension.toLowerCase() === 'svg' ? app.vault.getFileByPath(file.path.slice(0, -3) + 'html') : null
    for (const target of sidecar ? [sidecar, file] : [file]) {
      this.file = target
      const lease = store.acquire(target)
      this.release = lease.release
      const diagram = await lease.result
      if (version !== this.version) return
      if (!diagram) {
        this.release()
        this.release = undefined
        continue
      }
      const doc = this.anchor.ownerDocument
      const width = Number(this.el.getAttribute('width'))
      const player = (this.player = new Player(
        doc,
        diagram,
        {
          claim: () => this.viewport.claim(this),
          focus: (open) => {
            this.viewport.setExpanded(open ? this : undefined)
            // Closing after the offscreen timer expired must still release the drawing.
            if (!open && !this.near && !this.destroyed && this.player) this.nearby(false)
          },
          exit: (dir) => this.exit(dir),
          menu: (event, svg, index, study) =>
            pictureMenu(
              app,
              target,
              event,
              svg,
              embedAt(diagram, file.path, index, width),
              diagram.frames.length > 1
                ? () => this.plugin.exports.open(app, file.basename, diagram, study)
                : undefined,
            ),
        },
        this.position,
        this.study,
        target.basename,
        this.alias,
      ))
      if (width > 0) player.root.style.width = Math.min(diagram.width, width) + 'px'
      if (this.anchor.tagName === 'IFRAME') {
        const wrapper = doc.createElement('span')
        wrapper.className = 'isvg-frame'
        this.viewport.swap(this, wrapper)
      }
      this.anchor.classList.add('isvg-host')
      this.anchor.querySelector(':scope > .isvg-spacer')?.remove()
      this.anchor.append(player.root)
      this.update()
      if (this.resume) {
        this.resume = false
        player.toggle()
      }
      return
    }
    this.unsupported = true
    this.restore()
  }

  private exit(dir: number) {
    if (this.editor) {
      const view = this.editor
      const line = view.state.doc.lineAt(view.posAtDOM(this.anchor))
      const next = view.state.doc.line(Math.min(view.state.doc.lines, Math.max(1, line.number + dir)))
      view.dispatch({ selection: { anchor: dir < 0 ? next.to : next.from } })
      view.focus()
    } else this.anchor.closest<HTMLElement>('.markdown-preview-view')?.focus()
  }

  reload() {
    this.unsupported = false
    this.clear(false)
    if (this.near) void this.load()
  }

  private restore() {
    this.anchor.classList.remove('isvg-host')
    this.anchor.querySelector(':scope > .isvg-spacer')?.remove()
    if (this.el !== this.anchor && !this.destroyed) this.viewport.swap(this, this.el)
  }

  private clear(keepSpace: boolean) {
    ++this.version
    if (this.player) {
      this.resume = this.player.playing
      this.position = Math.round(this.player.position)
      this.study = this.player.snapshot()
      if (keepSpace) {
        const spacer = this.anchor.ownerDocument.createElement('span')
        spacer.className = 'isvg-spacer'
        spacer.style.height = this.player.root.offsetHeight + 'px'
        this.anchor.append(spacer)
      }
      const player = this.player
      this.player = undefined
      player.destroy()
    }
    this.release?.()
    this.release = undefined
    if (!keepSpace) this.restore()
  }

  destroy() {
    if (this.destroyed) return
    this.destroyed = true
    window.clearTimeout(this.timer)
    this.viewport.remove(this)
    this.plugin.slots.delete(this.el)
    this.clear(false)
    if (this.el !== this.anchor) this.anchor.replaceWith(this.el)
  }
}

import type { Player } from './player'

const SPEEDS = [0.25, 0.5, 1, 2]
const ICON = {
  close: 'M4 4l8 8M12 4l-8 8',
  clear: 'M5 5l6 6M11 5l-6 6',
  move: 'M8 3v7M5 7.5l3 3 3-3M4 13.5h8',
  loop: 'M3.5 6h9l-2.5-2.5M12.5 10h-9L6 12.5',
}
let ids = 0

/**
 * The expanded view of a diagram. It borrows the player's own element, so there is
 * one drawing, one clock and one keyboard, wherever the diagram is shown. Nothing
 * here runs per frame: the marks and buttons change only in refresh().
 *
 * The dialog is shown without the top layer. Obsidian's menus, tooltips and command
 * palette are appended to the body and would otherwise end up underneath it.
 */
export function installFocus(player: Player, title: string, onChange?: (open: boolean) => void) {
  const { root, scene } = player
  const doc = root.ownerDocument
  const win = doc.defaultView!
  const slider = root.querySelector<HTMLElement>('.isvg-range')
  const track = root.querySelector<HTMLElement>('.isvg-track')
  const last = Number(slider?.getAttribute('aria-valuemax')) || 0

  function make<K extends keyof HTMLElementTagNameMap>(
    tag: K,
    name: string,
    ...children: (Node | string)[]
  ): HTMLElementTagNameMap[K] {
    const el = doc.createElement(tag)
    el.className = name
    el.append(...children)
    return el
  }
  function icon(shape: string) {
    const ns = 'http://www.w3.org/2000/svg'
    const svg = doc.createElementNS(ns, 'svg')
    svg.setAttribute('viewBox', '0 0 16 16')
    svg.setAttribute('class', 'isvg-icon')
    svg.setAttribute('aria-hidden', 'true')
    const path = doc.createElementNS(ns, 'path')
    path.setAttribute('d', shape)
    svg.append(path)
    return { svg, path }
  }
  function button(name: string, label: string, act: () => void, ...children: (Node | string)[]) {
    const el = make('button', name, ...children)
    el.type = 'button'
    if (label) el.setAttribute('aria-label', label)
    el.onclick = act
    return el
  }

  // After the controls: the player's styles rely on the scene and controls being neighbours.
  const expand = button('isvg-expand', 'Expand diagram (F)', () => toggle())
  root.append(expand)

  // A and B stand on the rail like the ends of a dimension line; looping draws the line.
  let marks: Record<'a' | 'b' | 'loop', HTMLElement> | undefined
  function mark() {
    const { a, b } = player
    if (!track || !last || (!marks && a === undefined && b === undefined)) return
    if (!marks) {
      marks = {
        a: make('span', 'isvg-mark', 'A'),
        b: make('span', 'isvg-mark', 'B'),
        loop: make('span', 'isvg-between'),
      }
      track.append(marks.loop, marks.a, marks.b)
    }
    const at = (index: number) => (100 * index) / last + '%'
    const swapped = a !== undefined && b !== undefined && a > b
    for (const which of ['a', 'b'] as const) {
      const index = player[which]
      marks[which].hidden = index === undefined
      if (index === undefined) continue
      marks[which].style.left = at(index)
      // Letters hang outwards, so two close settings never print over each other.
      marks[which].classList.toggle('isvg-before', (which === 'a') !== swapped)
    }
    marks.loop.hidden = !player.looping || a === undefined || b === undefined
    if (!marks.loop.hidden) {
      marks.loop.style.left = at(Math.min(a!, b!))
      marks.loop.style.width = at(Math.abs(a! - b!))
    }
  }

  interface View {
    dialog: HTMLDialogElement
    panel: HTMLElement
    stage: HTMLElement
    close: HTMLElement
    refresh(): void
    refreshPins(): void
  }
  let view: View | undefined

  function slot(which: 'a' | 'b') {
    const letter = which.toUpperCase()
    const text = make('span', 'isvg-pin-value')
    const main = button(
      'isvg-recall',
      '',
      () => (player[which] === undefined ? player.pin(which) : player.recall(which)),
      make('span', 'isvg-letter', letter),
      text,
    )
    const { svg, path } = icon(ICON.move)
    const set = button(
      'isvg-set',
      '',
      () => {
        player.pin(which)
        // The button goes when its mark does. Leave the keyboard beside it.
        if (player[which] === undefined) main.focus({ preventScroll: true })
      },
      svg,
    )
    const el = make('span', 'isvg-pin', main, set)
    el.dataset.pin = which
    const refreshAction = () => {
      const here = player[which] === Math.round(player.position)
      set.setAttribute('aria-label', here ? `Clear ${letter}` : `Move ${letter} to this setting`)
      path.setAttribute('d', here ? ICON.clear : ICON.move)
    }
    return {
      el,
      refreshAction,
      refresh() {
        const index = player[which]
        const empty = index === undefined
        const value = empty ? '' : player.formatValue(index).trim()
        el.classList.toggle('isvg-empty', empty)
        text.textContent = empty ? 'Set' : value
        main.setAttribute('aria-label', empty ? `Set ${letter} to this setting` : `Show ${letter}: ${value}`)
        refreshAction()
      },
    }
  }

  function tools() {
    const a = slot('a')
    const b = slot('b')
    const loop = button(
      'isvg-loop',
      'Loop between A and B',
      () => player.setLoop(!player.looping),
      icon(ICON.loop).svg,
    )
    const compare = make('span', 'isvg-compare', a.el, loop, b.el)
    // Room for the longest value, so setting A does not push B along.
    let widest = 3
    for (let i = 0; i <= last; i++) widest = Math.max(widest, player.formatValue(i).trim().length)
    compare.style.setProperty('--isvg-chars', String(Math.min(widest, 14)))

    const name = 'isvg-speed-' + ++ids
    const speeds = SPEEDS.map((speed) => {
      const input = make('input', '')
      input.type = 'radio'
      input.name = name
      input.value = String(speed)
      input.setAttribute('aria-label', speed + ' times speed')
      input.onchange = () => player.setSpeed(speed)
      return { speed, input, el: make('label', 'isvg-speed', input, make('span', '', speed + '×')) }
    })
    const speed = make('span', 'isvg-speeds', ...speeds.map((s) => s.el))
    speed.setAttribute('role', 'radiogroup')
    speed.setAttribute('aria-label', 'Speed')

    const el = make('div', 'isvg-tools', compare, speed)
    const refresh = () => {
      a.refresh()
      b.refresh()
      loop.disabled = player.a === undefined || player.b === undefined || player.a === player.b
      loop.setAttribute('aria-pressed', String(player.looping))
      for (const s of speeds) s.input.checked = s.speed === player.speed
    }
    return {
      el,
      refresh,
      refreshPins() {
        a.refreshAction()
        b.refreshAction()
      },
    }
  }

  function build(): View {
    const heading = make('span', 'isvg-title', title || 'Diagram')
    heading.id = 'isvg-title-' + ++ids
    const delta = make('span', 'isvg-delta')
    const close = button('isvg-close', 'Close', () => hide(), icon(ICON.close).svg)
    const stage = make('div', 'isvg-stage')
    const panel = make('div', 'isvg-panel', make('div', 'isvg-head', heading, delta, close), stage)
    const foot = last ? tools() : undefined
    if (foot) panel.append(foot.el)

    const dialog = make('dialog', 'isvg-focus', panel)
    dialog.tabIndex = -1
    dialog.setAttribute('aria-labelledby', heading.id)
    dialog.setAttribute('aria-modal', 'true')
    // Only Escape is taken; every other key keeps its native meaning in here.
    dialog.onkeydown = (e) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      e.preventDefault()
      e.stopPropagation()
      hide()
    }
    // Obsidian has closed its menu by the time Escape arrives here. That press was
    // for the menu, so it should not take the diagram away as well.
    dialog.addEventListener('contextmenu', () => (menu = true), true)
    dialog.addEventListener(
      'keydown',
      (e) => {
        if (menu && e.key === 'Escape') {
          e.preventDefault()
          e.stopPropagation()
        }
        if (!e.key.startsWith('Arrow')) menu = false
      },
      true,
    )
    // A drag that ends outside the panel is not a press on the backdrop.
    let outside = false
    dialog.addEventListener('pointerdown', (e) => (outside = e.target === dialog), true)
    dialog.onclick = (e) => {
      if (outside && e.target === dialog) hide()
    }
    return {
      dialog,
      panel,
      stage,
      close,
      refresh() {
        foot?.refresh()
        const diff = player.delta
        delta.hidden = !diff
        delta.textContent = diff ? 'B − A = ' + diff : ''
      },
      refreshPins: () => foot?.refreshPins(),
    }
  }

  let holder: HTMLElement | undefined
  let covered: HTMLElement[] = []
  let menu = false
  const pressed = () => {
    menu = false
  }

  // Moving an element drops its pointer capture without telling it.
  function letGo() {
    if (!player.playing && root.querySelector(':active')) player.pause()
  }

  function show() {
    if (holder || !root.isConnected) return
    letGo()
    const { dialog, panel, stage, close, refresh } = (view ??= build())
    const from = scene.getBoundingClientRect()
    const natural = scene.querySelector('svg')?.viewBox?.baseVal?.width || from.width
    dialog.style.setProperty('--isvg-width', String(natural || 600))
    dialog.style.setProperty('--isvg-ratio', String(from.width / from.height || 1.5))

    holder = make('span', 'isvg-spacer isvg-holder')
    holder.style.width = root.offsetWidth + 'px'
    holder.style.height = root.offsetHeight + 'px'
    root.replaceWith(holder)
    stage.append(root)
    refresh()
    covered = (Array.from(doc.body.children) as HTMLElement[]).filter((el) => !el.inert)
    doc.body.append(dialog)
    dialog.show()
    onChange?.(true)
    for (const el of covered) el.inert = true
    ;(slider ?? close).focus({ preventScroll: true })
    win.addEventListener('beforeprint', hide)
    win.addEventListener('pointerdown', pressed, true)

    // The panel grows out of the note with the drawing in register. One composited
    // animation; the drawing itself is neither measured nor redrawn on the way.
    if (win.matchMedia('(prefers-reduced-motion: reduce)').matches || !from.width) return
    const to = scene.getBoundingClientRect()
    const box = panel.getBoundingClientRect()
    if (!to.width || from.bottom < 0 || from.top > win.innerHeight) return
    const scale = from.width / to.width
    const x = from.left - box.left - scale * (to.left - box.left)
    const y = from.top - box.top - scale * (to.top - box.top)
    panel.animate?.(
      [
        { transform: `translate(${x}px, ${y}px) scale(${scale})`, opacity: 0.4 },
        { opacity: 1, offset: 0.4 },
        { transform: 'none', opacity: 1 },
      ],
      { duration: 240, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' },
    )
  }

  function put(focus: boolean) {
    if (!holder || !view) return
    letGo()
    win.removeEventListener('beforeprint', hide)
    win.removeEventListener('pointerdown', pressed, true)
    menu = false
    for (const el of covered) el.inert = false
    covered = []
    holder.replaceWith(root)
    holder = undefined
    view.dialog.close()
    view.dialog.remove()
    view = undefined
    onChange?.(false)
    if (focus) (slider ?? expand).focus({ preventScroll: true })
  }
  function hide() {
    put(true)
  }
  function toggle() {
    if (holder) hide()
    else show()
  }

  mark()
  return {
    toggle,
    /** Puts the player back where it was, without taking the focus. */
    destroy() {
      put(false)
      view = undefined
      expand.remove()
    },
    get open() {
      return !!holder
    },
    refreshPins() {
      view?.refreshPins()
    },
    refresh() {
      mark()
      if (holder) view!.refresh()
    },
  }
}

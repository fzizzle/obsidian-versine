import { FileSystemAdapter, Menu, Notice, type App, type TFile } from 'obsidian'

function serialize(svg: SVGSVGElement) {
  const copy = svg.cloneNode(true) as SVGSVGElement
  const paper = svg.ownerDocument
    .defaultView!.getComputedStyle(svg)
    .getPropertyValue('--background-primary')
    .trim()
  for (const node of [copy, ...copy.querySelectorAll('*')]) {
    for (const key of ['fill', 'stroke']) {
      if (node.getAttribute(key)?.startsWith('var(')) node.setAttribute(key, paper || '#ffffff')
    }
  }
  return new Blob([new XMLSerializer().serializeToString(copy)], { type: 'image/svg+xml' })
}

async function copyPicture(doc: Document, blob: Blob) {
  const image = doc.createElement('img')
  const url = URL.createObjectURL(blob)
  try {
    image.src = url
    await image.decode()
    const canvas = doc.createElement('canvas')
    const scale = Math.min(2, 4096 / Math.max(image.naturalWidth, image.naturalHeight))
    canvas.width = Math.max(1, image.naturalWidth * scale)
    canvas.height = Math.max(1, image.naturalHeight * scale)
    canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height)
    const png = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject())),
    )
    await doc.defaultView!.navigator.clipboard.write([new ClipboardItem({ 'image/png': png })])
    new Notice('Picture copied')
  } finally {
    URL.revokeObjectURL(url)
  }
}

export function pictureMenu(
  app: App,
  file: TFile,
  event: MouseEvent,
  svg: SVGSVGElement,
  embed?: string,
  animate?: () => void,
) {
  const doc = svg.ownerDocument
  const menu = new Menu()
  if (embed) {
    menu.addItem((item) =>
      item
        .setTitle('Copy embed at this value')
        .setIcon('link')
        .onClick(async () => {
          try {
            await doc.defaultView!.navigator.clipboard.writeText(embed)
            new Notice('Diagram embed copied')
          } catch {
            new Notice('Could not copy the diagram embed.')
          }
        }),
    )
  }
  menu.addItem((i) =>
    i
      .setTitle('Copy picture')
      .setIcon('copy')
      .onClick(() =>
        copyPicture(doc, serialize(svg)).catch(() => {
          new Notice('Unable to copy the picture. Try saving the SVG.')
        }),
      ),
  )
  menu.addItem((i) =>
    i
      .setTitle('Save picture as SVG…')
      .setIcon('download')
      .onClick(() => {
        const link = doc.createElement('a')
        link.href = URL.createObjectURL(serialize(svg))
        link.download = file.basename + '.svg'
        link.click()
        window.setTimeout(() => URL.revokeObjectURL(link.href), 10000)
      }),
  )
  if (animate) menu.addItem((i) => i.setTitle('Export animated GIF…').setIcon('film').onClick(animate))
  const adapter = app.vault.adapter
  if (adapter instanceof FileSystemAdapter) {
    menu.addItem((i) =>
      i
        .setTitle('Open in browser')
        .setIcon('external-link')
        .onClick(() => {
          void require('electron').shell.openPath(adapter.getFullPath(file.path))
        }),
    )
  }
  menu.showAtMouseEvent(event)
}

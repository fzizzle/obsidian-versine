import type { TFile, Vault } from 'obsidian'
import type { Drawing as Diagram } from './packed'

declare const WORKER_SOURCE: string

interface Entry {
  promise: Promise<Diagram | null>
  users: number
  stamp: number
}

// One sequential queue bounds peak source data, even when a long note opens.
// An outstanding lease owns the diagram. No cache remains after the last release.
export class Store {
  private entries = new Map<TFile, Entry>()
  private tail = Promise.resolve()
  private worker?: Worker
  private idle?: number
  private abort?: () => void
  private closed = false

  constructor(private vault: Vault) {}

  acquire(file: TFile) {
    let entry = this.entries.get(file)
    if (!entry || entry.stamp !== file.stat.mtime) {
      const current = { users: 0, stamp: file.stat.mtime } as Entry
      const valid = () => !this.closed && current.users > 0 && this.entries.get(file) === current
      current.promise = this.tail
        .then(async () => {
          if (!valid() || file.stat.size > 4 * 1024 * 1024) return null
          const data = await this.vault.readBinary(file)
          if (!valid()) return null
          return this.parse(data)
        })
        .catch(() => null)
      this.tail = current.promise.then(() => {})
      this.entries.set(file, (entry = current))
    }
    entry.users++
    return {
      result: entry.promise,
      release: () => {
        if (--entry.users === 0 && this.entries.get(file) === entry) this.entries.delete(file)
      },
    }
  }

  invalidate(file: TFile) {
    this.entries.delete(file)
  }

  private parse(bytes: ArrayBuffer): Promise<Diagram | null> {
    window.clearTimeout(this.idle)
    if (!this.worker) {
      const url = URL.createObjectURL(new Blob([WORKER_SOURCE], { type: 'text/javascript' }))
      try {
        this.worker = new Worker(url)
      } finally {
        URL.revokeObjectURL(url)
      }
    }
    const worker = this.worker
    return new Promise((resolve) => {
      const finish = (diagram: Diagram | null) => {
        window.clearTimeout(timeout)
        worker.onmessage = worker.onerror = worker.onmessageerror = null
        this.abort = undefined
        if (!this.closed) this.idle = window.setTimeout(() => this.terminate(), 1800)
        resolve(diagram)
      }
      this.abort =
        worker.onerror =
        worker.onmessageerror =
          () => {
            this.terminate()
            finish(null)
          }
      const timeout = window.setTimeout(this.abort, 8000)
      worker.onmessage = (event) => finish(event.data)
      try {
        worker.postMessage(bytes, [bytes])
      } catch {
        this.abort()
      }
    })
  }

  private terminate() {
    this.worker?.terminate()
    this.worker = undefined
  }

  destroy() {
    this.closed = true
    this.entries.clear()
    this.abort?.()
    window.clearTimeout(this.idle)
    this.terminate()
  }
}

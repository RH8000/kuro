import type { DataTopic, IpcEvent, IpcEvents } from '@shared/ipc'

type Listener = <E extends IpcEvent>(event: E, payload: IpcEvents[E]) => void

/** Carries news from the services to whoever is listening, which is normally the window. */
export class EventHub {
  private readonly listeners = new Set<Listener>()

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  emit<E extends IpcEvent>(event: E, payload: IpcEvents[E]): void {
    for (const listener of this.listeners) listener(event, payload)
  }

  /** Tells the interface which parts of its data are out of date. */
  changed(topics: DataTopic[], mangaIds?: string[]): void {
    this.emit('data:changed', { topics, mangaIds })
  }
}

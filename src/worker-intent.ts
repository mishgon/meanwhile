export type IntentState = 'waiting' | 'dispatching' | 'accepted' | 'reconsider' | 'uncertain';
export type IntentEntry = {
  id: string;
  state: IntentState;
} & ({ kind: 'create'; cwd?: string; sessionId?: string } |
     { kind: 'send'; sessionId: string; message: string });

/** Journal worker operations across sign-in and uncertain RPC acknowledgement. */
export class WorkerIntent {
  private readonly intents = new Map<string, IntentEntry>();
  private readonly enqueued = new Set<string>();
  private running?: Promise<void>;
  private stopped = false;

  constructor(
    entries: readonly IntentEntry[],
    private readonly append: (entry: IntentEntry) => void,
    private readonly create: (cwd?: string) => Promise<string>,
    private readonly deliver: (entry: IntentEntry) => void,
    delivered: Iterable<string> = [],
  ) {
    for (const entry of entries) this.intents.set(entry.id, entry);
    for (const id of delivered) this.enqueued.add(id);
    for (const entry of this.intents.values()) {
      if (entry.state === 'dispatching') this.save({ ...entry, state: 'uncertain' });
    }
  }

  stop(): void { this.stopped = true; }

  get entries(): readonly IntentEntry[] { return [...this.intents.values()]; }
  get waiting(): boolean { return this.entries.some(entry => entry.state === 'waiting'); }

  private save(entry: IntentEntry) {
    this.append(entry);
    this.intents.set(entry.id, entry);
  }

  defer(entry: IntentEntry): void {
    if (!this.intents.has(entry.id)) this.save(entry);
  }

  private enqueue(entry: IntentEntry) {
    if (this.enqueued.has(entry.id)) return;
    this.enqueued.add(entry.id);
    this.deliver(entry);
  }

  recover(): void {
    for (const entry of this.intents.values()) {
      if (entry.state === 'accepted' || entry.state === 'reconsider' || entry.state === 'uncertain') {
        this.enqueue(entry);
      }
    }
  }

  resume(): Promise<void> {
    if (this.running) return this.running;
    this.running = (async () => {
      for (const entry of this.intents.values()) {
        if (this.stopped) return;
        if (entry.state !== 'waiting') continue;
        if (entry.kind === 'send') {
          const next = { ...entry, state: 'reconsider' } as const;
          this.save(next);
          this.enqueue(next);
          continue;
        }
        this.save({ ...entry, state: 'dispatching' });
        let sessionId: string;
        try {
          sessionId = await this.create(entry.cwd);
        } catch {
          if (this.stopped) return;
          const next = { ...entry, state: 'uncertain' } as const;
          this.save(next);
          this.enqueue(next);
          continue;
        }
        if (this.stopped) return;
        const next = { ...entry, state: 'accepted', sessionId } as const;
        this.save(next);
        this.enqueue(next);
      }
    })().finally(() => { this.running = undefined; });
    return this.running;
  }
}

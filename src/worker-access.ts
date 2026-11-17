/** Bridges worker account checks and sign-in completion to the coordinator extension. */
export class WorkerAccess {
  private continuation?: () => Promise<void>;
  constructor(
    readonly status: () => Promise<'signed-in' | 'signed-out'>,
    readonly request: () => void,
    readonly unavailable: (reason: unknown) => void,
  ) {}

  setContinuation(continuation: () => Promise<void>): void { this.continuation = continuation; }
  async signedIn(): Promise<void> { await this.continuation?.(); }
}

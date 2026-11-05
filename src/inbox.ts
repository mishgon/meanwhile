export class Inbox<T> {
  private readonly events: T[] = [];
  private wake?: () => void;

  get empty(): boolean { return this.events.length === 0; }

  push(event: T): void {
    this.events.push(event);
    this.wake?.();
  }

  interrupt(): void {
    this.wake?.();
  }

  async wait(signal?: AbortSignal): Promise<T[]> {
    signal?.throwIfAborted();
    if (this.wake) throw new Error('Another wait is already pending');
    if (this.events.length === 0) {
      await new Promise<void>((resolve, reject) => {
        const cleanup = () => {
          this.wake = undefined;
          signal?.removeEventListener('abort', abort);
        };
        const abort = () => {
          cleanup();
          reject(signal?.reason);
        };
        this.wake = () => {
          cleanup();
          resolve();
        };
        signal?.addEventListener('abort', abort, { once: true });
      });
    }
    signal?.throwIfAborted();
    return this.events.splice(0);
  }
}

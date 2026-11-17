/** Serializes flows which share the OAuth callback port. */
export class AuthLease {
  private current?: number;
  private sequence = 0;

  acquire(_owner: 'worker' | 'coordinator'): number {
    if (this.current !== undefined) throw new Error('Finish or cancel the other sign-in, then try again.');
    return this.current = ++this.sequence;
  }

  owns(attempt: number): boolean { return this.current === attempt; }

  release(attempt: number): void {
    if (this.current === attempt) this.current = undefined;
  }
}

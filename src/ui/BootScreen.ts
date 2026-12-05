/**
 * Drives the boot screen that index.html paints before any script runs:
 * progress, what is happening, a note when building takes long, and errors
 * (no WebGL 2, a failed fetch) instead of a stuck bar.
 */
export class BootScreen {
  private readonly root: HTMLElement | null;
  private readonly bar: HTMLElement | null;
  private readonly message: HTMLElement | null;
  private readonly note: HTMLElement | null;
  private slowTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(doc: Document = document) {
    this.root = doc.getElementById('boot');
    this.bar = this.root?.querySelector<HTMLElement>('[data-boot="bar"]') ?? null;
    this.message = this.root?.querySelector<HTMLElement>('[data-boot="message"]') ?? null;
    this.note = this.root?.querySelector<HTMLElement>('[data-boot="note"]') ?? null;
    this.slowTimer = setTimeout(() => {
      this.setNote('Still building the campus. Large maps take a little longer on the first visit.');
    }, 12000);
  }

  /** `fraction` 0..1; `busy` keeps the shimmer while the main thread works. */
  setProgress(fraction: number, message: string, busy = true): void {
    if (this.bar) {
      this.bar.style.width = `${Math.round(Math.max(0.04, Math.min(1, fraction)) * 100)}%`;
      this.bar.classList.toggle('busy', busy);
    }
    if (this.message) this.message.textContent = message;
  }

  setNote(text: string): void {
    if (this.note) this.note.textContent = text;
  }

  fail(message: string, detail = 'Reload the page to try again.'): void {
    this.clearTimer();
    this.root?.classList.add('failed');
    if (this.message) this.message.textContent = message;
    this.setNote(detail);
  }

  /** Fade out and remove. */
  done(): void {
    this.clearTimer();
    if (!this.root) return;
    this.setProgress(1, 'Ready', false);
    this.root.classList.add('done');
    setTimeout(() => this.root?.remove(), 900);
  }

  private clearTimer(): void {
    if (this.slowTimer) clearTimeout(this.slowTimer);
    this.slowTimer = null;
  }
}

/** WebGL 2 is required (three r0.187); say so up front instead of failing later. */
export function hasWebGL2(doc: Document = document): boolean {
  try {
    const c = doc.createElement('canvas');
    return Boolean(c.getContext('webgl2'));
  } catch {
    return false;
  }
}

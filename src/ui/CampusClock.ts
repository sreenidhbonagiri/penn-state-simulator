/** Wall-clock time at University Park (America/New_York), e.g. { time: "6:39 PM", zone: "EST" }. */
export function formatEasternTime(date: Date): { time: string; zone: 'EST' | 'EDT'; weekday: string } {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
    weekday: 'short',
    timeZoneName: 'short',
  }).formatToParts(date);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  const zone = get('timeZoneName') === 'EDT' ? 'EDT' : 'EST';
  return { time: `${get('hour')}:${get('minute')} ${get('dayPeriod').toUpperCase()}`, zone, weekday: get('weekday') };
}

/** Live Eastern clock, centred at the top of the screen while playing. */
export class CampusClock {
  readonly root: HTMLElement;
  private readonly timeEl: HTMLElement;
  private readonly subEl: HTMLElement;
  private timer: number | null = null;

  constructor(parent: HTMLElement) {
    this.root = document.createElement('div');
    this.root.className = 'campus-clock hidden';
    this.root.setAttribute('aria-live', 'off');
    this.root.innerHTML = `<div class="campus-clock-time"></div><div class="campus-clock-sub"></div>`;
    this.timeEl = this.root.querySelector('.campus-clock-time')!;
    this.subEl = this.root.querySelector('.campus-clock-sub')!;
    parent.appendChild(this.root);
    this.tick();
  }

  private tick = (): void => {
    const t = formatEasternTime(new Date());
    this.timeEl.textContent = t.time;
    this.subEl.textContent = `${t.weekday} · ${t.zone} · University Park`;
  };

  setVisible(visible: boolean): void {
    this.root.classList.toggle('hidden', !visible);
    if (visible && this.timer === null) {
      this.tick();
      this.timer = window.setInterval(this.tick, 1000);
    } else if (!visible && this.timer !== null) {
      window.clearInterval(this.timer);
      this.timer = null;
    }
  }

  dispose(): void {
    if (this.timer !== null) window.clearInterval(this.timer);
    this.root.remove();
  }
}

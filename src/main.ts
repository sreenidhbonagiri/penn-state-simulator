import './styles.css';
import { inject } from '@vercel/analytics';
import { Game } from './game/Game';
import { BootScreen, hasWebGL2 } from './ui/BootScreen';

// Vercel Web Analytics: cookieless visitor and page-view counts on the
// deployed site (a no-op elsewhere; in dev it only logs to the console).
inject();

async function main(): Promise<void> {
  const boot = new BootScreen();
  const canvas = document.querySelector<HTMLCanvasElement>('#game-canvas');
  const uiRoot = document.querySelector<HTMLElement>('#ui-root');

  if (!canvas || !uiRoot) {
    boot.fail('The page is missing its game canvas.', 'Reload the page; if this persists the build is broken.');
    return;
  }
  if (!hasWebGL2()) {
    boot.fail(
      'This browser cannot run WebGL 2, which the campus needs.',
      'Try a recent Chrome, Edge, Firefox or Safari with hardware acceleration turned on.',
    );
    return;
  }

  try {
    const existing = (window as Window & { __pennStateGame?: Game }).__pennStateGame;
    existing?.dispose();
    const game = await Game.create({ canvas, uiRoot, boot });
    (window as Window & { __pennStateGame?: Game }).__pennStateGame = game;
    // Fade the boot screen once the first title frame is on screen.
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        performance.mark('psu:title-shown');
        boot.done();
      }),
    );
  } catch (error) {
    // Game.create already reported data failures on the boot screen.
    const message = error instanceof Error ? error.message : 'Unknown error.';
    if (!document.getElementById('boot')?.classList.contains('failed')) {
      boot.fail(`The campus failed to start: ${message}`);
    }
    console.error(error);
  }
}

void main();

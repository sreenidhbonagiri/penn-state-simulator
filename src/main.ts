import './styles.css';
import { Game } from './game/Game';

function showBootstrapError(message: string): void {
  const uiRoot = document.querySelector<HTMLElement>('#ui-root');
  if (!uiRoot) {
    document.body.textContent = message;
    return;
  }
  uiRoot.innerHTML = `
    <section class="overlay error-screen">
      <div class="panel">
        <h1>Unable to start</h1>
        <p class="subtitle">${message}</p>
      </div>
    </section>
  `;
}

async function main(): Promise<void> {
  const canvas = document.querySelector<HTMLCanvasElement>('#game-canvas');
  const uiRoot = document.querySelector<HTMLElement>('#ui-root');

  if (!canvas || !uiRoot) {
    showBootstrapError('Missing #game-canvas or #ui-root in index.html.');
    return;
  }

  try {
    const existing = (window as Window & { __pennStateGame?: Game }).__pennStateGame;
    existing?.dispose();
    const game = await Game.create({ canvas, uiRoot });
    (window as Window & { __pennStateGame?: Game }).__pennStateGame = game;
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : 'WebGL initialization failed for an unknown reason.';
    // Game.create already paints the HUD error for data failures; keep a fallback.
    if (!uiRoot.querySelector('.error-screen:not(.hidden)')) {
      showBootstrapError(message);
    }
    console.error(error);
  }
}

void main();

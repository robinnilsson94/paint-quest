import { NeutralToneMapping, PerspectiveCamera, WebGLRenderer } from 'three';
import { Keeper } from './gallery/keeper';
import { setupGallery } from './gallery/page';
import { setupMouse } from './mouse';
import { Painter } from './painter';
import { Label } from './scene/label';
import { NOTE } from './scene/layout';
import { Studio } from './scene/studio';
import { Controls } from './xr/controls';
import './style.css';

const status = document.querySelector<HTMLParagraphElement>('#status')!;
const enter = document.querySelector<HTMLButtonElement>('#enter')!;

async function start(): Promise<void> {
  // Bara under utveckling: ett simulerat headset med ?emulate.
  if (import.meta.env.DEV && location.search.includes('emulate')) await (await import('./dev/emulate')).emulate();

  const renderer = new WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.toneMapping = NeutralToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.xr.enabled = true;
  renderer.xr.setReferenceSpaceType('local-floor');
  renderer.xr.setFramebufferScaleFactor(1.2);
  document.body.prepend(renderer.domElement);

  const camera = new PerspectiveCamera(45, 1, 0.02, 20);
  const studio = new Studio(renderer);
  const painter = new Painter(studio, renderer);
  const saveFailed = (error: unknown): void => {
    console.error(error);
    status.textContent = `Målningen kunde inte sparas eller öppnas: ${error instanceof Error ? error.message : error}`;
    controls.say('Målningen kunde inte sparas');
  };
  const keeper = new Keeper(studio.canvas.surface, saveFailed);
  /** Ny duk och rent vatten. Penslarna behåller sin färg. */
  const renew = (): void => {
    keeper.fresh().then((saved) => {
      painter.cup.clear();
      controls.say(saved ? 'Ny duk. Den förra är sparad.' : 'Ny duk');
    }).catch(saveFailed);
  };
  const save = (): void => {
    keeper.save().then((saved) => controls.say(saved ? 'Målningen är sparad' : 'Inget nytt att spara')).catch(saveFailed);
  };
  const controls = new Controls(renderer, studio, painter, { renew, save });
  setupGallery(keeper, saveFailed);
  // Sidan kan stängas när som helst, till exempel när headsetet tas av.
  document.addEventListener('visibilitychange', () => { if (document.hidden) keeper.save().catch(saveFailed); });

  const desk = (): void => {
    const aspect = innerWidth / innerHeight;
    studio.setup.position.set(0, 0, 0);
    studio.setup.rotation.set(0, 0, 0);
    camera.fov = 45;
    camera.aspect = aspect;
    const distance = aspect > 1.5 ? 1 : 1.5 / aspect;
    camera.position.set(0.02, 0.16 + 0.42 * distance, 0.02 + 0.78 * distance);
    camera.lookAt(0.02, 0.13, 0);
    camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight);
  };
  desk();
  addEventListener('resize', () => { if (!renderer.xr.isPresenting) desk(); });
  const mouse = setupMouse(renderer.domElement, camera, studio, painter);
  document.querySelector('#clear')!.addEventListener('click', renew);
  document.querySelector('#size')!.addEventListener('click', () => painter.select(painter.active + 1));

  // Liten mätare på lappens kant, så att det går att se om bilden hackar.
  const meter = new Label(0.06, 0.014, 256, false);
  meter.mesh.rotation.x = -Math.PI / 2;
  meter.mesh.position.set(NOTE.x, 0.003, NOTE.z + NOTE.height / 2 + 0.014);
  studio.setup.add(meter.mesh);
  let frames = 0, since = 0, worst = 0;

  let last = 0;
  renderer.setAnimationLoop((milliseconds) => {
    const dt = last ? Math.min(0.05, Math.max(0, (milliseconds - last) / 1000)) : 0;
    last = milliseconds;
    if (renderer.xr.isPresenting) controls.update(dt);
    else mouse(dt);
    painter.update(dt);
    keeper.update(dt, painter.feel.contact > 0);
    renderer.render(studio.scene, camera);
    meter.mesh.visible = renderer.xr.isPresenting;
    frames++;
    if (dt > worst) worst = dt;
    if (milliseconds - since < 2000) return;
    if (meter.mesh.visible) meter.write(`${Math.round((frames * 1000) / (milliseconds - since))} b/s, längst ${Math.round(worst * 1000)} ms`);
    frames = worst = 0;
    since = milliseconds;
  });
  if (import.meta.env.DEV) Object.assign(window, { app: { keeper, renderer, studio, painter, controls, camera } });

  await setupEntry(renderer, () => controls.start(), () => { controls.stop(); desk(); keeper.save().catch(saveFailed); });
}

async function setupEntry(renderer: WebGLRenderer, onStart: () => void, onEnd: () => void): Promise<void> {
  const xr = navigator.xr;
  const supported = await xr?.isSessionSupported('immersive-ar').catch(() => false);
  if (!xr || !supported) {
    status.textContent = 'Öppna sidan i webbläsaren på din Quest 3 för att måla i rummet. Här kan du prova med musen.';
    return;
  }
  status.textContent = 'Ta upp kontrollerna och starta.';
  enter.disabled = false;
  enter.addEventListener('click', async () => {
    enter.disabled = true;
    let session: XRSession | undefined;
    try {
      session = await xr.requestSession('immersive-ar', {
        requiredFeatures: ['local-floor'], optionalFeatures: ['hit-test', 'plane-detection', 'anchors'],
      });
      session.addEventListener('end', () => { enter.disabled = false; onEnd(); });
      await renderer.xr.setSession(session);
      renderer.xr.setFoveation(0.3);
      onStart();
    } catch (error) {
      await session?.end().catch(() => {});
      enter.disabled = false;
      status.textContent = `Det gick inte att starta: ${error instanceof Error ? error.message : error}`;
    }
  });
}

start().catch((error: unknown) => {
  console.error(error);
  status.textContent = `Appen kunde inte laddas: ${error instanceof Error ? error.message : error}`;
});

import { NeutralToneMapping, PerspectiveCamera, WebGLRenderer } from 'three';
import { Grabbing } from './grabbing';
import { Keeper } from './gallery/keeper';
import { setupGallery } from './gallery/page';
import { Mouse } from './mouse';
import { isMedium, MEDIUMS, type MediumId } from './paint/medium';
import { medium } from './paint/pigments';
import { Painter } from './painter';
import { Label } from './scene/label';
import { NOTE, SPACINGS, type Spacing } from './scene/layout';
import { Studio } from './scene/studio';
import { loadSettings, storeSettings } from './settings';
import { Controls } from './xr/controls';
import { Menu } from './xr/menu';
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
  const grabbing = new Grabbing(studio, painter);
  const settings = loadSettings();
  const saveFailed = (error: unknown): void => {
    console.error(error);
    status.textContent = `Målningen kunde inte sparas eller öppnas: ${error instanceof Error ? error.message : error}`;
    controls.say('Målningen kunde inte sparas');
  };
  const keeper = new Keeper(studio.canvas.surface, saveFailed, () => studio.renew(medium.support));
  const renew = (): void => {
    keeper.fresh().then((saved) => controls.say(saved ? 'Ny duk. Den förra är sparad.' : 'Ny duk')).catch(saveFailed);
  };
  const save = (): void => {
    keeper.save().then((saved) => controls.say(saved ? 'Målningen är sparad' : 'Inget nytt att spara')).catch(saveFailed);
  };
  const useKind = (id: MediumId): void => {
    painter.use(id);
    // En orörd duk byts direkt mot rätt underlag. Annars får man måla vidare på den man har.
    if (keeper.blank) studio.renew(medium.support);
    settings.medium = id;
    storeSettings(settings);
    kind.value = id;
    controls.say(MEDIUMS[id].name);
  };
  const arrange = (spacing: Spacing): void => {
    grabbing.arrange(spacing);
    settings.spacing = spacing;
    storeSettings(settings);
  };
  const menu = new Menu([
    { title: 'Färgtyp', choices: Object.values(MEDIUMS).map(({ id, name }) => ({ label: name, chosen: () => medium.id === id, pick: () => useKind(id), stay: true })) },
    {
      title: 'Avstånd',
      choices: (Object.keys(SPACINGS) as Spacing[]).map((id) => ({ label: SPACINGS[id], chosen: () => grabbing.spacing === id, pick: () => arrange(id), stay: true })),
    },
    { choices: [{ label: 'Spara målningen', pick: save }, { label: 'Ny duk', pick: renew }] },
    { choices: [{ label: 'Byt vatten', pick: () => { painter.cup.clear(); controls.say('Rent vatten'); } }, { label: 'Ny palett', pick: () => studio.palette.surface.clear() }] },
    { choices: [{ label: 'Ställ allt på plats', pick: () => arrange(grabbing.spacing) }, { label: 'Torka av sakerna', pick: () => studio.wipe() }] },
    { choices: [{ label: 'Flytta hela bordet', pick: () => controls.move() }, { label: 'Stäng menyn', pick: () => {} }] },
    { choices: [{ label: 'Avsluta', pick: () => void renderer.xr.getSession()?.end().catch(console.error) }] },
  ]);
  const controls = new Controls(renderer, studio, grabbing, menu, save);
  const kind = document.querySelector<HTMLSelectElement>('#kind')!;
  kind.addEventListener('change', () => { if (isMedium(kind.value)) useKind(kind.value); });
  useKind(settings.medium);
  grabbing.arrange(settings.spacing);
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
  const mouse = new Mouse(renderer.domElement, camera, studio, painter);
  document.querySelector('#clear')!.addEventListener('click', () => { renew(); painter.cup.clear(); });
  document.querySelector('#size')!.addEventListener('click', () => mouse.select(mouse.active + 1));

  // Liten mätare på lappens kant, så att det går att se om bilden hackar.
  const meter = new Label(0.06, 0.014, 256, false);
  meter.mesh.rotation.x = -Math.PI / 2;
  meter.mesh.position.set(NOTE.width / 2 - 0.036, 0.0024, -NOTE.height / 2 + 0.012);
  studio.props.note.group.add(meter.mesh);
  let frames = 0, since = 0, worst = 0;

  let last = 0;
  renderer.setAnimationLoop((milliseconds) => {
    const dt = last ? Math.min(0.05, Math.max(0, (milliseconds - last) / 1000)) : 0;
    last = milliseconds;
    if (renderer.xr.isPresenting) controls.update(dt);
    else mouse.update(dt);
    grabbing.update(dt);
    painter.update(dt);
    keeper.update(dt, painter.painting);
    renderer.render(studio.scene, camera);
    meter.mesh.visible = renderer.xr.isPresenting;
    frames++;
    if (dt > worst) worst = dt;
    if (milliseconds - since < 2000) return;
    if (meter.mesh.visible) meter.write(`${Math.round((frames * 1000) / (milliseconds - since))} b/s, längst ${Math.round(worst * 1000)} ms`);
    frames = worst = 0;
    since = milliseconds;
  });
  if (import.meta.env.DEV) Object.assign(window, { app: { grabbing, menu, mouse, useKind, arrange, keeper, renderer, studio, painter, controls, camera } });

  await setupEntry(renderer, () => { studio.prepare(); controls.start(); }, () => { controls.stop(); desk(); keeper.save().catch(saveFailed); });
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

import { metaQuest3, XRDevice } from 'iwer';

/** Simulerar en Quest 3 i datorns webbläsare. Följer inte med i den publicerade sidan. */
export async function emulate(): Promise<void> {
  const device = new XRDevice(metaQuest3);
  device.installRuntime({ forceInstall: true } as never);
  Object.assign(window, { xrDevice: device });
}

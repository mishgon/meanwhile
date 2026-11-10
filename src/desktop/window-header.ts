import type { BrowserWindow } from 'electron';

/** Keeps native window controls aligned with the zoomable renderer header. */
export function trackWindowHeader(window: BrowserWindow, platform = process.platform) {
  let headerHeight = 50;
  const sync = () => {
    if (platform !== 'darwin' || window.isDestroyed()) return;
    // Native macOS controls are 14 DIP tall and do not scale with page zoom.
    window.setWindowButtonPosition({
      x: 16,
      y: Math.max(0, Math.round((headerHeight * window.webContents.getZoomFactor() - 14) / 2)),
    });
  };
  window.on('show', sync);
  window.on('resize', sync);
  window.on('focus', sync);
  window.on('leave-full-screen', sync);
  window.on('sheet-end', sync);
  return (height: unknown) => {
    if (typeof height !== 'number' || !Number.isFinite(height) || height < 32 || height > 200) return;
    headerHeight = height;
    sync();
  };
}

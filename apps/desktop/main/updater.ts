import { app } from 'electron';
import { autoUpdater } from 'electron-updater';
import type { UpdaterActionResult, UpdaterStatus } from '@compfirst/adapters';

export class DesktopUpdater {
  private updateAvailable = false;
  private updateDownloaded = false;

  constructor() {
    autoUpdater.autoDownload = false;
    autoUpdater.allowPrerelease = false;
  }

  async check(): Promise<UpdaterStatus> {
    if (!app.isPackaged) {
      return {
        supported: false,
        updateAvailable: false,
        reason: 'Auto-updates are available only from an installed, packaged build.',
      };
    }

    try {
      const result = await autoUpdater.checkForUpdates();
      this.updateAvailable = Boolean(result?.updateInfo && result.updateInfo.version !== app.getVersion());
      const availableVersion = this.updateAvailable
        ? result?.updateInfo.version ?? app.getVersion()
        : app.getVersion();
      return {
        supported: true,
        updateAvailable: this.updateAvailable,
        version: availableVersion,
      };
    } catch (error) {
      return {
        supported: false,
        updateAvailable: false,
        reason: error instanceof Error ? error.message : String(error),
      };
    }
  }

  async download(): Promise<UpdaterActionResult> {
    if (!app.isPackaged) {
      return { ok: false, blockedReason: 'Updates cannot be downloaded from a development build.' };
    }
    if (!this.updateAvailable) {
      return { ok: false, blockedReason: 'Check for an available update before downloading.' };
    }
    try {
      await autoUpdater.downloadUpdate();
      this.updateDownloaded = true;
      return { ok: true };
    } catch (error) {
      return { ok: false, blockedReason: error instanceof Error ? error.message : String(error) };
    }
  }

  install(): UpdaterActionResult {
    if (!app.isPackaged) {
      return { ok: false, blockedReason: 'Updates cannot be installed from a development build.' };
    }
    if (!this.updateAvailable || !this.updateDownloaded) {
      return { ok: false, blockedReason: 'Download the available update before installing.' };
    }
    autoUpdater.quitAndInstall(false, true);
    return { ok: true };
  }
}

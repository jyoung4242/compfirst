import type { ElectronPreloadBridge } from '@compfirst/adapters';

declare global {
  interface Window {
    compfirst?: ElectronPreloadBridge;
  }
}

export {};

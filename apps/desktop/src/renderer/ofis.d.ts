// Preload'ın açtığı köprünün renderer tarafı tipi.
import type { OfisKoprusu } from '../ortak/kopru.js';

declare global {
  interface Window {
    readonly ofis: OfisKoprusu;
  }
}

export {};

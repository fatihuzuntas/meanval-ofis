// Renderer girişi: pencere rolüne göre kök. İkisi de dinamik import: ayrık terminal penceresine three/R3F yüklenmez.
import { StrictMode, type ComponentType } from 'react';
import { createRoot } from 'react-dom/client';
import { pencereDurumuKur } from './kabuk/pencereDurumu.js';
import { terminalSecTamponla } from './kabuk/terminalSecTamponu.js';

const kok = document.getElementById('kok');
if (kok === null) throw new Error('#kok bulunamadı');
// Satır içi style özniteliği CSP'ye takılır; CSSOM ataması serbest.
document.body.style.margin = '0';
const terminalPenceresi = window.ofis.pencereTuru === 'terminal';
// Trafik ışığı boşluğu yalnız ana pencerenin gömülü üst barında; ayrık pencere standart başlık çubuğu kullanır.
if (!terminalPenceresi) pencereDurumuKur(window.ofis);
// Tembel kök yüklenirken gelen seçim isteği kaybolmasın (main de son isteği tamponlar).
else terminalSecTamponla(window.ofis);

// Ternary yok: küçültücü `k ? preload(A, cssA) : preload(B, cssB)`yi tek çağrıya katlayıp yalnız Uygulama'nın
// CSS'ini bırakıyordu; ayrık pencerede terminalPenceresi.css yüklenmez, terminal görünmezdi (test: kokCssYuklemesi).
const kokler: Readonly<Record<'terminal' | 'ana', () => Promise<ComponentType>>> = {
  terminal: () => import('./TerminalPenceresi.js').then((m) => m.TerminalPenceresi),
  ana: () => import('./Uygulama.js').then((m) => m.Uygulama),
};
const yukle = kokler[terminalPenceresi ? 'terminal' : 'ana']();

void yukle.then((Kok) => {
  createRoot(kok).render(
    <StrictMode>
      <Kok />
    </StrictMode>,
  );
});

// @vitest-environment jsdom
// Canlı tur bulguları 12 ve 17: Ortamlar kurum başlığı tr-TR büyük harfe çevrilmez; kabuk düzeni kesilmez/örtüşmez.
import { cleanup, render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { Uygulama } from '../../src/renderer/Uygulama.js';
import { KimNeYapabilir } from '../../src/renderer/sekmeler/KimNeYapabilir.js';
import { CoolifyKartlari } from '../../src/renderer/sekmeler/Ortamlar.js';
import { ofisIle, SahteHata, sahteKopru } from './yardimci.js';

// `new URL(..., import.meta.url)` Vite'ta varlık yoluna çevrildiği için kök elle çıkarılır.
const KOK = decodeURIComponent(import.meta.url.replace(/^file:\/\//, '').replace(/test\/renderer\/[^/]+$/, ''));
const STIL = readFileSync(`${KOK}src/renderer/stil.css`, 'utf8');
const KABUK_STIL = readFileSync(`${KOK}src/renderer/kabuk/kabuk.css`, 'utf8');
const SAHNE_STIL = readFileSync(`${KOK}src/renderer/sahne/sahne.css`, 'utf8');

beforeAll(() => {
  expect(STIL.length).toBeGreaterThan(0);
  const s = document.createElement('style');
  s.textContent = `${STIL}\n${KABUK_STIL}\n${SAHNE_STIL}`;
  document.head.append(s);
});
afterEach(() => {
  cleanup();
  document.documentElement.classList.remove('sahne-acik');
  Reflect.deleteProperty(window, 'ofis');
});

const stil = (el: Element) => getComputedStyle(el);

describe('Ortamlar kurum başlığı (canlı tur 12)', () => {
  it('kurum adı büyük harfe çevrilmeden olduğu gibi gösterilir (tr-TR "İ" sorunu yok)', () => {
    const panel = { observedAt: 1, confidence: 'verified', stale: false, source: 'coolify', panelId: 'p', kurumId: 'KanaryaKurumAdi', durum: 'incelenmedi', surum: null, uygulamalar: [] };
    ofisIle(createElement(CoolifyKartlari, { paneller: [panel] as never }), { kopru: sahteKopru() });
    const h4 = screen.getByRole('heading', { level: 4, name: 'KanaryaKurumAdi' });
    expect(stil(h4).textTransform).toBe('none');
  });
});

describe('kabuk düzeni (canlı tur 17)', () => {
  function ac(durumHatasi = false) {
    const kopru = sahteKopru({
      'ofis.durum': () => {
        if (durumHatasi) throw new SahteHata('ic_hata', 'durum okunamadı');
        return { hostVersion: '0.0.0', protocolVersion: 1, lastEventId: 10, kayitModu: false };
      },
      'kurum.eslemeKartlari': () => [],
    });
    Object.defineProperty(window, 'ofis', { value: kopru, configurable: true });
    return render(createElement(Uygulama));
  }

  it('sekme çubuğu ve üst bar esnek sütunda küçülüp kesilmez; sekme çubuğu yapışkandır', async () => {
    ac();
    const tablist = await screen.findByRole('tablist', { name: 'Paneller' });
    const cubuk = tablist.closest('.sekme-cubugu') as HTMLElement;
    expect(stil(cubuk).flexShrink).toBe('0');
    expect(stil(cubuk).position).toBe('sticky');
    // Her iki satır kendi içinde yatay kayar; sayfa gövdesi kaymaz.
    expect(stil(tablist).overflowX).toBe('auto');
    expect(stil(screen.getByRole('navigation', { name: 'Panel grupları' })).overflowX).toBe('auto');
    const ustBar = document.querySelector('.ust-bar') as HTMLElement;
    expect(stil(ustBar).flexShrink).toBe('0');
  });

  it('kurum çipleri taşınca üst bar iki satıra kırılmaz; çipler yatay kayar', async () => {
    ac();
    const secici = await screen.findByRole('radiogroup', { name: 'Kurum' });
    expect(stil(document.querySelector('.ust-bar') as HTMLElement).flexWrap).toBe('nowrap');
    expect(stil(secici).flexWrap).toBe('nowrap');
    expect(stil(secici).overflowX).toBe('auto');
  });

  it('sekme çubuğu uyarı şeritleri ve onay kartından önce gelir (sahne araç çubuğu üst iki satırın altında kalır)', async () => {
    ac(true);
    await screen.findByText('durum okunamadı');
    const cubuk = screen.getByRole('tablist', { name: 'Paneller' }).closest('.sekme-cubugu');
    const ustBar = document.querySelector('.ust-bar') as HTMLElement;
    expect(ustBar.nextElementSibling).toBe(cubuk);
  });

  it('sahne açıkken onay kartı ve şeritler sağ panel sütununa çekilir, araç çubuğu üstüne binmez', () => {
    document.documentElement.classList.add('sahne-acik');
    const kok = document.createElement('div');
    kok.className = 'uygulama';
    kok.innerHTML = '<section class="kart kserit"></section><p class="hata seritli"></p>';
    document.body.append(kok);
    for (const el of Array.from(kok.children)) {
      expect(stil(el).marginLeft).toBe('auto');
      expect(stil(el).flexShrink).toBe('0');
    }
    expect(stil(kok.children[0] as Element).overflowY).toBe('auto');
    kok.remove();
  });

  it('Kim ne yapabilir tablosu kendi yatay kaydırma bölgesinde (klavyeyle odaklanabilir)', async () => {
    const satir = {
      id: 'kod', ad: 'Kod', durum: 'hazir', rota: ['codex'], dogrudanUretimYok: false, gorevBaslatilabilir: true, gerekce: 'Hazır.', elleDevam: null,
      hucreler: [{ saglayici: 'codex', durum: 'hazir', kanit: 'denendi', tohumKanit: 'tahmin', gozlemZamani: 1, gerekce: 'Yoklandı.' }],
    };
    const kopru = sahteKopru({ 'yetenek.liste': () => ({ satirlar: [satir], mcp: [], sonYoklama: 1 }) });
    ofisIle(createElement(KimNeYapabilir, { aktif: true, onGorevVer: () => undefined }), { kopru });
    const tablo = await screen.findByRole('table', { name: 'Yetenekler' });
    const sarici = tablo.parentElement as HTMLElement;
    expect(sarici.getAttribute('role')).toBe('region');
    expect(sarici.tabIndex).toBe(0);
    expect(stil(sarici).overflowX).toBe('auto');
  });
});

describe('Gömülü trafik ışıkları (pencere #6)', () => {
  it('üst bar sürükleme bölgesidir; etkileşimli öğeler ve katmanlar no-drag', () => {
    expect(KABUK_STIL).toMatch(/:root \.ust-bar \{[^}]*-webkit-app-region: drag/);
    const kural = KABUK_STIL.match(/(:root \.ust-bar :is\([^}]*\{ -webkit-app-region: no-drag; \})/)?.[1] ?? '';
    for (const s of ['button', 'select', 'input', 'a', '[role="radio"]', '[role="tab"]', '.kurum-secici', '.kota-cubugu', '.baglanti-durumu', '.terminal-anahtari', 'dialog', '[popover]']) {
      expect(kural, s).toContain(s);
    }
  });
  it('84px ışık boşluğu yalnız macOS ve tam ekran dışında; aksi halde stil.css 20px dolgusu', () => {
    expect(KABUK_STIL).toContain('html[data-platform="darwin"]:not([data-tam-ekran="evet"]) .ust-bar { padding-inline-start: 84px; }');
    expect(KABUK_STIL.match(/padding-inline-start: 84px/g)).toHaveLength(1);
    expect(KABUK_STIL).not.toMatch(/:root \.ust-bar \{[^}]*padding-inline-start/);
    expect(STIL).toMatch(/\.ust-bar \{[^}]*padding: 10px 20px/);
  });
  it('main yalnız darwin için hidden başlık ve ışık konumu verir; y üst bar yüksekliğiyle uyumlu', () => {
    const main = readFileSync(`${KOK}src/main/index.ts`, 'utf8');
    expect(main).toMatch(/process\.platform === 'darwin'[\s\S]*titleBarStyle: 'hidden'[\s\S]*trafficLightPosition/);
    const yuk = Number(/UST_BAR_YUKSEKLIK = (\d+)/.exec(main)?.[1]);
    expect(KABUK_STIL).toContain(`--ust-bar-yuk: ${yuk}px`);
  });
});

// Proje bağlantısı köprüsü: renderer yalnız kimlik + tür gönderir; main adresi host panosundan çözer,
// yalnız https açar, kayıt modunda ve belirsiz Coolify eşlemesinde reddeder (plan §5.4, §8.4).
import { beforeEach, expect, it, vi } from 'vitest';
import type { IpcMainInvokeEvent, WebContents } from 'electron';
import type { PanoBaglanti, ProjePanoSonucu } from '@ofis/contracts';
import { KANALLAR } from '../src/ortak/kopru.js';
import { VekilHatasi, type HostVekili } from '../src/main/hostVekili.js';

type Isleyici = (olay: IpcMainInvokeEvent, ...args: unknown[]) => unknown;
const isleyiciler = new Map<string, Isleyici>();
const { openExternal } = vi.hoisted(() => ({ openExternal: vi.fn(() => Promise.resolve()) }));

vi.mock('electron', () => ({
  ipcMain: {
    handle: (kanal: string, fn: Isleyici) => void isleyiciler.set(kanal, fn),
    removeHandler: (kanal: string) => void isleyiciler.delete(kanal),
  },
  shell: { openExternal },
}));

const { kopruKur } = await import('../src/main/kopru.js');
const izinli = { tur: 'dosya' as const, url: 'file:///uygulama/index.html' };

function pano(baglantilar: PanoBaglanti[], gizli = false): ProjePanoSonucu {
  return {
    gizli, kurumlar: [], ipuclari: [],
    projeler: [{ id: 'ark-web', ad: 'ARK', kurumId: 'ark', durum: 'aktif', yerel: false, repo: null, hassas: false,
      geciciBitis: null, gitYok: false, sonCommit: null, canli: { baglantilar, coolify: null } }],
  };
}

function kur(yanit: () => unknown) {
  const mainFrame = { url: izinli.url };
  const wc = { id: 1, mainFrame, isDestroyed: () => false, send: vi.fn(), once: vi.fn(), on: vi.fn() } as unknown as WebContents;
  const cagir = vi.fn(async () => ({ result: yanit(), modRev: 0 }));
  const vekili = {
    durum: { durum: 'bagli', hostVersion: '1', protocolVersion: 1 }, cagir,
    abone: vi.fn(() => () => undefined), durumDinle: vi.fn(() => () => undefined), yenidenBaglan: vi.fn(),
  } as unknown as HostVekili;
  const birak = kopruKur({ vekili, izinli, hedef: () => wc });
  const isle = isleyiciler.get(KANALLAR.projeBaglantiAc);
  if (isle === undefined) throw new Error('kanal kayıtlı değil');
  const olay = (cerceve: unknown = mainFrame) => ({ sender: wc, senderFrame: cerceve }) as unknown as IpcMainInvokeEvent;
  return { isle, olay, cagir, birak };
}

beforeEach(() => {
  isleyiciler.clear();
  openExternal.mockClear();
});

it('yalnız host panosundaki onaylı https adresini açar; renderer adresi yok sayılır', async () => {
  const { isle, olay, cagir, birak } = kur(() => pano([{ tur: 'canli', url: 'https://ark.example/giris', engel: null }]));
  expect(await isle(olay(), 'ark-web', 'canli', 'https://evil.example/')).toEqual({ ok: true });
  expect(cagir).toHaveBeenCalledExactlyOnceWith('proje.pano', {});
  expect(openExternal).toHaveBeenCalledExactlyOnceWith('https://ark.example/giris');
  birak();
  expect(isleyiciler.has(KANALLAR.projeBaglantiAc)).toBe(false);
});

it('izinsiz çerçeve ve geçersiz istek host’a gitmez', async () => {
  const { isle, olay, cagir } = kur(() => pano([]));
  expect(await isle(olay(null), 'ark-web', 'canli')).toMatchObject({ ok: false, hata: { kod: 'yetkisiz' } });
  for (const [id, tur] of [['', 'canli'], ['ark-web', 'https://ark.example/'], [42, 'demo'], ['x'.repeat(201), 'canli']]) {
    expect(await isle(olay(), id, tur)).toMatchObject({ ok: false, hata: { kod: 'gecersiz_istek' } });
  }
  expect(cagir).not.toHaveBeenCalled();
  expect(openExternal).not.toHaveBeenCalled();
});

it('kayıt modu, engelli bağlantı, https dışı ya da kimlik bilgili adres açılmaz', async () => {
  const durumlar: [unknown, string][] = [
    [pano([{ tur: 'canli', url: 'https://ark.example/', engel: null }], true), 'kayit_modu'],
    [pano([{ tur: 'coolify', url: null, engel: 'belirsiz' }]), 'belirsiz'],
    [pano([{ tur: 'demo', url: 'http://localhost:4100', engel: 'https_degil' }]), 'https_degil'],
    [pano([{ tur: 'canli', url: 'http://ark.example/', engel: null }]), 'url_reddedildi'],
    [pano([{ tur: 'canli', url: 'https://kullanici:sir@ark.example/', engel: null }]), 'url_reddedildi'],
    [pano([{ tur: 'canli', url: 'javascript:alert(1)', engel: null }]), 'url_reddedildi'],
    [pano([]), 'baglanti_yok'],
    [{ gizli: false }, 'yanit_gecersiz'],
  ];
  for (const [yanit, kod] of durumlar) {
    const tur = kod === 'belirsiz' ? 'coolify' : kod === 'https_degil' ? 'demo' : 'canli';
    const { isle, olay, birak } = kur(() => yanit);
    expect(await isle(olay(), 'ark-web', tur), kod).toMatchObject({ ok: false, hata: { kod } });
    birak();
  }
  expect(openExternal).not.toHaveBeenCalled();
});

it('host hatası ve tarayıcı hatası ayrı kodla döner', async () => {
  const { isle, olay, birak } = kur(() => { throw new VekilHatasi('baglanti_yok', 'Host bağlı değil'); });
  expect(await isle(olay(), 'ark-web', 'canli')).toEqual({ ok: false, hata: { kod: 'baglanti_yok', mesaj: 'Host bağlı değil' } });
  birak();
  openExternal.mockRejectedValueOnce(new Error('yok'));
  const ikinci = kur(() => pano([{ tur: 'canli', url: 'https://ark.example/', engel: null }]));
  expect(await ikinci.isle(ikinci.olay(), 'ark-web', 'canli')).toMatchObject({ ok: false, hata: { kod: 'tarayici_acilamadi' } });
});

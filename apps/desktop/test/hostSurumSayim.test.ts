// Tur 5: eski host denetçisi. Koşular bitince sayı yenilenir ve otomatik yeniden başlatılır; kayıt modunda
// sayı bilinmez sayılır; yeniden başlatma tek uçuştur (aynı host'a ikinci SIGTERM yok). Kurulum betiği
// uygulama kapalıyken host'a dokunmaz.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { BaglantiDurumu } from '../src/ortak/kopru.js';
import { HostSurumDenetcisi } from '../src/main/hostSurumDenetimi.js';
import type { VekilYaniti } from '../src/main/hostVekili.js';

const bagli = (hostVersion: string): BaglantiDurumu => ({ durum: 'bagli', hostVersion, protocolVersion: 1 });
const gorevler = (...durumlar: string[]) => ({ gorevler: durumlar.map((durum, i) => ({ gorevId: `g${i}`, durum })) });

function kur(sec: { liste: () => unknown; ofisDurum?: () => unknown; durdur?: () => Promise<boolean> }) {
  const dinleyiciler = new Set<(d: BaglantiDurumu) => void>();
  const cagir = vi.fn(async (metot: string): Promise<VekilYaniti> => {
    if (metot === 'terminal.liste' || metot === 'terminal.kabukListe') return { result: { oturumlar: [] }, modRev: 0 };
    const result = metot === 'ofis.durum' ? (sec.ofisDurum ?? (() => ({ kayitModu: false })))() : sec.liste();
    return { result, modRev: 0 };
  });
  const yenidenBaglan = vi.fn();
  const hostuDurdur = vi.fn(sec.durdur ?? (() => Promise.resolve(true)));
  const vekili = {
    durumDinle: (fn: (d: BaglantiDurumu) => void) => {
      dinleyiciler.add(fn);
      return () => dinleyiciler.delete(fn);
    },
    cagir, yenidenBaglan,
  };
  const d = new HostSurumDenetcisi({
    vekili: vekili as unknown as ConstructorParameters<typeof HostSurumDenetcisi>[0]['vekili'],
    beklenenSurum: () => Promise.resolve('yeni'), hostuDurdur, gunluk: () => undefined, yenidenSayimMs: 10,
  });
  d.baslat();
  const gonder = (b: BaglantiDurumu) => { for (const fn of dinleyiciler) fn(b); };
  return { d, hostuDurdur, yenidenBaglan, gonder };
}

describe('eski host: yeniden sayım', () => {
  it('koşu sayısı değişince şerit güncellenir; 0 olunca otomatik yeniden başlatılır', async () => {
    let liste = gorevler('suruyor', 'suruyor');
    const t = kur({ liste: () => liste });
    t.gonder(bagli('eski'));
    await vi.waitFor(() => expect(t.d.durum).toEqual({ durum: 'eski', etkinKosu: 2 }));
    liste = gorevler('suruyor', 'bitti');
    await vi.waitFor(() => expect(t.d.durum).toEqual({ durum: 'eski', etkinKosu: 1 }));
    expect(t.hostuDurdur).not.toHaveBeenCalled();
    liste = gorevler('bitti');
    await vi.waitFor(() => expect(t.yenidenBaglan).toHaveBeenCalledTimes(1));
    expect(t.hostuDurdur).toHaveBeenCalledTimes(1);
    t.d.kapat();
  });

  it('kayıt modu açıksa liste özel görevleri gizler: sayı bilinmez, otomatik kapatma yok', async () => {
    const t = kur({ liste: () => gorevler(), ofisDurum: () => ({ kayitModu: true }) });
    t.gonder(bagli('eski'));
    await vi.waitFor(() => expect(t.d.durum).toEqual({ durum: 'eski', etkinKosu: null }));
    await new Promise((r) => setTimeout(r, 40));
    expect(t.hostuDurdur).not.toHaveBeenCalled();
    expect(await t.d.yenidenBaslat(false)).toMatchObject({ ok: false, kod: 'etkin_kosu', etkinKosu: null });
    t.d.kapat();
  });
});

describe('tek uçuş', () => {
  it('eşzamanlı iki yeniden başlatma tek durdurma yapar; kapanmazsa "sürüyor" der', async () => {
    let coz: (v: boolean) => void = () => undefined;
    const t = kur({ liste: () => gorevler('suruyor'), durdur: () => new Promise<boolean>((r) => { coz = r; }) });
    t.gonder(bagli('eski'));
    await vi.waitFor(() => expect(t.d.durum.durum).toBe('eski'));
    const a = t.d.yenidenBaslat(true);
    expect(await t.d.yenidenBaslat(true)).toMatchObject({ ok: false, kod: 'suruyor' });
    coz(false);
    expect(await a).toMatchObject({ ok: false, kod: 'durdurulamadi', mesaj: expect.stringMatching(/sürüyor/) as string });
    expect(t.hostuDurdur).toHaveBeenCalledTimes(1);
    t.d.kapat();
  });
});

describe('uygulama-guncelle.sh', () => {
  it('host_kapat_bostaysa yalnız uygulama açıktıysa (yeniden açılacaksa) çağrılır', () => {
    const betik = readFileSync(join(import.meta.dirname, '../../../tools/uygulama-guncelle.sh'), 'utf8');
    const cagrilar = betik.split('\n').filter((s) => /^\s*host_kapat_bostaysa\s*$/.test(s));
    expect(cagrilar).toHaveLength(1);
    expect(betik).toMatch(/if \(\( acikti \)\); then\n\s*host_kapat_bostaysa\n\s*open "\$HEDEF"\n\s*else/);
  });
});

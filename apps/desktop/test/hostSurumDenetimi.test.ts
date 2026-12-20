// Tur 4 bulgu 1: eski host + etkin koşu yok → otomatik yeniden başlatma; etkin koşu var → şerit, zorla yok.
import { describe, expect, it, vi } from 'vitest';
import type { BaglantiDurumu, HostSurumDurumu } from '../src/ortak/kopru.js';
import { canliTerminalSayisi, etkinGorevSayisi, HostSurumDenetcisi } from '../src/main/hostSurumDenetimi.js';
import { VekilHatasi, type VekilYaniti } from '../src/main/hostVekili.js';

const BEKLENEN = 'icerik-yeni';
const bagli = (hostVersion: string): BaglantiDurumu => ({ durum: 'bagli', hostVersion, protocolVersion: 1 });
const gorevler = (...durumlar: string[]) => ({ gorevler: durumlar.map((durum, i) => ({ gorevId: `g${i}`, durum })) });
const terminaller = (...durumlar: string[]) => ({ oturumlar: durumlar.map((durum, i) => ({ termId: `t${i}`, durum })) });

function kur(sec: {
  liste?: () => unknown;
  terminalListe?: () => unknown;
  kabukListe?: () => unknown;
  durdur?: () => Promise<boolean>;
} = {}) {
  const dinleyiciler = new Set<(d: BaglantiDurumu) => void>();
  const yanitlar: Record<string, () => unknown> = {
    'ofis.durum': () => ({ kayitModu: false }),
    'gorev.liste': sec.liste ?? gorevler,
    'terminal.liste': sec.terminalListe ?? terminaller,
    'terminal.kabukListe': sec.kabukListe ?? (() => ({ oturumlar: [] })),
  };
  const cagir = vi.fn(async (metot: string): Promise<VekilYaniti> => ({ result: yanitlar[metot]?.(), modRev: 0 }));
  const yenidenBaglan = vi.fn();
  const hostuDurdur = vi.fn(sec.durdur ?? (() => Promise.resolve(true)));
  const uyar = vi.fn();
  const vekili = {
    durumDinle: (fn: (d: BaglantiDurumu) => void) => {
      dinleyiciler.add(fn);
      return () => dinleyiciler.delete(fn);
    },
    cagir, yenidenBaglan,
  };
  const d = new HostSurumDenetcisi({
    vekili,
    beklenenSurum: () => Promise.resolve(BEKLENEN), hostuDurdur, gunluk: () => undefined, uyar,
  });
  const durumlar: HostSurumDurumu[] = [];
  d.dinle((s) => durumlar.push(s));
  d.baslat();
  const gonder = (b: BaglantiDurumu) => { for (const fn of dinleyiciler) fn(b); };
  return { d, cagir, yenidenBaglan, hostuDurdur, uyar, durumlar, gonder };
}

const bekle = () => new Promise((coz) => setTimeout(coz, 0));

describe('etkinGorevSayisi', () => {
  it('planlaniyor ve suruyor sayılır; şema dışı sonuç null', () => {
    expect(etkinGorevSayisi(gorevler('suruyor', 'planlaniyor', 'bitti', 'plan_bekliyor', 'hata'))).toBe(2);
    expect(etkinGorevSayisi({})).toBeNull();
    expect(etkinGorevSayisi(null)).toBeNull();
  });
});

describe('canliTerminalSayisi', () => {
  it('geçerli sıfır sayısı satırlardan önceliklidir', () => {
    expect(canliTerminalSayisi({ ...terminaller('canli'), canliSayisi: 0 })).toBe(0);
  });

  it.each([-1, 1.5, '2', null])('geçersiz sayı (%s) varsa canlı satırları sayar', (canliSayisi) => {
    expect(canliTerminalSayisi({ ...terminaller('canli', 'bitti'), canliSayisi })).toBe(1);
  });
});

describe('HostSurumDenetcisi', () => {
  it('güncel host: durdurma yok, durum guncel', async () => {
    const t = kur();
    t.gonder(bagli(BEKLENEN));
    await bekle();
    expect(t.hostuDurdur).not.toHaveBeenCalled();
    expect(t.d.durum).toEqual({ durum: 'guncel' });
  });

  it('eski host + etkin koşu yok → host kapatılır, vekil yeniden bağlanır; aynı sürümde döngü olmaz', async () => {
    const t = kur();
    t.gonder(bagli('icerik-eski'));
    await vi.waitFor(() => expect(t.yenidenBaglan).toHaveBeenCalledTimes(1));
    expect(t.cagir).toHaveBeenCalledWith('gorev.liste', {});
    expect(t.durumlar).toContainEqual({ durum: 'yeniden_baslatiliyor' });
    // Yeni host da eski görünürse ikinci kez otomatik kapatılmaz; şerit kalır.
    t.gonder(bagli('icerik-eski'));
    await vi.waitFor(() => expect(t.d.durum).toEqual({ durum: 'eski', etkinKosu: 0 }));
    expect(t.hostuDurdur).toHaveBeenCalledTimes(1);
    t.gonder(bagli(BEKLENEN));
    await vi.waitFor(() => expect(t.d.durum).toEqual({ durum: 'guncel' }));
  });

  it('eski host + etkin koşu var → zorla kapatılmaz, şerit ve tek uyarı', async () => {
    const t = kur({ liste: () => gorevler('suruyor', 'suruyor', 'bitti') });
    t.gonder(bagli('icerik-eski'));
    await vi.waitFor(() => expect(t.d.durum).toEqual({ durum: 'eski', etkinKosu: 2 }));
    expect(t.hostuDurdur).not.toHaveBeenCalled();
    expect(t.uyar).toHaveBeenCalledTimes(1);
  });

  it('görev yokken canlı terminal eski hostu açık tutar', async () => {
    const t = kur({ terminalListe: () => terminaller('bitti', 'canli', 'kesildi') });
    t.gonder(bagli('icerik-eski'));
    await vi.waitFor(() => expect(t.d.durum).toEqual({ durum: 'eski', etkinKosu: 1 }));
    expect(t.hostuDurdur).not.toHaveBeenCalled();
  });

  it('canlı terminal satırı listede yoksa hostun bildirdiği sayı yeniden başlatmayı engeller', async () => {
    const t = kur({ terminalListe: () => ({ ...terminaller('bitti'), canliSayisi: 1 }) });
    t.gonder(bagli('icerik-eski'));
    await vi.waitFor(() => expect(t.d.durum).toEqual({ durum: 'eski', etkinKosu: 1 }));
    expect(t.hostuDurdur).not.toHaveBeenCalled();
  });

  it('etkin görev, canlı terminal ve kabuk sayıları toplanır', async () => {
    const t = kur({
      liste: () => gorevler('suruyor'),
      terminalListe: () => terminaller('canli'),
      kabukListe: () => ({ oturumlar: [{ termId: 'k1' }, { termId: 'k2' }] }),
    });
    t.gonder(bagli('icerik-eski'));
    await vi.waitFor(() => expect(t.d.durum).toEqual({ durum: 'eski', etkinKosu: 4 }));
    expect(t.hostuDurdur).not.toHaveBeenCalled();
  });

  it('kabuk listeleme metodu yoksa ve etkin koşu yoksa host yeniden başlatılır', async () => {
    const t = kur({ kabukListe: () => { throw new VekilHatasi('bilinmeyen_metod', 'Bilinmeyen metot'); } });
    t.gonder(bagli('icerik-eski'));
    await vi.waitFor(() => expect(t.yenidenBaglan).toHaveBeenCalledTimes(1));
    expect(t.hostuDurdur).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['zaman_asimi', new VekilHatasi('zaman_asimi', 'Host yanıt vermedi')],
    ['baglanti_koptu', new VekilHatasi('baglanti_koptu', 'Host bağlantısı koptu')],
    ['kayit_modu', new VekilHatasi('kayit_modu', 'Kayıt modu açık')],
    ['VekilHatasi dışındaki bilinmeyen_metod', Object.assign(new Error('Bilinmeyen metot'), { kod: 'bilinmeyen_metod' })],
  ] as const)('kabuk listeleme hatasında (%s) etkin koşu bilinmez, host açık kalır', async (_kod, hata) => {
    const t = kur({ kabukListe: () => { throw hata; } });
    t.gonder(bagli('icerik-eski'));
    await vi.waitFor(() => expect(t.d.durum).toEqual({ durum: 'eski', etkinKosu: null }));
    expect(t.hostuDurdur).not.toHaveBeenCalled();
  });

  it.each([
    ['hata verirse', () => { throw new VekilHatasi('ic_hata', 'x'); }],
    ['beklenmeyen sonuç dönerse', () => ({})],
    ['durumsuz oturum dönerse', () => ({ oturumlar: [{ termId: 't0' }] })],
  ] as const)('terminal.liste %s host açık kalır, etkinKosu null', async (_durum, terminalListe) => {
    const t = kur({ terminalListe });
    t.gonder(bagli('icerik-eski'));
    await vi.waitFor(() => expect(t.d.durum).toEqual({ durum: 'eski', etkinKosu: null }));
    expect(t.hostuDurdur).not.toHaveBeenCalled();
  });

  it('sayı alınamazsa (gorev.liste hatası) dokunulmaz, etkinKosu null', async () => {
    const t = kur({ liste: () => { throw new VekilHatasi('ic_hata', 'x'); } });
    t.gonder(bagli('icerik-eski'));
    await vi.waitFor(() => expect(t.d.durum).toEqual({ durum: 'eski', etkinKosu: null }));
    expect(t.hostuDurdur).not.toHaveBeenCalled();
  });

  it('protokol uyuşmazlığı → eski, etkinKosu null', () => {
    const t = kur();
    t.gonder({ durum: 'hata', kod: 'surum_uyusmazligi', mesaj: 'x' });
    expect(t.d.durum).toEqual({ durum: 'eski', etkinKosu: null });
  });

  it('elle yeniden başlatma: etkin koşu varken zorlasız reddedilir, zorla kapatır', async () => {
    const t = kur({ liste: () => gorevler('suruyor') });
    t.gonder(bagli('icerik-eski'));
    await vi.waitFor(() => expect(t.d.durum.durum).toBe('eski'));
    expect(await t.d.yenidenBaslat(false)).toEqual({
      ok: false, kod: 'etkin_kosu', mesaj: expect.any(String) as string, etkinKosu: 1,
    });
    expect(t.hostuDurdur).not.toHaveBeenCalled();
    expect(await t.d.yenidenBaslat(true)).toEqual({ ok: true });
    expect(t.hostuDurdur).toHaveBeenCalledTimes(1);
    expect(t.yenidenBaglan).toHaveBeenCalledTimes(1);
  });

  it('host kapanmazsa durdurulamadi döner ve şerit geri gelir', async () => {
    const t = kur({ liste: () => gorevler('suruyor'), durdur: () => Promise.resolve(false) });
    t.gonder(bagli('icerik-eski'));
    await vi.waitFor(() => expect(t.d.durum.durum).toBe('eski'));
    expect(await t.d.yenidenBaslat(true)).toMatchObject({ ok: false, kod: 'durdurulamadi' });
    expect(t.d.durum).toEqual({ durum: 'eski', etkinKosu: 1 });
    expect(t.yenidenBaglan).not.toHaveBeenCalled();
  });
});

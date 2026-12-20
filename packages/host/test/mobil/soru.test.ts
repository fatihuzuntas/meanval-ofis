// Mac-önce Cep sorusu (host MacSoru): kapı sırası, parçalama, iptal ve log gizliliği.
import { describe, expect, it } from 'vitest';
import { kimlikUret, type IstemciCercevesi, type SoruMesaji } from '@ofis/mobil-protokol';
import type { KapaliNeden, SoruYanitSonucu } from '../../src/orkestrasyon/router.js';
import { MacSoru, parcala, SORU_SAATLIK, soruIstemi, type MacSoruGm } from '../../src/mobil/soru.js';

const SORU = 'Gizli soru metni';
type Yanitla = NonNullable<MacSoruGm['soruYanitla']>;

function kur(o: { kapi?: KapaliNeden | null; yanitla?: Yanitla; eski?: boolean; kayit?: boolean; gonderSonuc?: () => boolean } = {}) {
  const giden: IstemciCercevesi[] = [];
  const loglar: string[] = [];
  const istemler: string[] = [];
  const saat = { simdi: 1_000_000 };
  const yanitla: Yanitla = o.yanitla ?? (async (g) => { istemler.push(g.istem); g.parca('Yanıt'); return { durum: 'tamam', girdi: 3, cikti: 4 }; });
  const gm: MacSoruGm = o.eski === true ? {} : { soruKapisi: () => o.kapi ?? null, soruYanitla: (g) => { istemler.push(g.istem); return yanitla(g); } };
  const kayitModu = { acik: o.kayit === true };
  const s = new MacSoru({
    gm: () => gm, kayitModu, saat: () => saat.simdi, log: (l) => loglar.push(l),
    gonder: (c) => { giden.push(c); return o.gonderSonuc?.() ?? true; },
  });
  return { s, giden, loglar, istemler, saat, kayitModu };
}

const sor = (s: MacSoru, mesajlar: SoruMesaji[] = [{ rol: 'kullanici', metin: SORU }]) => {
  const soruId = kimlikUret();
  s.cerceve({ t: 'soru.sor', soruId, mesajlar });
  return soruId;
};
const bekle = () => new Promise((coz) => setTimeout(coz, 5));
const turler = (g: IstemciCercevesi[]) => g.map((c) => (c.t === 'soru.ret' ? `ret:${c.neden}` : c.t));

describe('MacSoru', () => {
  it('kapılar geçer: kabul → parçalar (8000) → bitti; log metinsiz', async () => {
    const uzun = 'a'.repeat(16_000);
    const k = kur({ yanitla: async (g) => { g.parca(uzun); return { durum: 'tamam', girdi: 11, cikti: 22 }; } });
    const id = sor(k.s);
    await bekle();
    expect(turler(k.giden)).toEqual(['soru.kabul', 'soru.parca', 'soru.parca', 'soru.bitti']);
    expect(k.giden.every((c) => 'soruId' in c && c.soruId === id)).toBe(true);
    expect(k.giden[3]).toMatchObject({ girdi: 11, cikti: 22 });
    expect(k.istemler).toEqual([SORU]);
    expect(k.loglar.join('\n')).not.toContain(SORU);
    expect(k.loglar.join('\n')).not.toContain('aaaa');
  });

  it('kayıt modu açık → ret kapali; eski sahte gm → ret kapali; model çağrılmaz', async () => {
    const a = kur({ kayit: true });
    sor(a.s);
    const b = kur({ eski: true });
    sor(b.s);
    await bekle();
    expect(turler(a.giden)).toEqual(['ret:kapali']);
    expect(turler(b.giden)).toEqual(['ret:kapali']);
    expect(a.istemler).toEqual([]);
    expect(a.loglar).toEqual(['mobil soru: ret (kapali)']);
  });

  it('kota kapısı: limitli → limitli, ofis_dur/gunluk_tavan → kota_esigi, hesap_yok → kapali', async () => {
    const bek: Array<[KapaliNeden, string]> = [['limitli', 'ret:limitli'], ['ofis_dur', 'ret:kota_esigi'], ['gunluk_tavan', 'ret:kota_esigi'], ['hesap_yok', 'ret:kapali']];
    for (const [kapi, ret] of bek) {
      const k = kur({ kapi });
      sor(k.s);
      await bekle();
      expect(turler(k.giden)).toEqual([ret]);
      expect(k.istemler).toEqual([]);
    }
  });

  it('eşzamanlı ikinci soru ve saatlik tavan → mesgul', async () => {
    let bitir: (s: SoruYanitSonucu) => void = () => undefined;
    const k = kur({ yanitla: () => new Promise((coz) => { bitir = coz; }) });
    sor(k.s);
    sor(k.s);
    await bekle();
    expect(turler(k.giden)).toEqual(['soru.kabul', 'ret:mesgul']);
    bitir({ durum: 'tamam', girdi: 0, cikti: 0 });
    await bekle();
    const t = kur();
    for (let i = 0; i < SORU_SAATLIK; i += 1) { sor(t.s); await bekle(); }
    t.giden.length = 0;
    sor(t.s);
    await bekle();
    expect(turler(t.giden)).toEqual(['ret:mesgul']);
    t.saat.simdi += 3_600_001;
    t.giden.length = 0;
    sor(t.s);
    await bekle();
    expect(turler(t.giden)[0]).toBe('soru.kabul');
  });

  it('soru.iptal sinyali abort eder; gonder=false koşuyu iptal eder', async () => {
    const asili: Yanitla = (g) => new Promise((coz) => g.sinyal.addEventListener('abort', () => coz({ durum: 'hata' })));
    const k = kur({ yanitla: asili });
    const id = sor(k.s);
    await bekle();
    k.s.cerceve({ t: 'soru.iptal', soruId: kimlikUret() });
    await bekle();
    expect(turler(k.giden)).toEqual(['soru.kabul']);
    k.s.cerceve({ t: 'soru.iptal', soruId: id });
    await bekle();
    expect(turler(k.giden)).toEqual(['soru.kabul']);
    expect(k.loglar).toEqual(['mobil soru: iptal']);
    const kopuk = kur({ yanitla: asili, gonderSonuc: () => false });
    sor(kopuk.s);
    await bekle();
    expect(kopuk.loglar).toEqual(['mobil soru: iptal']);
  });

  it('parçadan önce limitli → ret limitli; boş yanıt → ret hata; istisna → ret hata', async () => {
    const a = kur({ yanitla: async () => ({ durum: 'limitli' }) });
    sor(a.s);
    const b = kur({ yanitla: async () => ({ durum: 'tamam', girdi: 1, cikti: 0 }) });
    sor(b.s);
    const c = kur({ yanitla: async () => { throw new Error(SORU); } });
    sor(c.s);
    await bekle();
    expect(turler(a.giden)).toEqual(['soru.kabul', 'ret:limitli']);
    expect(turler(b.giden)).toEqual(['soru.kabul', 'ret:hata']);
    expect(turler(c.giden)).toEqual(['soru.kabul', 'ret:hata']);
    expect(c.loglar.join('\n')).not.toContain(SORU);
  });

  it('soruIstemi ve parcala', () => {
    expect(soruIstemi([{ rol: 'kullanici', metin: 'Tek' }])).toBe('Tek');
    expect(soruIstemi([
      { rol: 'kullanici', metin: 'Bir' }, { rol: 'asistan', metin: 'İki' }, { rol: 'kullanici', metin: 'Üç' },
    ])).toBe('Önceki konuşma:\n[Kullanıcı] Bir\n[Asistan] İki\n\nŞimdiki soru:\nÜç');
    expect(parcala('')).toEqual([]);
    expect(parcala('abcde', 2)).toEqual(['ab', 'cd', 'e']);
  });
});

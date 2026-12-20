// ⌘K palet dizini: kurulum, öneriler, sıralama (önek > kelime başı > alt dize), proje durumu sırası, satır sınırı.
import { describe, expect, it } from 'vitest';
import { dizinKur, duzListe, eslesmePuani, paletSuz, type DizinGirdisi } from '../../src/renderer/kabuk/paletDizini.js';
import { VARSAYILAN_KURUMLAR } from '../../src/renderer/ortak/kurumlar.js';

function girdi(ek: Partial<DizinGirdisi> = {}): DizinGirdisi {
  return {
    sahne: {
      odalar: [{ id: 'oda-mv', ad: 'Meanval odası', kurum: 'meanval' }, { id: 'mutfak', ad: 'Mutfak' }],
      calisanlar: [{ id: 'backend', oda: 'oda-mv', tur: 'rol' }, { id: 'gm', oda: 'oda-mv', tur: 'yonetim' }],
      projeler: [
        { id: 'eski-site', ad: 'Eski site', kurum: 'meanval', durum: 'arsiv' },
        { id: 'bekleyen', ad: 'Bekleyen iş', kurum: 'ark', durum: 'beklemede' },
        { id: 'ofis', ad: 'Ofis', kurum: 'meanval', durum: 'aktif' },
        { id: 'deneme', ad: 'Deneme', kurum: 'ark', durum: 'gecici' },
      ],
    },
    kurumlar: [...VARSAYILAN_KURUMLAR, { id: 'ark', ad: 'ARK', renk: '#27AE60' }],
    sahneAcik: false,
    aksam: false,
    calisanlar: true,
    ...ek,
  };
}

describe('dizinKur', () => {
  it('sekmeler grup adıyla, projeler durum sırasıyla, yönetim çalışanı dışarıda; kimlikler tekil', () => {
    const d = dizinKur(girdi());
    expect(d.find((o) => o.id === 'sekme-vadeler')?.etiket).toBe('Para › Vadeler');
    expect(d.find((o) => o.id === 'sekme-musteriler')?.etiket).toBe('Para › Müşteriler');
    expect(d.find((o) => o.id === 'sekme-projeler')?.etiket).toBe('Projeler');
    expect(d.filter((o) => o.grup === 'projeler').map((o) => o.etiket)).toEqual(['Ofis', 'Deneme', 'Bekleyen iş', 'Eski site']);
    const arsiv = d.find((o) => o.id === 'proje-eski-site');
    expect(arsiv).toMatchObject({ soluk: true, rozet: 'Arşiv', oneri: false });
    expect(d.find((o) => o.id === 'proje-bekleyen')).toMatchObject({ soluk: true, rozet: 'Beklemede' });
    expect(d.find((o) => o.id === 'proje-ofis')).toMatchObject({ soluk: false, rozet: undefined, oneri: true });
    expect(d.filter((o) => o.grup === 'calisanlar').map((o) => o.etiket)).toEqual(['backend']);
    expect(new Set(d.map((o) => o.id)).size).toBe(d.length);
  });

  it('çalışan seçimi bağlı değilse çalışanlar girmez; sahne yoksa yalnız sekme/kurum/komut', () => {
    expect(dizinKur(girdi({ calisanlar: false })).some((o) => o.grup === 'calisanlar')).toBe(false);
    const d = dizinKur(girdi({ sahne: null }));
    expect(new Set(d.map((o) => o.grup))).toEqual(new Set(['sekmeler', 'kurumlar', 'komutlar']));
  });

  it('uzak (adsız envanter) depolar girmez; Kişisel beş alt bölümü adla girer', () => {
    const temel = girdi();
    const sahne = temel.sahne === null ? null : {
      ...temel.sahne,
      projeler: [...temel.sahne.projeler, { id: 'gh:R_kgDOAbc', kurum: 'atanmamis:uzak', durum: 'aktif' as const, uzak: true }],
    };
    const d = dizinKur({ ...temel, sahne });
    expect(d.some((o) => o.etiket.startsWith('gh:'))).toBe(false);
    const kisisel = d.filter((o) => o.eylem.tur === 'kisisel').map((o) => o.etiket);
    expect(kisisel).toEqual(['Kişisel › Bugün', 'Kişisel › Takvim', 'Kişisel › Notlar', 'Kişisel › Finans', 'Kişisel › İş ilanları']);
    expect(duzListe(paletSuz(d, 'notlar'))[0]?.etiket).toBe('Kişisel › Notlar');
  });

  it('komut etiketleri sahne durumuna göre; yasak eylem yok (yalnız gezinme/sahne)', () => {
    const kapali = dizinKur(girdi()).filter((o) => o.grup === 'komutlar').map((o) => o.etiket);
    expect(kapali).toEqual(['Sahneyi aç', 'Sahne: Ana ofis', 'Sahne: Ortak alanlar', 'Sahne: Akşam', 'Sahne: Sinema kipi']);
    const acik = dizinKur(girdi({ sahneAcik: true, aksam: true })).filter((o) => o.grup === 'komutlar').map((o) => o.etiket);
    expect(acik).toContain('Sahneyi kapat');
    expect(acik).toContain('Sahne: Gündüz');
    const turler = new Set(dizinKur(girdi()).map((o) => o.eylem.tur));
    expect([...turler].every((t) => ['sekme', 'kisisel', 'proje', 'kurum', 'calisan', 'oda', 'komut'].includes(t))).toBe(true);
  });
});

describe('eslesmePuani', () => {
  const oge = (etiket: string, ...alanlar: string[]) => ({ etiket, alanlar: [etiket, ...alanlar] });
  it('tam önek 0, kelime başı 1, alt dize 2, eşleşmezse null; Türkçe katlama', () => {
    expect(eslesmePuani('vade', oge('Para › Vadeler', 'Vadeler'))).toBe(1);
    expect(eslesmePuani('vade', { etiket: 'Para › Vadeler', alanlar: ['Vadeler', 'Para'] })).toBe(0);
    expect(eslesmePuani('para', oge('Para › Vadeler'))).toBe(0);
    expect(eslesmePuani('dele', oge('Para › Vadeler'))).toBe(2);
    expect(eslesmePuani('xyz', oge('Para › Vadeler'))).toBeNull();
    expect(eslesmePuani('isim', oge('İşim'))).toBe(0);
    expect(eslesmePuani('kis', oge('Kişisel › Bugün'))).toBe(0);
  });
});

describe('paletSuz', () => {
  it('boş sorgu: yalnız sekmeler + aktif/geçici projeler', () => {
    const b = paletSuz(dizinKur(girdi()), '  ');
    expect(b.map((x) => x.grup)).toEqual(['sekmeler', 'projeler']);
    expect(b[1]?.ogeler.map((o) => o.etiket)).toEqual(['Ofis', 'Deneme']);
  });

  it('sorguda önek eşleşmesi önce; gruplar en iyi puana göre; arşiv de bulunur', () => {
    const b = paletSuz(dizinKur(girdi()), 'eski');
    expect(b[0]?.grup).toBe('projeler');
    expect(b[0]?.ogeler[0]?.etiket).toBe('Eski site');
    const ofis = paletSuz(dizinKur(girdi()), 'ofis');
    expect(ofis[0]?.ogeler[0]?.etiket).toBe('Ofis');
    expect(ofis.map((x) => x.ad)).toContain('Komutlar');
  });

  it('kurum adıyla proje bulunur; durum adıyla aranabilir', () => {
    const ark = duzListe(paletSuz(dizinKur(girdi()), 'ark')).map((o) => o.id);
    expect(ark).toEqual(expect.arrayContaining(['kurum-ark', 'proje-bekleyen', 'proje-deneme']));
    expect(duzListe(paletSuz(dizinKur(girdi()), 'arşiv')).map((o) => o.id)).toEqual(['proje-eski-site']);
  });

  it('en çok N satır', () => {
    const d = dizinKur(girdi());
    expect(duzListe(paletSuz(d, '', 5))).toHaveLength(5);
    expect(duzListe(paletSuz(d, 'e')).length).toBeLessThanOrEqual(40);
  });
});

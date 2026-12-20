// Bulgu 7: YAML profili olmayan ama servisin 2+ profil algıladığı proje telefonda seçiciyle çalıştırılır;
// kayıt modunda profiller opak iner, sıra değişince eski opak kimlik başka profili başlatmaz.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { kimlikUret, type MacYuk, type TelYuk } from '@ofis/mobil-protokol';
import type { OfisYaml } from '@ofis/contracts';
import { akit, kopruTestKur, type SahteTelefon, type TestKurulumu } from './sahteRole.js';

let t: TestKurulumu | null = null;
afterEach(() => { t?.kopru.baglanti.kapat(); t = null; });

type Sonuc = Extract<MacYuk, { tur: 'islem.sonuc' }>;
type ProjeListe = Extract<MacYuk, { tur: 'proje.liste' }>;
type OnayListe = Extract<MacYuk, { tur: 'onay.liste' }>;

async function gonderBekle(k: TestKurulumu, tel: SahteTelefon, macX: string, macEd: string, y: TelYuk): Promise<Sonuc> {
  k.role.tmEkle(await tel.zarf(y, macX, k.zaman.simdi));
  for (let i = 0; i < 400; i++) {
    const s = (await k.yukler(tel, macEd)).find((x): x is Sonuc => x.tur === 'islem.sonuc' && x.islemId === y.islemId);
    if (s !== undefined) return s;
    await akit(2);
  }
  throw new Error('sonuç gelmedi');
}

/** Koşulu sağlayan son `proje.liste` yükü. */
async function projeListesi(k: TestKurulumu, tel: SahteTelefon, macEd: string, kosul: (l: ProjeListe) => boolean): Promise<ProjeListe> {
  for (let i = 0; i < 400; i++) {
    const l = (await k.yukler(tel, macEd)).filter((y): y is ProjeListe => y.tur === 'proje.liste').at(-1);
    if (l !== undefined && kosul(l)) return l;
    await akit(2);
  }
  throw new Error('proje listesi gelmedi');
}

async function calistirKarti(k: TestKurulumu, tel: SahteTelefon, macEd: string, istekId: string): Promise<OnayListe['kartlar'][number]> {
  for (let i = 0; i < 400; i++) {
    const l = (await k.yukler(tel, macEd)).filter((y): y is OnayListe => y.tur === 'onay.liste').at(-1);
    const kart = l?.kartlar.find((c) => c.tur === 'calistir' && c.hedefId === istekId);
    if (kart !== undefined) return kart;
    await akit(2);
  }
  throw new Error('kart gelmedi');
}

const YAML_SIZ = { projeler: { kanarya: { kurum: 'meanval', ad: 'Kanarya' } } } as Partial<OfisYaml>;

function servis(profiller: () => string[]): { profiller: () => Promise<{ profiller: { id: string }[] }>; baslat: ReturnType<typeof vi.fn> } & Record<string, unknown> {
  return {
    profiller: async () => ({ profiller: profiller().map((id) => ({ id })) }),
    baslat: vi.fn(async () => ({})), uzaktanHazirlik: () => undefined, uzaktanIstekler: { liste: () => [] },
  };
}

const iste = (projeId: string, profilId?: string): TelYuk =>
  ({ tur: 'calistir.iste', islemId: kimlikUret(), projeId, ...(profilId === undefined ? {} : { profilId }) });

describe('YAML dışı çok profilli proje', () => {
  it('profilsiz istek "Profil seç" ile reddedilir, telefon servis profillerini alır; seçilen profil kart onayıyla başlar', async () => {
    const c = servis(() => ['web', 'api']);
    const k = kopruTestKur({ yaml: YAML_SIZ, ek: { calistir: c as never } });
    t = k;
    const { macEd, macX, tel } = await k.hazirla();
    await k.baglan();
    await k.oturumAc(tel, macX);
    expect(await gonderBekle(k, tel, macX, macEd, iste('kanarya'))).toMatchObject({ durum: 'ret', kod: 'calistir_hatasi', mesaj: 'Profil seç' });
    const liste = await projeListesi(k, tel, macEd, (l) => (l.projeler[0]?.profiller.length ?? 0) > 0);
    expect(liste.projeler.find((p) => p.id === 'kanarya')?.profiller).toEqual(['web', 'api']);
    const y = iste('kanarya', 'api');
    expect(await gonderBekle(k, tel, macX, macEd, y)).toMatchObject({ durum: 'tamam', mesaj: 'Onay bekliyor' });
    const kart = await calistirKarti(k, tel, macEd, y.islemId);
    expect(kart.ayrinti).toBe('Profil: api');
    expect(c.baslat).not.toHaveBeenCalled();
    if (kart.jetonOnayla === undefined) throw new Error('jeton yok');
    expect(await gonderBekle(k, tel, macX, macEd, { tur: 'onay.karar', islemId: kimlikUret(), jeton: kart.jetonOnayla, karar: 'onayla' }))
      .toMatchObject({ durum: 'tamam', mesaj: 'Başlatıldı' });
    expect(c.baslat).toHaveBeenCalledTimes(1);
    expect(c.baslat).toHaveBeenCalledWith('kanarya', 'api');
  });

  it('kayıt modunda profiller opak iner; profil-2 isteğinin kartı opak adı gösterir', async () => {
    const c = servis(() => ['web', 'api']);
    const k = kopruTestKur({ yaml: YAML_SIZ, ek: { calistir: c as never } });
    t = k;
    const { macEd, macX, tel } = await k.hazirla();
    await k.baglan();
    await k.oturumAc(tel, macX);
    k.mod.ayarla(true);
    await akit(10);
    const projeId = k.mod.sozlukDisiAd('proje', 'kanarya');
    expect(await gonderBekle(k, tel, macX, macEd, iste(projeId))).toMatchObject({ durum: 'ret', mesaj: 'Profil seç' });
    const liste = await projeListesi(k, tel, macEd, (l) => (l.projeler[0]?.profiller.length ?? 0) > 0);
    expect(liste.projeler[0]?.profiller).toEqual(['profil-1', 'profil-2']);
    expect(JSON.stringify(liste)).not.toMatch(/"(web|api)"/);
    const y = iste(projeId, 'profil-2');
    expect(await gonderBekle(k, tel, macX, macEd, y)).toMatchObject({ durum: 'tamam' });
    expect((await calistirKarti(k, tel, macEd, y.islemId)).ayrinti).toBe('Profil: profil-2');
  });

  it('kayıt modunda servis sırası değişince eski opak profil reddedilir, hiçbir şey başlamaz', async () => {
    let sira = ['web', 'api'];
    const c = servis(() => sira);
    const k = kopruTestKur({ yaml: YAML_SIZ, ek: { calistir: c as never } });
    t = k;
    const { macEd, macX, tel } = await k.hazirla();
    await k.baglan();
    await k.oturumAc(tel, macX);
    k.mod.ayarla(true);
    await akit(10);
    const projeId = k.mod.sozlukDisiAd('proje', 'kanarya');
    await gonderBekle(k, tel, macX, macEd, iste(projeId));
    await projeListesi(k, tel, macEd, (l) => (l.projeler[0]?.profiller.length ?? 0) > 0);
    sira = ['api', 'web'];
    expect(await gonderBekle(k, tel, macX, macEd, iste(projeId, 'profil-2'))).toMatchObject({ durum: 'ret', kod: 'calistir_hatasi', mesaj: 'Profil seç' });
    expect(c.baslat).not.toHaveBeenCalled();
  });

  it('kayıt modunda YAML profili + algılanan profiller: ilk dokunuş YAML profilini başlatır, sıra yaml önde kalır', async () => {
    const c = servis(() => ['web', 'api', 'dev']);
    const k = kopruTestKur({ ek: { calistir: c as never } });
    t = k;
    const { macEd, macX, tel } = await k.hazirla();
    await k.baglan();
    await k.oturumAc(tel, macX);
    k.mod.ayarla(true);
    await akit(10);
    const projeId = k.mod.sozlukDisiAd('proje', 'kanarya');
    const y = iste(projeId, 'profil-1');
    expect(await gonderBekle(k, tel, macX, macEd, y)).toMatchObject({ durum: 'tamam', mesaj: 'Onay bekliyor' });
    await projeListesi(k, tel, macEd, (l) => l.projeler[0]?.profiller.length === 3);
    const kart = await calistirKarti(k, tel, macEd, y.islemId);
    if (kart.jetonOnayla === undefined) throw new Error('jeton yok');
    await gonderBekle(k, tel, macX, macEd, { tur: 'onay.karar', islemId: kimlikUret(), jeton: kart.jetonOnayla, karar: 'onayla' });
    expect(c.baslat).toHaveBeenCalledWith('kanarya', 'dev');
    // İkinci dokunuş da aynı profili çözer (profil-1 hâlâ dev).
    const y2 = iste(projeId, 'profil-1');
    expect(await gonderBekle(k, tel, macX, macEd, y2)).toMatchObject({ durum: 'tamam' });
    const kart2 = await calistirKarti(k, tel, macEd, y2.islemId);
    if (kart2.jetonOnayla === undefined) throw new Error('jeton yok');
    await gonderBekle(k, tel, macX, macEd, { tur: 'onay.karar', islemId: kimlikUret(), jeton: kart2.jetonOnayla, karar: 'onayla' });
    expect(c.baslat).toHaveBeenLastCalledWith('kanarya', 'dev');
  });

  it('YAML profil değişikliği önbelleği geçersiz kılar; eşitleme güncel listeyi yollar', async () => {
    let sira = ['dev'];
    const c = servis(() => sira);
    const k = kopruTestKur({ ek: { calistir: c as never } });
    t = k;
    const { macEd, macX, tel } = await k.hazirla();
    await k.baglan();
    await k.oturumAc(tel, macX);
    expect(await gonderBekle(k, tel, macX, macEd, iste('kanarya', 'dev'))).toMatchObject({ durum: 'tamam' });
    const proje = k.yaml.projeler?.kanarya;
    if (proje === undefined) throw new Error('proje yok');
    k.yamlYaz({ ...k.yaml, projeler: { kanarya: { ...proje, calistir: [...proje.calistir ?? [], { id: 'prod', ad: 'Prod', komut: 'pnpm start' }] } } });
    sira = ['dev', 'prod'];
    await gonderBekle(k, tel, macX, macEd, { tur: 'esitle.iste', islemId: kimlikUret(), neler: ['proje'] });
    const liste = await projeListesi(k, tel, macEd, (l) => l.projeler[0]?.profiller.length === 2);
    expect(liste.projeler[0]?.profiller).toEqual(['dev', 'prod']);
  });

  it('silinmiş profil "Profil yok" alır ve telefon güncel listeyi alır', async () => {
    let sira = ['web', 'api'];
    const c = servis(() => sira);
    const k = kopruTestKur({ yaml: YAML_SIZ, ek: { calistir: c as never } });
    t = k;
    const { macEd, macX, tel } = await k.hazirla();
    await k.baglan();
    await k.oturumAc(tel, macX);
    await gonderBekle(k, tel, macX, macEd, iste('kanarya'));
    await projeListesi(k, tel, macEd, (l) => l.projeler[0]?.profiller.length === 2);
    sira = ['web'];
    expect(await gonderBekle(k, tel, macX, macEd, iste('kanarya', 'api'))).toMatchObject({ durum: 'ret', mesaj: 'Profil yok' });
    const liste = await projeListesi(k, tel, macEd, (l) => l.projeler[0]?.profiller.length === 1);
    expect(liste.projeler[0]?.profiller).toEqual(['web']);
  });

  it('regresyon: YAML tek profilli proje profilsiz istekle kart açar', async () => {
    const k = kopruTestKur();
    t = k;
    const { macEd, macX, tel } = await k.hazirla();
    await k.baglan();
    await k.oturumAc(tel, macX);
    const y = iste('kanarya');
    expect(await gonderBekle(k, tel, macX, macEd, y)).toMatchObject({ durum: 'tamam', mesaj: 'Onay bekliyor' });
    expect((await calistirKarti(k, tel, macEd, y.islemId)).ayrinti).toBe('Profil: dev');
    expect(k.calistir.baslat).not.toHaveBeenCalled();
  });
});

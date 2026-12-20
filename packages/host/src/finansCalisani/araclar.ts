// `ofis-finans` araç tanımları: okuma araçları burada, yazım araçları `yazimAraclari.ts`'te. Her araç girdiyi tam
// şemayla ayrıştırır, sonucu sıkışık JSON metni olarak döndürür; hata kodu modele gider (iç ayrıntı gitmez).
// Kayıt modu açılırsa ya da etkin Showcase hedefi yansımanınkinden farklıysa araçlar çalışmaz.
import type { z } from 'zod';
import { FINANS_TALIMATI } from './talimat.js';
import { tahsilatTarihiOner } from './tarih.js';
import { kalemOzeti, topluKalemleri } from './toplu.js';
import { SEKILLER, SEMALAR, type AracAdi, type AracGirdisi } from './semalar.js';
import { FinansHatasi, type FinansKosu, type FinansServisleri } from './tipler.js';

/** Tek araç yanıtının üst sınırı (karakter); aşan okuma daraltılmalı. */
export const ARAC_YANIT_AZAMI = 200_000;
export const KARTLAR_AZAMI = 100;

/** Tür takma adı (arayüz değil): MCP `CallToolResult`'ın dizin imzasına atanabilsin. */
export type AracYaniti = {
  content: { type: 'text'; text: string }[];
  isError?: true;
};

export interface FinansAraci {
  ad: AracAdi;
  aciklama: string;
  sekil: z.ZodRawShape;
  yazar: boolean;
  calistir(girdi: unknown): Promise<AracYaniti>;
}

const metin = (veri: unknown, hata = false): AracYaniti => ({
  content: [{ type: 'text', text: JSON.stringify(veri) }], ...(hata ? { isError: true as const } : {}),
});

function hataKodu(hata: unknown): string | null {
  return typeof hata === 'object' && hata !== null && 'kod' in hata && typeof hata.kod === 'string' ? hata.kod : null;
}

export interface AracOrtami {
  s: Pick<FinansServisleri, 'hedefGecerli'>;
  kosu: FinansKosu;
}

export function aracTanimi<A extends AracAdi>(
  ad: A, aciklama: string, yazar: boolean, o: AracOrtami, isle: (p: AracGirdisi<A>) => unknown,
): FinansAraci {
  const sema: z.ZodType = SEMALAR[ad];
  return {
    ad, aciklama, sekil: SEKILLER[ad], yazar,
    async calistir(girdi) {
      if (o.kosu.kayitModuAcik()) return metin({ hata: 'kayit_modu', mesaj: 'Kayıt modunda finans araçları kapalı' }, true);
      if (!o.s.hedefGecerli()) return metin({ hata: 'hedef_degisti', mesaj: 'Showcase bağı yok ya da yansıma başka hedeften' }, true);
      const p = sema.safeParse(girdi ?? {});
      if (!p.success) {
        const ayrinti = p.error.issues.slice(0, 10).map((i) => `${i.path.join('.') || '(kök)'}: ${i.message}`);
        return metin({ hata: 'girdi_gecersiz', ayrinti }, true);
      }
      try {
        const sonuc = await isle(p.data as AracGirdisi<A>);
        const yanit = metin(sonuc);
        const [ilk] = yanit.content;
        if (ilk !== undefined && ilk.text.length > ARAC_YANIT_AZAMI) {
          return metin({ hata: 'yanit_buyuk', mesaj: 'Yanıt çok büyük; müşteri ya da tür ile daralt' }, true);
        }
        return yanit;
      } catch (hata) {
        const kod = hataKodu(hata);
        if (kod === null) return metin({ hata: 'ic_hata', mesaj: 'Beklenmeyen hata' }, true);
        return metin({ hata: kod, mesaj: hata instanceof Error ? hata.message.slice(0, 300) : '' }, true);
      }
    },
  };
}

export function okumaAraclari(s: FinansServisleri, kosu: FinansKosu): FinansAraci[] {
  const o: AracOrtami = { s, kosu };
  const bakim = () => {
    const b = s.bakim();
    if (b === null) throw new FinansHatasi('yansima_eski', 'Bakım servisi hazır değil');
    return b;
  };
  return [
    aracTanimi('musteri_liste', 'Müşteri listesi (yansıma): bakiye, gecikme, hizmet sayısı. kapsam: etkin (varsayılan) ya da tumu.',
      false, o, (p) => s.musteri.liste(p)),
    aracTanimi('musteri_detay', 'Tek müşterinin hizmetleri, ödemeleri (alacak/tahsilat) ve teklifleri.',
      false, o, (p) => {
        const d = s.musteri.detay(p);
        // Doğrudan yazım yalnız bu koşuda ayrıntısı okunan müşteriye (defter metni başka müşteriye yazdıramaz).
        kosu.okunanMusteriler.add(p.musteriId);
        return d;
      }),
    aracTanimi('finans_dokumu', 'Tüm açık alacaklar, yenilemeler ve tahsilatlar (son yansıma).', false, o, () => s.musteri.finansDokumu()),
    aracTanimi('eksikler', 'Müşteri başına eksik kayıt alanları ve açık düzeltme kartları.', false, o, () => s.eksikler()),
    aracTanimi('bakim_durumu', 'Bakım rozetleri ve hizmet adımları; musteriId verilirse o müşterinin şeridi. Bakım tarifesini de döndürür.',
      false, o, (p) => {
        const b = bakim();
        return { tarife: s.tarife(), hazir: b.hazirMi(), ...(p.musteriId === undefined ? { durum: b.durum() } : { serit: b.serit(p.musteriId) }) };
      }),
    aracTanimi('fatura_kuyrugu', 'Fatura kuyruğu: sınıf ve müşteriye göre süzülebilir.', false, o, (p) => {
      const f = s.fatura();
      if (f === null) throw new FinansHatasi('yansima_eski', 'Fatura servisi hazır değil');
      return f.kuyruk(p);
    }),
    aracTanimi('kartlar', `Onay kutusu kartları (varsayılan açıklar); en çok ${KARTLAR_AZAMI} kart. tur ve musteriId ile daralt. `
      + 'Toplu muafiyet kartında kalemOzeti döner (fatura_toplu_gerekmez için).',
      false, o, (p) => {
        const l = s.oneriListe({ ...(p.tur === undefined ? {} : { tur: p.tur }), ...(p.kapsam === undefined ? {} : { kapsam: p.kapsam }) });
        const kartlar = l.kartlar.filter((k) => p.musteriId === undefined || k.musteriId === p.musteriId).map((k) => {
          const kalemler = k.tur === 'fatura_toplu_muaf' ? topluKalemleri(s, k.id) : null;
          return kalemler === null ? k : { ...k, kalemOzeti: kalemOzeti(kalemler) };
        });
        return { acikSayilari: l.acikSayilari, kartlar: kartlar.slice(0, KARTLAR_AZAMI), ...(kartlar.length > KARTLAR_AZAMI ? { kirpildi: true } : {}) };
      }),
    aracTanimi('esitle', 'Showcase kesitini yeniden çeker (yazımdan sonra taze yansıma).', false, o, () => s.musteri.esitleTaze()),
    aracTanimi('tahsilat_tarihi_oner', 'Proje bedeli için tahsilat tarihi önerisi: alan adı hizmetinin ilk dönem başlangıcı, yoksa ilk commit + 14 gün.',
      false, o, (p) => tahsilatTarihiOner(s, p.musteriId, p.alan)),
    aracTanimi('kurallar', 'Finans çalışanının kuralları (talimat).', false, o, () => ({ kurallar: FINANS_TALIMATI })),
  ];
}

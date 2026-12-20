// İş kabul kaydında yenilenen hizmet kuralı (host kayitOnizle ile aynı): eksik önceden söylenir, formdan düzeltilir.
import { INTAKE_SORU_METINLERI, type IntakeSoru, type IntakeTaslagi } from '@ofis/contracts';
import type { AlanGirdisi, HizmetSatiri } from './formKarma.js';

type Hizmet = NonNullable<IntakeTaslagi['yenilenenHizmetler']['deger']>[number];

function hizmetler(t: IntakeTaslagi): readonly Hizmet[] {
  return t.yenilenenHizmetler.durum === 'dolu' ? t.yenilenenHizmetler.deger ?? [] : [];
}

/** Hizmet satırlarını kayda kapatan sorunlar; kayıt modunda değer gizli geldiği için boş döner. */
export function hizmetSorunlari(t: IntakeTaslagi): string[] {
  const liste = hizmetler(t);
  const sorunlar = liste.flatMap((h, i) => {
    const no = `${i + 1}. hizmet`;
    return [
      ...(h.periodEnd === null ? [`${no}: dönem sonu yok`] : []),
      ...(h.periodEnd !== null && h.periodStart !== null && h.periodStart > h.periodEnd ? [`${no}: dönem başı dönem sonundan sonra`] : []),
      ...(h.type === 'diger' ? [`${no}: "Diğer" türü kaydedilemez`] : []),
      ...(h.tutarKurus !== null && h.paraBirimi === null ? [`${no}: tutarın para birimi yok`] : []),
    ];
  });
  if (new Set(liste.map((h) => h.key)).size !== liste.length) sorunlar.push('Aynı hizmet iki kez yazılmış');
  return sorunlar;
}

/** Tutarlı hizmet varken "fiyata dahil mi" yanıtsızsa kayıt olmaz. */
function dahilEksik(t: IntakeTaslagi): boolean {
  return hizmetler(t).some((h) => h.tutarKurus !== null) && t.hizmetFiyataDahil.deger === null;
}

/** İş kabul kaydı için hizmet uyarısı; sorun yoksa null. */
export function hizmetUyarisi(t: IntakeTaslagi): string | null {
  const s = [...hizmetSorunlari(t), ...(dahilEksik(t) ? ['hizmet tutarının fiyata dahil olup olmadığı yanıtlanmalı'] : [])];
  return s.length === 0 ? null : `İş kabul kaydı için hizmet satırları düzeltilmeli: ${s.join('; ')}. Eksik alanlar formundan düzeltin.`;
}

const DUZELTME_SORUSU = 'Hizmet satırlarını düzeltin: iş kabul kaydı için her hizmetin dönem sonu gerekir.';
const VADE_SORUSU = 'Taksitlerin vadesini yazın: iş kabul kaydı her taksitte vade ister.';

/** Vadesi boş taksit iş kabul kaydında geçmez (host kayitOnizle); kayıt modunda değer gizli geldiği için boş döner. */
function vadesizTaksit(t: IntakeTaslagi): boolean {
  return t.odemePlani.durum === 'dolu' && (t.odemePlani.deger ?? []).some((o) => o.vade === null);
}

/** Host sorusu olmasa da (alan "Dolu") modelsiz düzeltme için form sorusu eklenir. */
export function duzeltmeSorulari(t: IntakeTaslagi, sorular: readonly IntakeSoru[]): IntakeSoru[] {
  const ek: IntakeSoru[] = [];
  if (hizmetSorunlari(t).length > 0) ek.push({ alan: 'yenilenenHizmetler', soru: DUZELTME_SORUSU });
  if (dahilEksik(t)) ek.push({ alan: 'hizmetFiyataDahil', soru: INTAKE_SORU_METINLERI.hizmetFiyataDahil });
  if (vadesizTaksit(t)) ek.push({ alan: 'odemePlani', soru: VADE_SORUSU });
  return [...sorular, ...ek.filter((e) => !sorular.some((s) => s.alan === e.alan))];
}

function tutarGirdisi(kurus: number | null): string {
  return kurus === null ? '' : `${Math.trunc(kurus / 100)},${String(kurus % 100).padStart(2, '0')}`;
}

/** Düzeltme formu mevcut satırlarla açılır; sağlayıcı ve dönem başı korunur. */
function hizmetGirdileri(t: IntakeTaslagi): HizmetSatiri[] {
  return hizmetler(t).map((h) => ({
    tur: h.type, etiket: h.label, tutar: tutarGirdisi(h.tutarKurus), paraBirimi: h.paraBirimi ?? 'TRY',
    bitis: h.periodEnd ?? '', saglayici: h.provider, donemBasi: h.periodStart,
  }));
}

/** Taksitler form biçiminde (`tutar ; vade ; açıklama`); vade boşsa kullanıcı yalnız tarihi ekler. */
function taksitGirdisi(t: IntakeTaslagi): string {
  return (t.odemePlani.deger ?? []).map((o) => `${tutarGirdisi(o.tutarKurus)} ; ${o.vade ?? ''} ; ${o.aciklama ?? ''}`.trim()).join('\n');
}

/** Düzeltme formunun ilk değerleri: taslakta hizmet satırı ya da vadesiz taksit varsa onlarla açılır. */
export function formBaslangici(t: IntakeTaslagi): Record<string, AlanGirdisi> {
  const satirlar = hizmetGirdileri(t);
  return {
    ...(satirlar.length === 0 ? {} : { yenilenenHizmetler: satirlar }),
    ...(vadesizTaksit(t) ? { odemePlani: taksitGirdisi(t) } : {}),
  };
}

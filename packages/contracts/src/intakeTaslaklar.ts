// Yarım taslak verisi ayrı metotlarda (astra 6): `intake.onizle` ve `intake.durum {bekleyen}` yanıtları
// e8f18d8 istemcisinin katı şemalarına uysun diye sıradaki sorular ve taslak listesi ek alan olarak gelmez.
import { z } from 'zod';
import { INTAKE_ALAN_ADLARI, INTAKE_KAYIT_SORU_METINLERI, IntakeSoruSemasi, type IntakeAlanAdi } from './intake.js';
import { IntakeYarimTaslakSemasi } from './m1a.js';

/** `intake.sorular {oturumId}`: yarım taslağa dönüşte formun açılacağı sıradaki eksik sorular. */
export const IntakeSorularSonucuSemasi = z.strictObject({ sorular: z.array(IntakeSoruSemasi).max(3) });
export const IntakeTaslaklarParamsSemasi = z.strictObject({});
/** `intake.taslaklar`: onaya gelmemiş yarım taslaklar; etiket yalnız kayıt modu kapalıyken. */
export const IntakeYarimTaslaklarSemasi = z.strictObject({ taslaklar: z.array(IntakeYarimTaslakSemasi).max(20) });
export type IntakeSorularSonucu = z.infer<typeof IntakeSorularSonucuSemasi>;
export type IntakeYarimTaslaklar = z.infer<typeof IntakeYarimTaslaklarSemasi>;

const ALANLAR: ReadonlySet<string> = new Set(INTAKE_ALAN_ADLARI);

/** Kayıt modunda yalnız alan adı ve sabit kayıt sorusu çıkar (model sorusu ad içerebilir); değilse fail-closed. */
export function intakeSorularSunumu(sonuc: unknown): IntakeSorularSonucu {
  const s = IntakeSorularSonucuSemasi.parse(sonuc);
  const sabit = s.sorular.every((x) => ALANLAR.has(x.alan) && x.soru === INTAKE_KAYIT_SORU_METINLERI[x.alan as IntakeAlanAdi]);
  if (!sabit) throw new Error('Kayıt modunda kurulmamış intake soruları');
  return s;
}

/** `intake.taslaklar` kayıt modu sunumu: etiket (iş/firma adı) düşer; anahtar ve `asama` genel sözlükten korunur. */
export function intakeTaslaklarSunumu(sonuc: unknown): IntakeYarimTaslaklar {
  const s = IntakeYarimTaslaklarSemasi.parse(sonuc);
  return {
    taslaklar: s.taslaklar.map((t) => ({ oturumId: t.oturumId, guncellendi: t.guncellendi, eksikSayisi: t.eksikSayisi, asama: t.asama })),
  };
}

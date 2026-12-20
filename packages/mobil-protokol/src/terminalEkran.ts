// Gömülü terminal telefonda: ekran isteği, tuş ve sonlandırma (tel → mac), görünen ekran (mac → tel, canlı, saklanmaz).
// Tuş yalnız sabit kümeden; ham metin yok (metin is.yanitla ile gider). yukler.ts buradan alır; tersi yok.
import { z } from 'zod';
import { Kimlik22Semasi } from './kimlik.js';
import { TerminalIdSemasi } from './masaIs.js';

const Tam = z.int().nonnegative();

export const TERMINAL_EKRAN_SATIR_EN_COK = 80;
export const TERMINAL_EKRAN_SUTUN_EN_COK = 300;
export const TERMINAL_TUSLARI = [
  'enter', 'esc', 'yukari', 'asagi', 'sol', 'sag', 'tab', 'bosluk', 'sil', 'ctrl-c', '1', '2', '3', '4', '5',
] as const;
export const TerminalTusuSemasi = z.enum(TERMINAL_TUSLARI);

/** Görünen ekranı ister; Mac `terminal.ekran` yükünü gönderir, sonra işlem sonucunu. */
export const TerminalEkranIsteYukuSemasi = z.strictObject({
  tur: z.literal('terminal.ekran.iste'),
  islemId: Kimlik22Semasi,
  gorevId: TerminalIdSemasi,
});

/** Tek tuş (seçim diyaloğu, ok, Esc...). Onay beklerken de yazılır: amacı o diyaloğu çözmek. */
export const TerminalTusYukuSemasi = z.strictObject({
  tur: z.literal('terminal.tus'),
  islemId: Kimlik22Semasi,
  gorevId: TerminalIdSemasi,
  tus: TerminalTusuSemasi,
});

/** Terminali sonlandırır (masaüstündeki kapatmayla aynı yol); oturum sonra Yanıtla ile `--resume` sürer. */
export const TerminalKapatYukuSemasi = z.strictObject({
  tur: z.literal('terminal.kapat'),
  islemId: Kimlik22Semasi,
  gorevId: TerminalIdSemasi,
});

/** Görünen ekran satırları (renk yok, sondaki boş satırlar kırpılmış); termId başına en son olan geçerli. */
export const TerminalEkranYukuSemasi = z.strictObject({
  tur: z.literal('terminal.ekran'),
  modRev: Tam,
  termId: TerminalIdSemasi,
  satirlar: z.array(z.string().max(TERMINAL_EKRAN_SUTUN_EN_COK)).max(TERMINAL_EKRAN_SATIR_EN_COK),
  sutun: z.int().min(1).max(TERMINAL_EKRAN_SUTUN_EN_COK),
  imlecSatir: z.int().min(0).max(TERMINAL_EKRAN_SATIR_EN_COK - 1).optional(),
  zaman: Tam,
});

export type TerminalTusu = z.infer<typeof TerminalTusuSemasi>;
export type TerminalEkranIsteYuku = z.infer<typeof TerminalEkranIsteYukuSemasi>;
export type TerminalTusYuku = z.infer<typeof TerminalTusYukuSemasi>;
export type TerminalKapatYuku = z.infer<typeof TerminalKapatYukuSemasi>;
export type TerminalEkranYuku = z.infer<typeof TerminalEkranYukuSemasi>;

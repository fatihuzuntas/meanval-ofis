// Defter satırı görünümü: tür başına ad/ton/ikon, üst çipler, görev ayrıntısı, hata metinleri ve form yardımcıları.
import type { DefterArayuzu, DefterElleGirdi, DefterElleTuru, DefterIcerigi, DefterSatiri, GorevArayuzu } from '@ofis/contracts';
import { hataMetni } from '../../durum/istemci.js';
import type { IkonAdi } from '../../tasarim/Ikon.js';
import type { Ton } from '../../tasarim/ton.js';

export interface TurGorunumu { ad: string; ton: Ton; ikon: IkonAdi }

export const TUR_GORUNUMU: Readonly<Record<DefterIcerigi['tur'], TurGorunumu>> = {
  durum: { ad: 'Durum', ton: 'surec', ikon: 'dongu' },
  gorev: { ad: 'Görev', ton: 'durgun', ikon: 'kutu' },
  eylem: { ad: 'Eylem', ton: 'iyi', ikon: 'ok' },
  intake: { ad: 'İş Kabul', ton: 'surec', ikon: 'mesaj' },
  git_ilk: { ad: 'İlk commit', ton: 'durgun', ikon: 'zincir' },
  baslangic: { ad: 'Başlangıç', ton: 'iyi', ikon: 'onay' },
  musteri_gorusmesi: { ad: 'Müşteri görüşmesi', ton: 'surec', ikon: 'mesaj' },
  domain: { ad: 'Domain', ton: 'uyari', ikon: 'zincir' },
  odeme: { ad: 'Ödeme', ton: 'iyi', ikon: 'fis' },
  sunucu: { ad: 'Sunucu', ton: 'surec', ikon: 'sunucu' },
  arayuz_oturumu: { ad: 'Arayüz oturumu', ton: 'durgun', ikon: 'anahtar' },
  not: { ad: 'Not', ton: 'durgun', ikon: 'takvim' },
};

export const ELLE_TURLERI: readonly DefterElleTuru[] = [
  'baslangic', 'musteri_gorusmesi', 'domain', 'odeme', 'sunucu', 'arayuz_oturumu', 'not',
];

export const ARAYUZ_ADLARI: Readonly<Record<DefterArayuzu, string>> = {
  'claude-desktop': 'Claude Desktop', 'claude-cli': 'Claude CLI', codex: 'Codex', agy: 'Antigravity', 'claude-web': 'Claude Web',
};
export const GOREV_ARAYUZ_ADLARI: Readonly<Record<GorevArayuzu, string>> = { masaustu: 'Masaüstü', cep: 'Cep', rutin: 'Rutin' };
export const ASAMA_ADLARI = { planlandi: 'Planlandı', yayinda: 'Yayında' } as const;

export function sureMetni(ms: number | null): string {
  if (ms === null) return '—';
  const sn = Math.round(ms / 1000);
  if (sn < 60) return `${sn} sn`;
  const dk = Math.floor(sn / 60);
  return dk < 60 ? `${dk} dk ${sn % 60} sn` : `${Math.floor(dk / 60)} sa ${dk % 60} dk`;
}

export function maliyetMetni(usd: number | null): string {
  return usd === null ? '—' : `$${usd.toFixed(usd < 1 ? 3 : 2)}`;
}

/** Satırın tek cümlelik özeti (başlık yoksa türden türetilir). */
export function satirOzeti(s: DefterSatiri): string {
  const i = s.icerik;
  if (s.baslik !== null && s.baslik !== '') return s.baslik;
  switch (i.tur) {
    case 'durum': return `Durum: ${i.durum}`;
    case 'eylem': return i.eylem === 'deploy' ? 'Yayına alındı' : 'Git push';
    case 'gorev': return i.gizli ? 'Görev (içerik gizli)' : 'Görev';
    default: return TUR_GORUNUMU[i.tur].ad;
  }
}

export interface DefterCipi { anahtar: string; etiket: string; deger: string; saglayici?: string }

function sonSatir(satirlar: readonly DefterSatiri[], tur: DefterIcerigi['tur']): DefterSatiri | undefined {
  return satirlar.find(s => s.icerik.tur === tur);
}

/** Satırlar zamana göre azalan gelir; her tür için en yeni satır çipe girer, yoksa "—". */
export function ustCipler(satirlar: readonly DefterSatiri[], panel: { panelId: string; uygulama: string | null } | null): DefterCipi[] {
  const baslik = (tur: DefterIcerigi['tur']) => {
    const s = sonSatir(satirlar, tur);
    return s === undefined ? '—' : satirOzeti(s);
  };
  const sunucu = sonSatir(satirlar, 'sunucu');
  const sunucuIc = sunucu?.icerik.tur === 'sunucu' ? sunucu.icerik : null;
  const panelMetni = panel === null
    ? sunucuIc === null ? '—' : `${sunucuIc.panelId} · ${ASAMA_ADLARI[sunucuIc.asama]}`
    : `${panel.panelId}${panel.uygulama === null ? '' : ` · ${panel.uygulama}`}`;
  const gorev = satirlar.find(s => s.icerik.tur === 'gorev' && (s.icerik.hesapEtiket !== null || s.icerik.saglayici !== null));
  const gi = gorev?.icerik.tur === 'gorev' ? gorev.icerik : null;
  const hesap: DefterCipi = { anahtar: 'hesap', etiket: 'Son hesap', deger: gi === null ? '—' : gi.hesapEtiket ?? gi.saglayici ?? '—' };
  if (gi?.saglayici != null) hesap.saglayici = gi.saglayici;
  return [
    { anahtar: 'baslangic', etiket: 'Başlangıç', deger: baslik('baslangic') },
    { anahtar: 'musteri', etiket: 'Müşteri', deger: baslik('musteri_gorusmesi') },
    { anahtar: 'domain', etiket: 'Domain', deger: baslik('domain') },
    { anahtar: 'odeme', etiket: 'Ödeme', deger: baslik('odeme') },
    { anahtar: 'sunucu', etiket: 'Sunucu', deger: panelMetni },
    hesap,
  ];
}

const HATA_METINLERI: Readonly<Record<string, string>> = {
  proje_klasoru_yok: 'Bu projenin klasörü yok.',
  gecersiz_yol: 'Yol geçersiz: mutlak (/…) ya da ~/ ile başlamalı; ev dizini ve uygulama veri dizini olamaz.',
  yol_dizin_degil: 'Bu yol bir klasör değil.',
  yol_cakismasi: 'Bu klasör başka bir projeye ait.',
  yol_kok_disi: 'Klasör oluşturma yalnız proje kökü altında yapılır.',
  yol_bos_degil: 'Klasör boş değil; üzerine yazılmaz.',
  proje_yaml_yazilamadi: 'ofis.yaml yazılamadı.',
  proje_yaml_yuklenemedi: 'ofis.yaml okunamadı.',
  revizyon_degisti: 'Kayıt başka yerden değişmiş; liste yenilendi, yeniden dene.',
  bulunamadi: 'Kayıt bulunamadı.',
  proje_yok: 'Proje bulunamadı.',
  panel_yok: 'Seçilen Coolify paneli tanımlı değil.',
  kayit_modu: 'Kayıt modunda bu işlem kapalı.',
};

export function defterHataMetni(s: { kod: string; mesaj: string }): string {
  return HATA_METINLERI[s.kod] ?? hataMetni(s);
}

const iki = (n: number) => String(n).padStart(2, '0');
/** `datetime-local` değeri (yerel saat). */
export function yerelDegeri(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${iki(d.getMonth() + 1)}-${iki(d.getDate())}T${iki(d.getHours())}:${iki(d.getMinutes())}`;
}

export interface FormDegerleri {
  tur: DefterElleTuru; zaman: string; baslik: string; aciklama: string; kisi: string; alanAdi: string; bitis: string;
  tutar: string; paraBirimi: string; panelId: string; asama: 'planlandi' | 'yayinda';
  saglayici: 'claude' | 'codex' | 'agy'; hesapId: string; arayuz: DefterArayuzu; konu: string; metin: string;
}

export function bosForm(tur: DefterElleTuru = 'not', simdi = Date.now()): FormDegerleri {
  return {
    tur, zaman: yerelDegeri(simdi), baslik: '', aciklama: '', kisi: '', alanAdi: '', bitis: '', tutar: '', paraBirimi: 'TRY',
    panelId: '', asama: 'planlandi', saglayici: 'claude', hesapId: '', arayuz: 'claude-desktop', konu: '', metin: '',
  };
}

const bos = (s: string) => s.trim() === '';
const ops = <K extends string>(k: K, v: string): Partial<Record<K, string>> =>
  (bos(v) ? {} : { [k]: v.trim() }) as Partial<Record<K, string>>;

/** Form → `girdi`; zorunlu alan eksikse Türkçe hata metni döner. */
export function girdiKur(f: FormDegerleri): { girdi: DefterElleGirdi } | { hata: string } {
  switch (f.tur) {
    case 'baslangic': return { girdi: { tur: 'baslangic', ...ops('aciklama', f.aciklama) } };
    case 'musteri_gorusmesi':
      return { girdi: { tur: 'musteri_gorusmesi', ...ops('kisi', f.kisi), ...ops('aciklama', f.aciklama) } };
    case 'domain':
      if (bos(f.alanAdi)) return { hata: 'Alan adı gerekli.' };
      return { girdi: { tur: 'domain', alanAdi: f.alanAdi.trim(), ...ops('bitis', f.bitis) } };
    case 'odeme': {
      const tutar = Number(f.tutar.replace(',', '.'));
      if (!bos(f.tutar) && (!Number.isFinite(tutar) || tutar < 0)) return { hata: 'Tutar geçersiz.' };
      return { girdi: { tur: 'odeme', ...(bos(f.tutar) ? {} : { tutar, paraBirimi: f.paraBirimi }), ...ops('aciklama', f.aciklama) } };
    }
    case 'sunucu':
      if (bos(f.panelId)) return { hata: 'Coolify paneli gerekli.' };
      return { girdi: { tur: 'sunucu', panelId: f.panelId.trim(), asama: f.asama } };
    case 'arayuz_oturumu':
      if (bos(f.konu)) return { hata: 'Konu gerekli.' };
      return { girdi: { tur: 'arayuz_oturumu', saglayici: f.saglayici, ...ops('hesapId', f.hesapId), arayuz: f.arayuz, konu: f.konu.trim() } };
    case 'not': return { girdi: { tur: 'not', metin: f.metin } };
    default: return { hata: 'Tür geçersiz.' };
  }
}

/** Düzenlenecek elle satırdan form değerleri. */
export function satirdanForm(s: DefterSatiri): FormDegerleri {
  const f = bosForm('not', s.zaman);
  f.baslik = s.baslik ?? '';
  const i = s.icerik;
  switch (i.tur) {
    case 'baslangic': f.tur = i.tur; f.aciklama = i.aciklama ?? ''; break;
    case 'musteri_gorusmesi': f.tur = i.tur; f.kisi = i.kisi ?? ''; f.aciklama = i.aciklama ?? ''; break;
    case 'domain': f.tur = i.tur; f.alanAdi = i.alanAdi; f.bitis = i.bitis ?? ''; break;
    case 'odeme':
      f.tur = i.tur; f.tutar = i.tutar === undefined ? '' : String(i.tutar); f.paraBirimi = i.paraBirimi ?? 'TRY'; f.aciklama = i.aciklama ?? '';
      break;
    case 'sunucu': f.tur = i.tur; f.panelId = i.panelId; f.asama = i.asama; break;
    case 'arayuz_oturumu': f.tur = i.tur; f.saglayici = i.saglayici; f.hesapId = i.hesapId ?? ''; f.arayuz = i.arayuz; f.konu = i.konu; break;
    case 'not': f.tur = i.tur; f.metin = i.metin; break;
    default: break;
  }
  return f;
}

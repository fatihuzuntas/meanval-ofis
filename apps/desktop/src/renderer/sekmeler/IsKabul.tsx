// İş Kabul sekmesi: sohbet + taslak + önizleme + kayıt kartı (plan §13, §20.3).
// Renderer yalnız metod adı ve kimlik/revizyon/hash gönderir; adlar kayıt modunda host'tan süzülmüş gelir.
import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import {
  IntakeDurumuSemasi, IntakeKayitDurumuSemasi, IntakeOnizlemeSemasi, type IntakeDurumu,
  type IntakeKayitDurumu, type IntakeOnizleme, type IntakeSoru, type IntakeTaslagi,
} from '@ofis/contracts';
import { useModRev, useOfis } from '../durum/baglam.js';
import { hataMetni, type Sonuc } from '../durum/istemci.js';
import { FormAlanlari, type FormYaniti } from './FormAlanlari.js';
import { KayitKarti, type IkinciIsKarari } from './KayitKarti.js';
import { BekleyenKayitlar } from './BekleyenKayitlar.js';
import { OnizlemeKarti, type HazirlikSecimi } from './OnizlemeKarti.js';
import { TaslakKarti } from './TaslakKarti.js';
import {
  duzeltmeSorulari, FORM_BASLADI_METNI, FORM_BASLADI_SOZSUZ_METNI, formBaslangici, formModuMetni, HOST_ESKI_METNI,
  KAYIT_MODU_ONAY_METNI, musteriOner, onizlemedenDurum, SAGLAYICI_YOK_METNI, SOHBET_FINANS_UYARISI, yanitNotu,
  type MusteriSecimi,
} from './intakeYardimci.js';
import { onizleSorulariyla, useIntakeFinansYerel } from './intakeYetenek.js';
import { ProjeKurumTasima } from './ProjeKurumTasima.js';

interface Mesaj {
  id: number;
  rol: 'kullanici' | 'asistan' | 'sistem';
  metin: string;
  sorular?: readonly IntakeSoru[];
}

const ILK_SECIM: HazirlikSecimi = { musteri: { tur: 'yeni', slug: '' }, niyet: 'is_kabul', yayin: false };
const KAYIT_OLAYI = /^(intake|crm)\./;
/** Host kartı kapattı (SIR-02): eski kart yeniden sunulmaz; kullanıcı kartı yeniden hazırlar. */
const KART_KAPANDI: ReadonlySet<string> = new Set(['onizleme_bayat', 'onay_gecersiz', 'karar_gerekli']);
/** Panel yeniden takılınca etkin oturum kimliği (istemci başına); efektte değil, oturumSec'te eşzamanlı yazılır. */
const etkinOturumlar = new WeakMap<object, string>();

export function IsKabul() {
  const { istemci, olaylar, kayitModu } = useOfis();
  const modRev = useModRev(istemci);
  const { yerel: finansYerel, bekle: yetenekBekle } = useIntakeFinansYerel(istemci, modRev);
  const [oturumId, setOturumId] = useState<string | null>(null);
  const [durum, setDurum] = useState<IntakeDurumu | null>(null);
  const [taslak, setTaslak] = useState<IntakeTaslagi | null>(null);
  const [onizleme, setOnizleme] = useState<IntakeOnizleme | null>(null);
  const [kayit, setKayit] = useState<IntakeKayitDurumu | null>(null);
  const [mesajlar, setMesajlar] = useState<Mesaj[]>([]);
  const [girdi, setGirdi] = useState('');
  const [mesgul, setMesgul] = useState(false);
  const [hata, setHata] = useState<string | null>(null);
  const [secim, setSecim] = useState<HazirlikSecimi>(ILK_SECIM);
  const mesgulRef = useRef(false);
  const sayacRef = useRef(0);
  /** Dönem: kayıt modu revizyonu ya da "Yeni iş" ile artar; eski dönemde başlayan yanıtlar atılır. */
  const donemRef = useRef(0);
  /** Seçim sürümü: hazırlık yanıtı, istek sırasında seçim değiştiyse atılır. */
  const secimSurumRef = useRef(0);
  const oturumRef = useRef<string | null>(null);
  const kayitRef = useRef<IntakeKayitDurumu | null>(null);
  oturumRef.current = oturumId;
  kayitRef.current = kayit;

  const mesajEkle = useCallback((m: Omit<Mesaj, 'id'>) => {
    sayacRef.current += 1;
    const id = sayacRef.current;
    setMesajlar((liste) => [...liste, { ...m, id }]);
  }, []);

  /** Aynı anda tek istek: çift tık çift yazım üretmesin. `gecerli()` false → dönem değişti, sonucu işleme. */
  async function calis(is: (gecerli: () => boolean) => Promise<void>): Promise<void> {
    if (mesgulRef.current) return;
    mesgulRef.current = true;
    setMesgul(true);
    const donem = donemRef.current;
    try {
      await is(() => donemRef.current === donem);
    } finally {
      mesgulRef.current = false;
      setMesgul(false);
    }
  }

  function sonucAl<T>(s: Sonuc<T> | null): T | null {
    if (s === null) return null; // eski revizyon: yok say
    if (!s.ok) {
      // F3: kayıt modu reddi ham kod olmadan açıklanır; sağlayıcı yoksa form yolu önerilir.
      setHata(s.kod === 'kayit_modu' ? KAYIT_MODU_ONAY_METNI : s.kod === 'saglayici_yok' ? SAGLAYICI_YOK_METNI : hataMetni(s));
      return null;
    }
    setHata(null);
    return s.veri;
  }

  // Revizyon kuralı: aynı oturumda daha eski `revizyon` taşıyan yanıt mevcut kartı ezmez.
  const kayitKabul = useCallback((yeni: IntakeKayitDurumu) => {
    setKayit((onceki) => (onceki !== null && onceki.oturumId === yeni.oturumId && yeni.revizyon < onceki.revizyon ? onceki : yeni));
  }, []);

  function oturumSec(id: string) { etkinOturumlar.set(istemci, id); setOturumId(id); }

  function durumKabul(d: IntakeDurumu, kaynak: 'sohbet' | 'form', not = yanitNotu(d, kaynak)) {
    oturumSec(d.oturumId);
    setDurum(d);
    setTaslak(d.taslak);
    setOnizleme(null);
    setKayit(null); // taslak değişti: eski onay kartı geçersiz
    mesajEkle({ rol: 'asistan', metin: not, sorular: d.sorular });
    setSecim((s) => (s.musteri.tur === 'yeni' && s.musteri.slug === '' ? { ...s, musteri: musteriOner(d.taslak) } : s));
  }

  function kullaniciMesaji(metin: string) {
    mesajEkle({ rol: 'kullanici', metin: kayitModu ? 'Mesaj gönderildi (kayıt modunda içerik gizli)' : metin });
  }

  async function gonder(metin: string) {
    await calis(async (gecerli) => {
      // Yetenek doğrulanmadan (eski host) serbest metin gitmez; beklerken mod değiştiyse geri de yazılmaz.
      const rev = istemci.modRev, yerel = await yetenekBekle();
      if (!gecerli() || (rev >= 0 && istemci.modRev !== rev)) return;
      if (!yerel) return setGirdi(metin);
      kullaniciMesaji(metin);
      const s = oturumId === null
        ? await istemci.cagir('intake.baslat', { mesaj: metin }, IntakeDurumuSemasi)
        : await istemci.cagir('intake.yanitla', { oturumId, mesaj: metin }, IntakeDurumuSemasi);
      if (!gecerli()) return;
      const d = sonucAl(s);
      if (d !== null) durumKabul(d, 'sohbet');
    });
  }

  /** Modelsiz başlangıç (0 token): Claude çalışanı yoksa da oturum açılır, sorular formdan gelir. */
  async function formlaBasla() {
    await calis(async (gecerli) => {
      const [s, yerel] = await Promise.all([istemci.cagir('intake.baslat', {}, IntakeDurumuSemasi), yetenekBekle()]);
      if (!gecerli()) return;
      const d = sonucAl(s);
      if (d !== null) durumKabul(d, 'form', yerel ? FORM_BASLADI_METNI : FORM_BASLADI_SOZSUZ_METNI);
    });
  }

  async function formGonder(y: FormYaniti) {
    if (oturumId === null) return;
    await calis(async (gecerli) => {
      const params = {
        oturumId,
        ...(Object.keys(y.alanlar).length > 0 ? { alanlar: y.alanlar } : {}),
        ...(Object.keys(y.isaretler).length > 0 ? { isaretler: y.isaretler } : {}),
      };
      const s = await istemci.cagir('intake.yanitla', params, IntakeDurumuSemasi);
      if (!gecerli()) return;
      const d = sonucAl(s);
      if (d !== null) durumKabul(d, 'form');
    });
  }

  async function onizle() {
    if (oturumId === null) return;
    await calis(async (gecerli) => {
      const s = await istemci.cagir('intake.onizle', { oturumId }, IntakeOnizlemeSemasi);
      if (!gecerli()) return;
      const o = sonucAl(s);
      if (o === null) return;
      setOnizleme(o);
      setTaslak(o.taslak);
    });
  }

  async function hazirla(musteri: MusteriSecimi = secim.musteri) {
    if (oturumId === null) return;
    const surum = secimSurumRef.current;
    await calis(async (gecerli) => {
      const params = { oturumId, kurumId: 'meanval', niyet: secim.niyet, yayin: secim.yayin, musteri };
      const s = await istemci.cagir('intake.onayHazirla', params, IntakeKayitDurumuSemasi);
      // İstek sürerken seçim değiştiyse kart eski seçime aittir: kabul etme.
      if (!gecerli() || surum !== secimSurumRef.current) return;
      const k = sonucAl(s);
      if (k !== null) kayitKabul(k);
    });
  }

  /** kaydet / onayReddet / ikinciIs: karttaki kimlik, revizyon ve hash'i aynen geri yollar. */
  async function kartIslemi(metod: 'intake.kaydet' | 'intake.onayReddet' | 'intake.ikinciIs', ek: Record<string, string> = {}) {
    const onceki = kayit;
    if (onceki?.kart === undefined) return;
    await calis(async (gecerli) => {
      const params = { oturumId: onceki.oturumId, revizyon: onceki.revizyon, hash: onceki.kart?.hash, onayId: onceki.kart?.onayId, ...ek };
      if (metod === 'intake.kaydet') setKayit({ ...onceki, asama: 'kaydediliyor' });
      const s = await istemci.cagir(metod, params, IntakeKayitDurumuSemasi);
      if (!gecerli()) return; // mod geçişi: süzülmüş durum `intake.durum` ile yeniden alınır
      const k = sonucAl(s);
      if (k !== null) kayitKabul(k);
      else if (s !== null && !s.ok && KART_KAPANDI.has(s.kod)) setKayit(null);
      else if (metod === 'intake.kaydet') setKayit(onceki);
    });
  }

  async function kurulumDene() {
    if (oturumId === null) return;
    await calis(async (gecerli) => {
      const s = await istemci.cagir('intake.kurulumDene', { oturumId }, IntakeKayitDurumuSemasi);
      if (!gecerli()) return;
      const k = sonucAl(s);
      if (k !== null) kayitKabul(k);
    });
  }

  /**
   * Yarım kalan oturuma döner (liste ya da panel yeniden takıldı): kart, taslak ve sıradaki sorular host'tan
   * o anki moda göre süzülmüş gelir. Yalnız okuma: CRM'e yazılmaz, onay yeniden hazırlanmaz.
   */
  async function oturumuYukle(id: string, metin: string, unut = false) {
    await calis(async (gecerli) => {
      const [k, o] = await Promise.all([
        istemci.cagir('intake.durum', { oturumId: id }, IntakeKayitDurumuSemasi),
        onizleSorulariyla(istemci, id),
      ]);
      if (!gecerli() || k === null) return;
      if (!k.ok) {
        if (unut) etkinOturumlar.delete(istemci); // host oturumu bilmiyor: boş sohbetle devam
        else sonucAl(k);
        return;
      }
      setHata(null);
      oturumSec(id);
      if (k.veri.asama !== 'taslak' || k.veri.tekrar || k.veri.hata !== undefined) setKayit(k.veri);
      if (o?.ok === true) {
        setTaslak(o.veri.taslak);
        setOnizleme(o.veri);
        setDurum(onizlemedenDurum(o.veri));
        setSecim((s) => (s.musteri.tur === 'yeni' && s.musteri.slug === '' ? { ...s, musteri: musteriOner(o.veri.taslak) } : s));
      }
      mesajEkle({ rol: 'sistem', metin, ...(o?.ok === true ? { sorular: o.veri.sorular ?? [] } : {}) });
    });
  }

  /** Seçim değişince eski onay kartı geçersizdir (hash eski seçime bağlı). Bekleyen makbuz kartı korunur. */
  function secimDegistir(yeni: HazirlikSecimi) {
    secimSurumRef.current += 1;
    setSecim(yeni);
    const k = kayitRef.current;
    if (k !== null && k.asama !== 'kaydediliyor' && k.asama !== 'kaydedildi' && !k.tekrar) setKayit(null);
  }

  function yeniIs() {
    etkinOturumlar.delete(istemci);
    donemRef.current += 1;
    secimSurumRef.current += 1;
    setGirdi('');
    setOturumId(null); setDurum(null); setTaslak(null); setOnizleme(null); setKayit(null);
    setMesajlar([]); setHata(null); setSecim(ILK_SECIM);
  }

  // Panel yeniden takıldı: host'taki etkin oturum (taslak + kart) o anki moda göre süzülmüş olarak geri gelir.
  const geriYukle = useRef<((id: string) => Promise<void>) | null>(null);
  geriYukle.current = (id) => oturumuYukle(id, 'Süren iş kabul oturumu geri yüklendi; önceki mesajlar gösterilmez.', true);
  useEffect(() => {
    const id = etkinOturumlar.get(istemci);
    if (id !== undefined) void geriYukle.current?.(id);
  }, [istemci]);

  // Kayıt modu revizyonu değişti: gerçek adlar içerebilecek her şey (girdi, kart, taslak) hemen atılır,
  // eski dönemde başlayan yanıtlar yok sayılır, süzülmüş durum host'tan yeniden alınır.
  const oncekiRev = useRef(modRev);
  useEffect(() => {
    if (oncekiRev.current === modRev) return;
    oncekiRev.current = modRev;
    donemRef.current += 1;
    const donem = donemRef.current;
    const gecerli = () => donemRef.current === donem;
    const kayitVardi = kayitRef.current !== null || mesgulRef.current;
    setMesajlar([]);
    mesajEkle({ rol: 'sistem', metin: 'Kayıt modu değişti; önceki mesajlar temizlendi, taslak yeniden yükleniyor.' });
    setGirdi('');
    setHata(null);
    setOnizleme(null);
    setDurum(null);
    setTaslak(null);
    setKayit(null);
    secimSurumRef.current += 1;
    setSecim(ILK_SECIM);
    const id = oturumRef.current;
    if (id === null) return;
    void istemci.cagir('intake.onizle', { oturumId: id }, IntakeOnizlemeSemasi).then((s) => {
      if (gecerli() && s?.ok === true) {
        setTaslak(s.veri.taslak);
        setOnizleme(s.veri);
      }
    });
    if (kayitVardi) {
      void istemci.cagir('intake.durum', { oturumId: id }, IntakeKayitDurumuSemasi).then((s) => {
        if (gecerli() && s?.ok === true) setKayit(s.veri);
      });
    }
  }, [modRev, istemci, mesajEkle]);

  // Host kayıt ilerlemesini olayla bildirir (intake.saved/error, crm.saved/error): durumu yenile.
  useEffect(() => olaylar.dinle((olay) => {
    const id = oturumRef.current;
    if (id === null || kayitRef.current === null || !KAYIT_OLAYI.test(olay.type)) return;
    void istemci.cagir('intake.durum', { oturumId: id }, IntakeKayitDurumuSemasi).then((s) => {
      if (s?.ok === true) kayitKabul(s.veri);
    });
  }), [olaylar, istemci, kayitKabul]);

  // Bekleyen makbuz ya da süren/biten yazım varken seçim değişemez (aynı kayıtla devam edilir).
  const secimKilitli = kayit !== null && (kayit.tekrar || kayit.asama === 'kaydediliyor' || kayit.asama === 'kaydedildi');

  const formSorulari = durum === null ? [] : duzeltmeSorulari(taslak ?? durum.taslak, durum.sorular); // kayda engel hizmet de sorulur
  function formGonderildi(e: FormEvent) {
    e.preventDefault();
    const metin = girdi.trim();
    if (metin === '' || mesgul || finansYerel === false) return;
    setGirdi('');
    void gonder(metin);
  }

  function tusla(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) formGonderildi(e);
  }

  return (
    <div className="is-kabul">
      <h2 className="t-sr">İş Kabul</h2>
      <div className="sutun">
        <section className="kart" aria-label="İş Kabul sohbeti">
          <h3>
            İş Kabul sohbeti
            {oturumId !== null && <button type="button" className="ikincil kucuk" onClick={yeniIs}>Yeni iş</button>}
          </h3>
          <ol className="sohbet" role="log" aria-live="polite" aria-label="Sohbet geçmişi">
            {mesajlar.length === 0 && <li className="ipucu">Müşteri ve iş bilgisini yazın ya da "Formla başla" ile modelsiz doldurun; eksikler sorulur, uydurulmaz.</li>}
            {mesajlar.map((m) => (
              <li key={m.id} className={`mesaj ${m.rol}`}>
                <span className="mesaj-rol">{m.rol === 'kullanici' ? 'Siz' : m.rol === 'asistan' ? 'Ofis' : 'Sistem'}</span>
                <p>{m.metin}</p>
                {m.sorular !== undefined && m.sorular.length > 0 && (
                  <ul>{m.sorular.map((s) => <li key={s.alan}>{s.soru}</li>)}</ul>
                )}
              </li>
            ))}
          </ol>
          {hata !== null && <p role="alert" className="hata">{hata}</p>}
          {finansYerel === false && <p role="status" className="hata">{HOST_ESKI_METNI}</p>}
          {durum?.mod === 'form' && (
            <p className="ipucu">{formModuMetni(durum.modNedeni)}</p>
          )}
          {durum !== null && <FormAlanlari key={formSorulari.map((s) => s.alan).join('|')} sorular={formSorulari} mesgul={mesgul} kayitModu={kayitModu} fiyatParaBirimi={taslak?.fiyat.deger?.paraBirimi} baslangic={formBaslangici(taslak ?? durum.taslak)} onGonder={(y) => void formGonder(y)} />}
          <form onSubmit={formGonderildi} className="mesaj-formu">
            <label htmlFor="is-kabul-mesaj">Mesajınız</label>
            <textarea id="is-kabul-mesaj" rows={3} value={girdi} disabled={finansYerel === false} aria-describedby={finansYerel === true ? 'is-kabul-finans-uyari' : undefined} onChange={(e) => setGirdi(e.target.value)} onKeyDown={tusla} />
            {finansYerel === true && <small id="is-kabul-finans-uyari" className="ipucu">{SOHBET_FINANS_UYARISI}</small>}
            <div className="satir-dugmeler">
              <button type="submit" className="birincil" disabled={mesgul || girdi.trim() === '' || finansYerel === false}>{oturumId === null ? 'Başlat' : 'Gönder'}</button>
              {oturumId === null && (
                <button type="button" className="ikincil" disabled={mesgul} onClick={() => void formlaBasla()}>Formla başla</button>
              )}
              <small className="ipucu">Ctrl/⌘ + Enter</small>
            </div>
          </form>
        </section>
      </div>
      <div className="sutun">
        <TaslakKarti taslak={taslak} kayitModu={kayitModu} />
        {oturumId === null && (
          <BekleyenKayitlar
            mesgul={mesgul} kayitModu={kayitModu}
            onDevam={(id, taslakMi) => void oturumuYukle(id, taslakMi
              ? 'Yarım taslak yüklendi; alanlar ve sıradaki eksik sorular geri geldi.'
              : 'Yarım kalan kayıt yüklendi; kartı inceleyip devam edin.')}
          />
        )}
        {oturumId !== null && (
          <OnizlemeKarti
            onizleme={onizleme} secim={secim} mesgul={mesgul} kilitli={secimKilitli} kayitModu={kayitModu}
            onSecim={secimDegistir} onOnizle={() => void onizle()} onHazirla={() => void hazirla()}
          />
        )}
        {oturumId !== null && (
          <KayitKarti
            kayit={kayit}
            mesgul={mesgul}
            kayitModu={kayitModu}
            onKaydet={() => void kartIslemi('intake.kaydet')}
            onReddet={() => void kartIslemi('intake.onayReddet')}
            onIkinciIs={(karar: IkinciIsKarari) => void kartIslemi('intake.ikinciIs', { karar })}
            onKurulumDene={() => void kurulumDene()}
            onMevcutMusteriyle={(id) => { secimDegistir({ ...secim, musteri: { tur: 'mevcut', id } }); void hazirla({ tur: 'mevcut', id }); }}
          />
        )}
        {/* Kayıt modunda kurum adları çizilmez; taşıma kontrolü yalnız açık modda. */}
        {!kayitModu && kayit?.asama === 'kaydedildi' && kayit.projeId !== undefined && (
          <ProjeKurumTasima key={kayit.projeId} projeId={kayit.projeId} />
        )}
      </div>
    </div>
  );
}

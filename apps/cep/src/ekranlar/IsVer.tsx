// Mac'e iş ver: proje (önbellekten, çevrimdışı da), isteğe bağlı çalışan, metin. Soru yanıtından gelince
// ön doldurulmuş tek onay kartı (proje + metin onaylanır).
import { useId, useState, type FormEvent, type ReactElement } from 'react';
import { useAnlik, useGezinme, useIstemci } from '../bilesenler/CepBaglami.js';
import { FotoEkleyici } from '../bilesenler/FotoEkleyici.js';
import { Ikon } from '../bilesenler/Ikon.js';
import { EkranBasligi } from '../bilesenler/Kabuk.js';
import { kodMetni, Serit } from '../bilesenler/Rozet.js';
import type { HazirFoto } from '../cekirdek/foto.js';
import { kayitHataKodu } from '../cekirdek/gidenKutusu.js';
import { IS_METNI_EN_COK } from '../cekirdek/paylasim.js';

/** Soru yanıtından gelince proje açıkça seçilene kadar gönderim kapalı. */
const SECILMEDI = '__secilmedi';

export function IsVer(): ReactElement {
  const a = useAnlik();
  const istemci = useIstemci();
  const { git, taslak } = useGezinme();
  const sorudan = taslak?.kaynak === 'soru';
  const projeler = (a.projeler?.projeler ?? []).filter((p) => p.durum !== 'arsiv');
  const [metin, setMetin] = useState(taslak?.metin ?? '');
  // Sorudan: listede olan önerilen proje ön seçilir; yoksa kullanıcı seçmeden (GM dahil) gönderilemez.
  const [projeId, setProjeId] = useState(() => {
    const oneri = taslak?.projeId;
    if (oneri !== undefined && projeler.some((p) => p.id === oneri)) return oneri;
    return sorudan ? SECILMEDI : '';
  });
  const [calisanId, setCalisanId] = useState('');
  const [kisisel, setKisisel] = useState(false);
  const [konu, setKonu] = useState('');
  const [gonderiliyor, setGonderiliyor] = useState(false);
  const [hata, setHata] = useState<string | null>(null);
  const [fotolar, setFotolar] = useState<HazirFoto[]>([]);
  const [fotoMesgul, setFotoMesgul] = useState(false);
  const kimlik = useId();
  const calisanlar = a.projeler?.calisanlar ?? [];
  const ttl = a.bugun?.isTtlSaat ?? 72;
  const bos = metin.trim() === '';
  const projeSecilmedi = projeId === SECILMEDI;
  const kayitModu = a.kayit.acik;

  async function gonder(e: FormEvent): Promise<void> {
    e.preventDefault();
    if (bos || projeSecilmedi || (kisisel && konu.trim() === '') || gonderiliyor || fotoMesgul) return;
    setGonderiliyor(true);
    setHata(null);
    try {
      await istemci.isGonder({
        metin,
        kaynak: sorudan ? 'soru' : 'elle',
        ...(kisisel ? { kisiselKonu: konu.trim() } : projeId === '' ? {} : { projeId }),
        ...(calisanId === '' ? {} : { calisanId }),
        ...(fotolar.length === 0 || kayitModu ? {} : { fotolar }),
      });
      git('gorevler');
    } catch (h) {
      setHata(kodMetni(kayitHataKodu(h)));
      setGonderiliyor(false);
    }
  }

  return (
    <div className="c-ekran">
      <EkranBasligi baslik="Mac’e iş ver" />
      {sorudan ? (
        <Serit ton="surec" ikon="mesaj">
          Soru yanıtından önerilen iş. Projeyi ve metni denetleyip onayla.
        </Serit>
      ) : null}
      {a.mac.cevrimici ? null : (
        <Serit ton="uyari" ikon="bulut">
          İş şifreli kuyrukta bekler (en çok {ttl} saat). Mac uyanınca projenin Claude terminalinde açılır.
        </Serit>
      )}
      <form className="c-form" onSubmit={(e) => void gonder(e)}>
        <label>
          <input type="checkbox" checked={kisisel} onChange={(e) => setKisisel(e.target.checked)} /> Kişisel konu
        </label>
        {kisisel ? (
          <>
            <label htmlFor={`${kimlik}-konu`}>Kişisel konu</label>
            <input id={`${kimlik}-konu`} type="text" value={konu} maxLength={120} required placeholder="Örn. iş arama" onChange={(e) => setKonu(e.target.value)} />
          </>
        ) : null}
        <label htmlFor={`${kimlik}-proje`}>Proje</label>
        <select
          id={`${kimlik}-proje`}
          value={projeId}
          disabled={kisisel}
          required={sorudan}
          aria-invalid={projeSecilmedi}
          onChange={(e) => setProjeId(e.target.value)}
        >
          {sorudan ? (
            <option value={SECILMEDI} disabled>
              Proje seç (onay gerekli)
            </option>
          ) : null}
          <option value="">Proje seçme (GM karar versin)</option>
          {projeler.map((p) => (
            <option key={p.id} value={p.id}>
              {p.ad === '' ? p.id : p.ad}
              {p.kurum === undefined || p.kurum === '' ? '' : ` · ${p.kurum}`}
            </option>
          ))}
        </select>
        {projeler.length === 0 ? <p className="t-meta">Proje listesi henüz eşitlenmedi.</p> : null}
        {projeSecilmedi ? <p className="t-meta">Göndermeden önce projeyi seç ya da kararı açıkça GM’ye bırak.</p> : null}
        <label htmlFor={`${kimlik}-calisan`}>Çalışan (isteğe bağlı)</label>
        <select id={`${kimlik}-calisan`} value={calisanId} onChange={(e) => setCalisanId(e.target.value)}>
          <option value="">Otomatik</option>
          {calisanlar.map((c) => (
            <option key={c.id} value={c.id}>
              {c.ad} ({c.saglayici})
            </option>
          ))}
        </select>
        <label htmlFor={`${kimlik}-metin`}>İş tanımı</label>
        <textarea
          id={`${kimlik}-metin`}
          value={metin}
          maxLength={IS_METNI_EN_COK}
          rows={7}
          required
          placeholder="Ne yapılsın? Kısa ve net yaz."
          onChange={(e) => setMetin(e.target.value)}
        />
        <FotoEkleyici fotolar={fotolar} degistir={setFotolar} devreDisi={kayitModu} mesgul={setFotoMesgul} />
        {kayitModu ? <p className="t-meta">Kayıt modunda fotoğraf eklenemez</p> : null}
        <p className="t-meta" id={`${kimlik}-not`}>
          <Ikon ad="kilit" /> Mac’e uçtan uca şifreli gider; röle içeriği göremez. Fotoğraflar telefonda küçültülür, konum bilgisi silinir.
        </p>
        {hata === null ? null : (
          <Serit ton="hata" rol="alert">
            {hata}
          </Serit>
        )}
        <button type="submit" className="c-dugme c-dugme-ana c-dugme-genis" disabled={bos || projeSecilmedi || (kisisel && konu.trim() === '') || gonderiliyor || fotoMesgul} aria-describedby={`${kimlik}-not`}>
          <Ikon ad="gonder" /> {sorudan ? 'Onayla ve Mac’e gönder' : 'Mac’e şifreli gönder'}
        </button>
      </form>
    </div>
  );
}

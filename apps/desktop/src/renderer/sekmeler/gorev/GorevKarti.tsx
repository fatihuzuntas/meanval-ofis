// Görev kartı: adım çubuğu, rapor, diff, çıktı listesi, bitmiş göreve yanıt (`YanitKutusu`, `gorev.yanitla`),
// süren göreve ara mesaj / durdur ve yönlendir (`MudahaleKutusu`, `gorev.mesaj` / `gorev.yonlendir`),
// "Terminalde devam et" (uygunsa gömülü terminalde `terminal.surdur`, değilse komut dosyası), "Kaldığı yerden" (`kosu.devam`),
// ayrı eylem olarak "Adımı baştan çalıştır" (`gorev.devamEt`) (plan §13). Canlı akış (`GorevAkisi`): tampondaki
// koşu olayları + "Tümünü göster"de `gorev.akis` geçmişi. Bekleyen görevde zamanlayıcının
// bekleme nedeni, sıra ve atanmış hesap (öneri 6, BeklemeBilgisi).
import { memo, useMemo, useState } from 'react';
import {
  GOREV_HATA_KODLARI, GorevIptalSonucuSemasi, GorevListeSonucuSemasi, GmSonucuSemasi, KosuBaslatmaSonucuSemasi,
  KosuHariciYapSonucuSemasi, TerminalSurdurSonucuSemasi, type KosuHariciYapSonucu,
} from '@ofis/contracts';
import { useOfis, useVeri } from '../../durum/baglam.js';
import { hataMetni } from '../../durum/istemci.js';
import { zamanMetni } from '../../ortak/bicim.js';
import { YineDeCalistirKutusu, yineGerekliMi, type YineBekleyen } from '../../ortak/YineDeCalistir.js';
import { hedefAdi, type TerminalSekmesi } from '../terminal/TerminalPaneli.js';
import { kaynakOnayiParam, useBellekOnayi } from '../terminal/bellekOnayi.js';
import { BeklemeBilgisi } from './BeklemeBilgisi.js';
import { beklemedeMi } from './beklemeGosterim.js';
import { DiffGorunumu } from './DiffGorunumu.js';
import { akisOlaylariniBirlestir, useAkisGecmisi, useKararliOlaylar } from './akisGecmisi.js';
import { akisSatirlari, hassasAkisMi } from './akisSatirlari.js';
import { GorevAkisi } from './GorevAkisi.js';
import { KosuBilgiKarti } from './KosuBilgiKarti.js';
import { MudahaleKutusu } from './MudahaleKutusu.js';
import { YanitKutusu } from './YanitKutusu.js';
import {
  ADIM_ETIKETLERI, devamEdilebilirMi, gorevAktifMi, gorevRozeti, NEDEN_ETIKETLERI, oturumdanSurdurulebilirMi, raporuAyir, type AdimDurumu,
  type GorevKaydi,
} from './gorevDurumu.js';

const ADIM_RENK: Readonly<Record<AdimDurumu, string>> = {
  kuyrukta: 'gri', calisiyor: 'sari', bitti: 'yesil', hata: 'kirmizi', limit: 'sari', iptal: 'gri',
};
const GIZLI = 'Kayıt modunda içerik gizli.';
/** Satırlar ve geri çağrılar değişmedikçe başka görevin olayı akışı yeniden çizmez. */
const AkisGorunumu = memo(GorevAkisi);

export interface GorevKartiOzellikleri {
  g: GorevKaydi;
  /** Gömülü terminalde açılan oturumu Görevler'deki terminal sekmelerine ekler ve seçer; yoksa komut dosyasına düşülür. */
  onTerminal?: ((s: TerminalSekmesi) => void) | undefined;
}

export function GorevKarti({ g, onTerminal }: GorevKartiOzellikleri) {
  const { istemci, kayitModu, modDogrulandi, olaylar } = useOfis();
  const [mesgul, setMesgul] = useState(false);
  const [hata, setHata] = useState<string | null>(null);
  const [bilgi, setBilgi] = useState<string | null>(null);
  const [yine, setYine] = useState<{ bekleyen: YineBekleyen; bastan: boolean } | null>(null);
  const bellek = useBellekOnayi();
  // Mod revizyonu değiştiği karede kayıt modu bilgisi eskidir: akış kayıt modundaymış gibi içeriksiz çizilir.
  const akisKayit = kayitModu || modDogrulandi === false;
  // gorevKayitlari her olayda yeni dizi kurar; kimlikler aynıysa önceki referans memo'yu korur.
  const canli = useKararliOlaylar(g.akisOlaylari);
  // Ekli yanıt görevi olaysız `is` → `ozel` yapar: güncel hassasiyet host'tan, durum ya da son koşu değişince tazelenir.
  // Yanıt gelene dek görüntüdeki değer; bilinmiyorsa ya da `is` değilse yüklü geçmiş atılır, olaylar içeriksiz okunur.
  const { veri: guncel } = useVeri(
    () => istemci.cagir('gorev.liste', { gorevId: g.gorevId }, GorevListeSonucuSemasi),
    `${g.gorevId}:${g.durum}:${g.sonRunId ?? ''}`,
  );
  const hassasiyet = guncel === null ? g.hassasiyet : guncel.gorevler.find((x) => x.gorevId === g.gorevId)?.sensitivity ?? null;
  const hassas = useMemo(() => hassasiyet !== 'is' || hassasAkisMi(canli), [hassasiyet, canli]);
  const gecmis = useAkisGecmisi(istemci, g.gorevId, akisKayit, olaylar, hassas);
  const akis = useMemo(
    () => akisSatirlari(akisOlaylariniBirlestir(canli, gecmis.olaylar), { kayitModu: akisKayit, hassas }),
    [canli, gecmis.olaylar, akisKayit, hassas],
  );
  // Koşusu olan görevin geçmişi tamponda satır kalmasa da istenebilir.
  const gecmisVar = g.sonRunId !== null || canli.length > 0;

  /**
   * `bastan` false: `kosu.devam` önceki oturum kimliğiyle sürdürür (yan etkiler tekrarlanmaz).
   * `bastan` true: `gorev.devamEt` adımı oturumsuz, ilk talimatla yeni koşu olarak çalıştırır (yan etkiler tekrarlanabilir).
   */
  async function devamEt(bastan: boolean, yineDeCalistir: boolean) {
    if (!bastan && g.sonRunId === null) return;
    setMesgul(true);
    setHata(null);
    const yine1 = yineDeCalistir ? { yineDeCalistir: true } : {};
    const s = bastan || g.sonRunId === null
      ? await istemci.cagir('gorev.devamEt', { gorevId: g.gorevId, ...yine1 }, KosuBaslatmaSonucuSemasi)
      : await istemci.cagir('kosu.devam', { kosuId: g.sonRunId, ...yine1 }, KosuBaslatmaSonucuSemasi);
    setMesgul(false);
    if (s === null) return;
    if (s.ok) {
      setYine(null);
      setBilgi(bastan ? 'Adım baştan çalıştırılmak üzere kuyruğa alındı.' : 'Koşu önceki oturumundan sürdürülmek üzere kuyruğa alındı.');
    } else if (yineGerekliMi(s.kod)) {
      setYine({ bekleyen: { kod: s.kod, mesaj: s.mesaj }, bastan });
    } else if (!bastan && s.kod === GOREV_HATA_KODLARI.devamEdilemez) {
      setHata('Bu koşu oturumdan sürdürülemez. İstersen adımı baştan çalıştırabilirsin; dosya değişikliği gibi yan etkiler tekrarlanabilir.');
    } else {
      setHata(hataMetni(s));
    }
  }

  async function iptal() {
    setMesgul(true);
    setHata(null);
    const s = await istemci.cagir('gorev.iptal', { gorevId: g.gorevId }, GorevIptalSonucuSemasi);
    setMesgul(false);
    if (s !== null && !s.ok) setHata(hataMetni(s));
  }

  // Adres renderer'dan geçmez: köprü yalnız koşu kimliğini gönderir, main host'tan çözüp claude.ai önekini doğrular.
  async function uzaktanAc() {
    const ac = window.ofis?.uzaktanAc;
    if (g.sonRunId === null || ac === undefined) return;
    setHata(null);
    const s = await ac(g.sonRunId);
    if (!s.ok) setHata(hataMetni(s.hata));
  }

  async function planKarari(onay: boolean) {
    setMesgul(true);
    setHata(null);
    const s = await istemci.cagir('gm.planOnayla', { gorevId: g.gorevId, onay }, GmSonucuSemasi);
    setMesgul(false);
    if (s !== null && !s.ok) setHata(hataMetni(s));
  }

  /** Koşu önce harici yapılır (SDK ile terminal aynı oturuma birlikte yazmaz); uygunsa gömülü terminalde sürdürülür. */
  async function terminaldeDevam() {
    if (g.sonRunId === null) return;
    setMesgul(true);
    setHata(null);
    const s = await istemci.cagir('kosu.hariciYap', { kosuId: g.sonRunId }, KosuHariciYapSonucuSemasi);
    const acildi = s !== null && s.ok && await gomuluTerminaldeAc(s.veri.terminal);
    setMesgul(false);
    if (s === null || acildi) return;
    if (!s.ok) setHata(hataMetni(s));
    else if (s.veri.komutDosyasi === null) setBilgi('Koşu sana bırakıldı; oturum bilinmediği için devam komutu üretilemedi.');
    else setBilgi(kayitModu ? 'Koşu sana bırakıldı; komut dosyası yazıldı.' : `Koşu sana bırakıldı. Terminalde çalıştır: ${s.veri.komutDosyasi}`);
  }

  /** Kayıt modunda ya da kaynak yoksa açılmaz; host reddederse hata gösterilir, komut dosyası yine sunulur. */
  async function gomuluTerminaldeAc(t: KosuHariciYapSonucu['terminal']): Promise<boolean> {
    if (t === undefined || onTerminal === undefined || akisKayit) return false;
    const params = { sessionId: t.sessionId, hedef: t.hedef, hesapId: t.hesapId };
    const a = await bellek.kapili((onay) => istemci.cagir('terminal.surdur', { ...params, ...kaynakOnayiParam(onay) }, TerminalSurdurSonucuSemasi));
    if (a === null) return false;
    if (!a.ok) {
      setHata(`Gömülü terminal açılamadı: ${hataMetni(a)}`);
      return false;
    }
    onTerminal({ termId: a.veri.termId, sessionId: t.sessionId, hedef: t.hedef, hesapId: t.hesapId, baslik: hedefAdi(t.hedef), uzaktan: a.veri.uzaktan === true });
    setBilgi('Koşu sana bırakıldı; oturum gömülü terminalde açıldı.');
    return true;
  }

  const aktif = gorevAktifMi(g);
  const rozet = gorevRozeti(g);
  const uzaktanVar = !kayitModu && aktif && g.sonRunId !== null && g.bilgiler.uzaktanRunId === g.sonRunId;
  return (
    <li className="kart gorev-karti" aria-label={`Görev ${g.gorevId.slice(0, 8)}`}>
      <h3>
        <code>{g.gorevId.slice(0, 8)}</code>
        <span className={`rozet ${rozet.renk}`}>{rozet.etiket}</span>
        {g.atifSayisi > 0 && (
          <span className="rozet kirmizi" role="status" data-atif-uyarisi="">
            AI atfı tespit edildi{g.atifSayisi > 1 ? ` (${g.atifSayisi} commit)` : ''}
          </span>
        )}
        {g.neden !== null && g.durum !== 'bitti' && !beklemedeMi(g) && NEDEN_ETIKETLERI[g.neden] !== undefined && (
          <span className="ipucu">{NEDEN_ETIKETLERI[g.neden]}</span>
        )}
        <span className="ipucu">{kayitModu ? 'Çalışan gizli' : g.calisanId}{g.projeId !== null && !kayitModu ? ` · ${g.projeId}` : ''} · {zamanMetni(g.son)}</span>
      </h3>

      {g.adimlar.length > 0 && (
        <ol className="adim-cubugu" aria-label="Adımlar">
          {g.adimlar.map((a, i) => (
            <li key={a.adimId} className={`adim ${a.durum}`}>
              <span className={`rozet ${ADIM_RENK[a.durum]}`}>{`${i + 1}. ${ADIM_ETIKETLERI[a.durum]}`}</span>
              {a.durum === 'limit' && a.limitBitis !== null && <span className="ipucu"> {`Sıfırlanma: ${zamanMetni(a.limitBitis)}`}</span>}
            </li>
          ))}
        </ol>
      )}

      <BeklemeBilgisi g={g} />

      <KosuBilgiKarti b={g.bilgiler} gorevId={g.gorevId} />

      <AkisGorunumu
        key={String(akisKayit)} satirlar={akis} kayitModu={akisKayit} {...(gecmisVar ? { tumunuIste: gecmis.iste } : {})}
        tumuYukleniyor={gecmis.yukleniyor} gecmisBayat={gecmis.bayat}
      />
      {gecmis.hata !== null && <p role="status" className="ipucu">{`Akış geçmişi yüklenemedi: ${gecmis.hata}`}</p>}

      {g.durum === 'plan_bekliyor' && (
        <div className="satir-dugmeler">
          <button type="button" disabled={mesgul} onClick={() => void planKarari(true)}>Planı onayla</button>
          <button type="button" className="ikincil" disabled={mesgul} onClick={() => void planKarari(false)}>Planı reddet</button>
        </div>
      )}

      {g.hatalar.length > 0 && <div className="kart-hata">{kayitModu ? GIZLI : g.hatalar.map((h) => <p key={h}>{h}</p>)}</div>}

      {g.raporlar.map((r) => {
        const parca = raporuAyir(r.rapor);
        return (
          <details key={r.runId} className="rapor" open={g.raporlar.length === 1}>
            <summary>Rapor <code>{r.runId.slice(0, 8)}</code></summary>
            {kayitModu ? <p className="ipucu">{GIZLI}</p> : (
              <>
                {parca.metin !== '' && <pre className="rapor-metin">{parca.metin}</pre>}
                {parca.diff !== null && <DiffGorunumu diff={parca.diff} />}
                {r.reddedilenler.length > 0 && (
                  <div className="uyari-kutusu">
                    Reddedilen eylemler:
                    <ul>{r.reddedilenler.map((x) => <li key={x}>{x}</li>)}</ul>
                  </div>
                )}
              </>
            )}
          </details>
        );
      })}

      {g.ciktilar.length > 0 && (
        <div className="ciktilar">
          <h4>Çıktılar</h4>
          <ul>{g.ciktilar.map((c) => (
            <li key={c.artifactId}><span className="rozet">{c.kind}</span> <code>{c.mime}</code>{c.size !== null && <span className="ipucu"> · {c.size} bayt</span>}</li>
          ))}</ul>
        </div>
      )}

      <MudahaleKutusu key={`m-${g.sonRunId ?? ''}`} g={g} />
      <YanitKutusu key={g.sonRunId ?? ''} g={g} />

      {yine !== null && (
        <YineDeCalistirKutusu bekleyen={yine.bekleyen} mesgul={mesgul} onOnay={() => void devamEt(yine.bastan, true)} onVazgec={() => setYine(null)} />
      )}
      {bellek.kutu}
      {hata !== null && <p role="alert" className="hata">{hata}</p>}
      {bilgi !== null && <p role="status" className="basari">{bilgi}</p>}

      <div className="satir-dugmeler">
        {aktif && g.durum !== 'plan_bekliyor' && <button type="button" className="ikincil" disabled={mesgul} onClick={() => void iptal()}>İptal et</button>}
        {uzaktanVar && (
          <button type="button" className="ikincil" title="Bu koşuyu claude.ai'de sistem tarayıcısında açar" onClick={() => void uzaktanAc()}>claude.ai'de aç</button>
        )}
        {oturumdanSurdurulebilirMi(g) && (
          <button type="button" disabled={mesgul} title="Önceki oturumundan sürdürür" onClick={() => void devamEt(false, false)}>Kaldığı yerden</button>
        )}
        {devamEdilebilirMi(g) && (
          <button
            type="button" className="ikincil" disabled={mesgul}
            title="Oturum kullanılmaz; adım ilk talimatla yeniden çalışır, yan etkiler tekrarlanabilir"
            onClick={() => void devamEt(true, false)}
          >Adımı baştan çalıştır</button>
        )}
        {oturumdanSurdurulebilirMi(g) && (
          <button type="button" className="ikincil" disabled={mesgul} onClick={() => void terminaldeDevam()}>Terminalde devam et</button>
        )}
      </div>
    </li>
  );
}

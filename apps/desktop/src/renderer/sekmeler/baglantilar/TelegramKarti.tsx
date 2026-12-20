// Telegram botu, telefon eşlemesi ve PIN kurulumu. Sır renderer'a dönmez; yalnız var/yok ve etiket görünür.
import { useEffect, useEffectEvent, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import {
  BaglantiEslemeBaslatSonucuSemasi, BaglantiEslemeDurumSonucuSemasi, BaglantiTamamSonucuSemasi,
  BaglantiTelegramBotYazSonucuSemasi, BOT_TOKEN_DESENI, TELEGRAM_PIN_DESENI,
  type BaglantiDurumSonucu, type BaglantiEslemeBaslatSonucu,
} from '@ofis/contracts';
import { useOfis } from '../../durum/baglam.js';
import { Ikon } from '../../tasarim/Ikon.js';
import { DurumRozeti } from '../../tasarim/Rozet.js';
import { HAL_ETIKETI, HAL_TONU, HEDEF, telegramKalemleri, type BaglantiHali } from './baglantiDurumu.js';
import { SilDugmesi, SirFormu, SonucSatiri } from './CoolifyKarti.js';
import {
  baglantiHataMetni, botMetni, DINLEME, ESLEME_NOTU, ESLEME_SONUCU, formSonucu, kalanMetni, OTURUM, PIN,
  PIN_ACIKLAMA, PIN_BICIMI, PIN_UYUSMUYOR, sohbetMetni, YAPILANDIRMA_IPUCU, type FormSonucu,
} from './metinler.js';

type Telegram = BaglantiDurumSonucu['telegram'];

const YOKLAMA_MS = 2000;

/** Pano yoksa düğme çizilmez; yalnız sır olmayan metin (bağlantı, komut) kopyalanır. */
function Kopyala({ metin, etiket }: { metin: string; etiket: string }) {
  const pano = typeof navigator === 'undefined' ? undefined : navigator.clipboard as Clipboard | undefined;
  if (pano === undefined) return null;
  return <button type="button" className="ikincil kucuk" aria-label={`${etiket} kopyala`}
    onClick={() => void pano.writeText(metin).catch(() => undefined)}>Kopyala</button>;
}

function Esleme({ bot, yenile }: { bot: Telegram['bot']; yenile(): void }) {
  const { istemci } = useOfis();
  const [esleme, setEsleme] = useState<BaglantiEslemeBaslatSonucu | null>(null);
  const [sonuc, setSonuc] = useState<FormSonucu>(null);
  const [eslendi, setEslendi] = useState(false);
  const [mesgul, setMesgul] = useState(false);
  const [simdi, setSimdi] = useState(() => Date.now());
  const acik = useRef<string | null>(null);
  const yenileOlay = useEffectEvent(() => yenile());

  // Sökülürken açık eşleme varsa iptal edilir.
  useEffect(() => () => {
    const id = acik.current;
    acik.current = null;
    if (id !== null) void istemci.cagir('baglanti.telegramEslemeIptal', { eslemeId: id }, BaglantiTamamSonucuSemasi);
  }, [istemci]);

  const eslemeId = esleme?.eslemeId ?? null;
  useEffect(() => {
    if (eslemeId === null) return;
    let bitti = false;
    let yoklaniyor = false;
    const kapat = (s: FormSonucu, eslesti: boolean) => {
      bitti = true;
      clearInterval(yoklama);
      clearInterval(saat);
      acik.current = null;
      setEsleme(null);
      setEslendi(eslesti);
      setSonuc(s);
    };
    const saat = setInterval(() => setSimdi(Date.now()), 1000);
    const yoklama = setInterval(() => {
      if (yoklaniyor) return;
      yoklaniyor = true;
      void istemci.cagir('baglanti.telegramEslemeDurum', { eslemeId }, BaglantiEslemeDurumSonucuSemasi).then((s) => {
        yoklaniyor = false;
        if (bitti || s === null) return;
        if (!s.ok) return kapat({ ok: false, metin: baglantiHataMetni(s) }, false);
        const d = s.veri;
        if (d.durum === 'bekliyor') return;
        if (d.durum === 'eslendi') {
          kapat({ ok: true, metin: `Sohbet bağlandı: ${d.sohbetEtiketi ?? ''}`.trim() }, true);
          yenileOlay();
          return;
        }
        kapat({ ok: false, metin: ESLEME_SONUCU[d.durum] }, false);
      });
    }, YOKLAMA_MS);
    return () => {
      bitti = true;
      clearInterval(yoklama);
      clearInterval(saat);
    };
  }, [eslemeId, istemci]);

  async function baslat() {
    setMesgul(true);
    setSonuc(null);
    setEslendi(false);
    const s = await istemci.cagir('baglanti.telegramEslemeBaslat', {}, BaglantiEslemeBaslatSonucuSemasi);
    setMesgul(false);
    if (s === null) return;
    if (!s.ok) return setSonuc({ ok: false, metin: baglantiHataMetni(s) });
    acik.current = s.veri.eslemeId;
    setSimdi(Date.now());
    setEsleme(s.veri);
  }

  async function iptal() {
    if (esleme === null) return;
    const id = esleme.eslemeId;
    acik.current = null;
    setEsleme(null);
    const s = formSonucu(
      await istemci.cagir('baglanti.telegramEslemeIptal', { eslemeId: id }, BaglantiTamamSonucuSemasi),
      () => ESLEME_SONUCU.iptal,
    );
    if (s !== null) setSonuc(s);
  }

  return (
    <div>
      <h4>Telefonu eşle</h4>
      {esleme === null ? (
        <button type="button" disabled={bot !== 'var' || mesgul} onClick={() => void baslat()}>Telefonu eşle</button>
      ) : (
        <div role="status">
          <p>Telefonda şu bağlantıyı aç ya da bota komutu yaz:</p>
          <div className="satir-dugmeler"><code>{esleme.derinBaglanti}</code><Kopyala metin={esleme.derinBaglanti} etiket="Bağlantıyı" /></div>
          <div className="satir-dugmeler"><code>/start {esleme.kod}</code><Kopyala metin={`/start ${esleme.kod}`} etiket="Komutu" /></div>
          <p className="ipucu">Kalan süre: {kalanMetni(esleme.sonGecerlilik, simdi)}</p>
          <button type="button" className="ikincil" onClick={() => void iptal()}>İptal</button>
        </div>
      )}
      {bot !== 'var' && esleme === null && <p className="ipucu">Eşleme için önce bot anahtarını kaydet.</p>}
      <SonucSatiri sonuc={sonuc} />
      {eslendi && <p className="ipucu">{ESLEME_NOTU}</p>}
    </div>
  );
}

export function PinFormu({ yenile, aciklama = PIN_ACIKLAMA }: { yenile(): void; aciklama?: string }) {
  const { istemci } = useOfis();
  const pinAlani = useId();
  const tekrarAlani = useId();
  const [sonuc, setSonuc] = useState<FormSonucu>(null);
  const [mesgul, setMesgul] = useState(false);

  async function gonderildi(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const oku = (ad: string) => {
      const g = form.elements.namedItem(ad);
      return g instanceof HTMLInputElement ? g.value : '';
    };
    const pin = oku('pin');
    const tekrar = oku('tekrar');
    form.reset(); // PIN DOM'da kalmaz
    if (mesgul) return;
    if (!TELEGRAM_PIN_DESENI.test(pin)) return setSonuc({ ok: false, metin: PIN_BICIMI });
    if (pin !== tekrar) return setSonuc({ ok: false, metin: PIN_UYUSMUYOR });
    setMesgul(true);
    setSonuc(null);
    const s = formSonucu(await istemci.cagir('baglanti.telegramPinAyarla', { pin }, BaglantiTamamSonucuSemasi), () => 'PIN kaydedildi.');
    setMesgul(false);
    if (s === null) return;
    setSonuc(s);
    if (s.ok) yenile();
  }

  const ortak = { type: 'password', inputMode: 'numeric', autoComplete: 'off', spellCheck: false, autoCapitalize: 'off', disabled: mesgul } as const;
  return (
    <form onSubmit={(e) => void gonderildi(e)}>
      <h4>Telefon PIN’i</h4>
      <p className="ipucu">{aciklama}</p>
      <label htmlFor={pinAlani}>PIN (4-12 rakam)</label>
      <input id={pinAlani} name="pin" {...ortak} />
      <label htmlFor={tekrarAlani}>PIN tekrar</label>
      <input id={tekrarAlani} name="tekrar" {...ortak} />
      <div className="satir-dugmeler"><button type="submit" disabled={mesgul}>PIN’i kaydet</button></div>
      <SonucSatiri sonuc={sonuc} />
    </form>
  );
}

function Adim({ id, ad, hal, metin, children }: { id: string; ad: string; hal: BaglantiHali; metin: string; children?: ReactNode }) {
  return (
    <li id={id} className="t-adim" data-ton={HAL_TONU[hal]}>
      <div className="t-adim-ust">
        <span className="t-adim-baslik">{ad}</span>
        <DurumRozeti ton={HAL_TONU[hal]} etiket={HAL_ETIKETI[hal]} kucuk />
      </div>
      <p className="t-adim-govde">{metin}</p>
      {children}
    </li>
  );
}

export function TelegramKarti({ durum, yenile }: { durum: Telegram; yenile(): void }) {
  const { istemci } = useOfis();
  // Hal, hazırlık özetiyle aynı kuraldan türetilir.
  const [bot, sohbet, pin, dinleme] = telegramKalemleri(durum);
  if (bot === undefined || sohbet === undefined || pin === undefined || dinleme === undefined) return null;
  const oturumHali: BaglantiHali = durum.oturum === 'acik' ? 'bagli' : durum.oturum === 'kilitli' ? 'hatali' : 'kapali';
  // Yapılandırma ve dinleyici de rozete girer; kapalı yapılandırma "Bağlı" gösterilmez.
  const hals = [bot.hal, sohbet.hal, pin.hal, dinleme.hal];
  const genelHal: BaglantiHali = hals.includes('hatali') ? 'hatali'
    : durum.yapilandirma === 'kapali' ? 'kapali'
    : hals.every((h) => h === 'bagli') ? 'bagli' : 'eksik';
  return (
    <section className="t-kart" aria-label="Telegram" data-ton={HAL_TONU[genelHal]}>
      <div className="t-kart-ust">
        <h4 className="t-kart-baslik">Telegram</h4>
        <DurumRozeti ton={HAL_TONU[genelHal]} etiket={HAL_ETIKETI[genelHal]} />
      </div>
      {durum.yapilandirma !== 'etkin' && <p className="uyari-kutusu">{YAPILANDIRMA_IPUCU[durum.yapilandirma]}</p>}
      {durum.oturum === 'kilitli' && (
        <p className="t-serit" data-ton="hata"><Ikon ad="ucgen" boyut={16} />{OTURUM.kilitli}</p>
      )}
      <ol className="t-adimlar">
        <Adim id={HEDEF.bot} ad="Bot anahtarı" hal={bot.hal} metin={botMetni(durum)}>
          <details className="t-acilir" open={durum.bot !== 'var'}>
            <summary>{durum.bot === 'var' ? 'Değiştir' : 'Anahtar gir'}</summary>
            <SirFormu etiket="Bot anahtarı (BotFather token)" dugme="Doğrula ve kaydet" desen={BOT_TOKEN_DESENI}
              gonder={async (token) => {
                const s = formSonucu(
                  await istemci.cagir('baglanti.telegramBotYaz', { token }, BaglantiTelegramBotYazSonucuSemasi),
                  (v) => `Bot doğrulandı: @${v.botAdi}`,
                );
                if (s?.ok === true) yenile();
                return s;
              }} />
            {durum.bot !== 'yok' && <SilDugmesi etiket="Bot anahtarı" hedef={{ tur: 'telegram.bot' }} bitti={yenile} />}
          </details>
        </Adim>
        <Adim id={HEDEF.sohbet} ad="Telefon eşleme" hal={sohbet.hal} metin={sohbetMetni(durum)}>
          <Esleme bot={durum.bot} yenile={yenile} />
          {durum.sohbet !== 'yok' && <SilDugmesi etiket="Sohbet kimliği" hedef={{ tur: 'telegram.sohbet' }} bitti={yenile} />}
        </Adim>
        <Adim id={HEDEF.pin} ad="Giriş PIN’i" hal={pin.hal} metin={PIN[durum.pin]}>
          <details className="t-acilir" open={durum.pin !== 'var'}>
            <summary>{durum.pin === 'var' ? 'Değiştir' : 'PIN belirle'}</summary>
            <PinFormu yenile={yenile} />
            {durum.pin === 'var' && <SilDugmesi etiket="PIN" hedef={{ tur: 'telegram.pin' }} bitti={yenile} />}
          </details>
        </Adim>
      </ol>
      <ul className="t-adimlar">
        <Adim id="baglanti-telegram-dinleme" ad="Dinleme" hal={dinleme.hal} metin={DINLEME[durum.dinleme]} />
        <Adim id="baglanti-telegram-oturum" ad="Telefon oturumu" hal={oturumHali} metin={OTURUM[durum.oturum]} />
      </ul>
    </section>
  );
}

# Harita: `apps/desktop` (Electron masaüstü)
Son doğrulama: 27 Kas 2026 · bu alanı değiştiren iş bu dosyayı günceller.
Dosya dizini (küçük dosyalar, tam yol → amaç): [masaustu-dosyalar.md](masaustu-dosyalar.md).

Kök: `apps/desktop/`. Yollar aksi belirtilmedikçe bu köke göredir. Ekran testleri `test/renderer/`, sahne testleri `test/sahne/`, main testleri `test/` (düz). Paket: `@ofis/desktop` (`pnpm --filter @ofis/desktop typecheck|test`).
Akış: renderer → `window.ofis` (preload) → IPC → main `kopru.ts` → `hostVekili.ts` → host soketi (`packages/host`). Main ince: iş mantığı yok.

## 1. main (`src/main/`)
| dosya | ne yapar | ne zaman bakılır |
|---|---|---|
| `index.ts` | Electron girişi: pencere, tek örnek, izin reddi, CSP başlığı, host vekili ve köprü kurulumu | açılış, pencere, güvenlik başlığı |
| `kopru.ts` | `ipcMain.handle` kayıtları (`cagir`, `abone`, `aboneIptal`, `baglantiSor`, `yenidenBaglan`, `googleGirisAc`, `projeBaglantiAc`, `uzaktanAc`, `terminalUzaktanAc`, `terminalBaglantiAc`, `hostSurumuSor`, `hostYenidenBaslat`, `pencereDurumuSor`) + itme kanalları `olay`, `baglanti`, `hostSurumu` (`wc.send`); hesap giriş komutu `cagir` içinde `hesapKomutunuAc`'a yönlenir | yeni IPC kanalı |
| `kopruDogrulama.ts` | renderer'dan gelen metod adı + params saf doğrulaması (yol/komut kabul etmez) | RPC izin listesi, reddedilen çağrı |
| `terminalKanali.ts` | gömülü terminal: ikinci `ui` `HostVekili` bağlantısı, `terminal.*` RPC geçişi (`kopru.ts` `terminalMetoduMu`), `ofis:terminal` çerçevelerini yalnız abonelik sahibi ana pencereye iletir, eski `modRev` atar | terminal çerçevesi gelmiyor, yanlış pencere |
| `hostVekili.ts` | host.sock'a bağlanır, `ui` rolüyle el sıkışır, bağlanamazsa host'u başlatır, yeniden bağlanır | bağlantı kopması, istek zaman aşımı |
| `elSikisma.ts` | tek bağlanma denemesi: host.token + dizin + soket doğrulama + el sıkışma | el sıkışma hatası |
| `cerceve.ts` | NDJSON çerçeveleme (satır ≤ 1 MB; host `ipc/cerceve.ts` ile aynı kural) | çerçeve hatası |
| `abonelikCoklayici.ts` | tek `olay.abone` akışını yerel abonelere çoklar, imleç önbelleği | olay aboneliği, imleç taşması |
| `hostBaslatici.ts` | detached sistem Node 24 ile host'u spawn eder, log `loglar/host.log` | host açılmıyor |
| `hostDurdurucu.ts` | eski host'u `host.pid` SIGTERM ile düzenli kapatır | host yeniden başlatma |
| `hostSurumDenetimi.ts` | güncelleme sonrası eski host algısı (`HostSurumDurumu`), zorlu yeniden başlatma; etkin sayı = görev + canlı terminal + zsh kabuğu | "eski host" şeridi |
| `runtime.ts` | sistem Node sürüm denetimi, ajanlara geçen ortam izin listesi (`guvenliOrtamSuz`) | Node 24 yok, ortam değişkeni |
| `yollar.ts` | host veri/soket/token yolları (`packages/host/src/yollar.ts` ile eşlik testi) | yol değişikliği |
| `zamanAsimlari.ts` | metot başına RPC zaman aşımı (`METOT_ZAMAN_ASIMLARI`, varsayılan 30 sn) | uzun RPC "yanıt vermedi" |
| `gezinmeKilidi.ts` | dış gezinme/yeni pencere/webview reddi | URL açma güvenliği |
| `projeBaglanti.ts` | proje kartı "Canlıyı/Demoyu/Coolify'ı aç" (adres host panosundan çözülür) | proje bağlantı düğmeleri |
| `uzaktanOturum.ts` | görev kartı "claude.ai'de aç": `gorev.uzaktanAdres` yanıtını çözer, yalnız kimliksiz `https://claude.ai/code/` açar | Remote Control bağlantısı |
| `hesapTerminali.ts` | hesap giriş komutunu Terminal'de açar (`hesapKomutunuAc`) | Hesaplar "terminalde giriş" |
| `bildirim.ts` / `bildirimMantik.ts` | Mac bildirimi (Electron yüzü / saf mantık: çerçeve doğrulama, metin, tekilleştirme) | `bildirim.mac` olayı |
| `miniEylem.ts` | yedek mini pencere eylem yakalama (`ofis-eylem://`) | bildirim eylem düğmesi |
| `tray.ts` / `trayIkon.ts` / `yasam.ts` | tray (Electron) / tray simgesi / yaşam döngüsü + tray menüsü saf mantık | pencere kapanınca davranış |
| `pencereDurumu.ts` | `tamEkranBagla`: `enter/leave-full-screen` → `ofis:pencereDurumu` itmesi (`display-mode: fullscreen` yerel macOS tam ekranında güvenilmez); açılış durumu `kopru.ts` `pencereDurumuSor` | tam ekranda üst bar boşluğu |
| `sabitler.ts` | `PENCERE_BASLIGI`, `MAIN_SURECI` sabitleri | — |
Testler: çoğu dosyanın `test/<ad>.test.ts` karşılığı var (`hostVekili`, `kopru`, `yasam`, `bildirimMantik`, `hostSurumSayim`, `bildirimBasligi`, `iskelet`...); `kopruDogrulama` `gezinmeKilidi`/`preloadDogrulama` testlerinde; `cerceve`, `hesapTerminali`, `tray`, `trayIkon`, `sabitler` doğrudan testsiz. `test/kurulum.ts` ortak kurulum (`vitest.config.ts` setupFiles).

## 2. preload ve `src/ortak/`
| dosya | ne yapar | ne zaman bakılır |
|---|---|---|
| `src/preload/index.ts` | `window.ofis` köprüsü (contextBridge); ham ipcRenderer dışa açılmaz | renderer'a yeni API |
| `src/preload/dogrulama.ts` | preload saf ön denetimi (biçim, çerçeve kaynağı) | `test/preload*.test.ts` |
| `src/ortak/kopru.ts` | üç tarafın ortak sözleşmesi: `KANALLAR` (23 kanal; `terminalPenceresi`/`terminalPenceresiSor`/`terminalPenceresiDurumu`/`terminalSec`/`terminalSecSor` ayrık pencere için; `terminalBaglantiAc` + `terminalBaglantiUrlDogrula`; `terminal: 'ofis:terminal'`, `pencereDurumu`/`pencereDurumuSor`), `terminalDinle?`, `dosyaYolu?`, `platform?`, `pencereDurumu?`, `PencereDurumu`, `OfisKoprusu`, `BaglantiDurumu`, `HostSurumDurumu`, `HostYenidenBaslatSonucu`, `CagriSonucu`, `KopruOnayi` | kanal/tip ekleme (main+preload+`renderer/ofis.d.ts`) |
| `src/ortak/csp.ts` | CSP metni (main başlık, Vite meta) | CSP hatası |
| `src/ortak/modRevBekcisi.ts` | eski `modRev`'li yanıt/olay reddi | kayıt modu geçişi |
| `src/renderer/ofis.d.ts` | `window.ofis` global tipi | tip hatası |
| `vite.preload.config.ts` | preload derlemesi (`dist/preload/index.cjs`) | preload build |
Testler: `test/preload.test.ts`, `preloadDogrulama.test.ts`, `preloadHostSurum.test.ts`, `preloadPencereDurumu.test.ts`, `pencereDurumu.test.ts`, `csp.test.ts`, `modRevBekcisi.test.ts`, `kopru.test.ts`, `kopruHostSurum.test.ts`.

## 3. renderer (`src/renderer/`)
Giriş: `index.html` (CSS bağlar) → `main.tsx` → `Uygulama.tsx` (kabuk: bağlantı, kayıt modu doğrulaması, kurum çipi, sekme gizle/göster, Composer, ⌘K, ⌘1–⌘6). Özellik anahtarı: `ozellikler.ts` (`telegramAcik()`, `ilacAcik()`; kaynak `@ofis/contracts` `TELEGRAM_ACIK`/`ILAC_ACIK` = false). ⌘1–⌘6 tuş çözümü `ortak/kurumlar.ts` `kurumKisayolu`.
Yeni RPC: ad/şema `packages/contracts/src/rpc.ts`, `rpcMetot.ts` (bkz. `paketler.md`); renderer çağrısı `durum/istemci.ts` `RpcIstemcisi`; uzun RPC ise `main/zamanAsimlari.ts`.
Genel test: `test/renderer/uygulama.test.ts`, `kabukModGecisi.test.ts`, `d6Panel.test.ts`.

### 3.0 Ekran ağacı ve 3B sahne akışı
```mermaid
flowchart TD
  U["Uygulama.tsx: kabuk"] --> UB["UstBar: logo, kurum çipleri, Ara ⌘K, Sahne anahtarı"]
  U --> SC["SekmeCubugu: grup şeridi + sekmeler"]
  U --> HS["HostSurumSeridi"]
  U --> PN["main: sekme panelleri panel-id"]
  U --> CP["Composer: kime çubuğu"]
  U --> KP["KomutPaleti ⌘K"]
  U --> SK["SahneKatmani: 3B sahne"]
  SC --> GIs["grup is"]
  SC --> GPr["grup projeler"]
  SC --> GPa["grup para"]
  SC --> GKi["grup kisisel"]
  SC --> GSi["grup sistem"]
  GIs --> isKabul["is-kabul"]
  GIs --> gorevler["gorevler"]
  GIs --> canli["canli"]
  GIs --> teslim["teslim"]
  GPr --> projeler["projeler"]
  GPr --> esleme["esleme"]
  GPr --> suAn["su-an"]
  GPa --> finans["finans"]
  GPa --> vadeler["vadeler"]
  GPa --> musteriler["musteriler"]
  GPa --> onayKutusu["onay-kutusu"]
  GKi --> kisisel["kisisel"]
  GSi --> ortamlar["ortamlar"]
  GSi --> hesaplar["hesaplar"]
  GSi --> baglantilar["baglantilar"]
  GSi --> rutinler["rutinler"]
  GSi --> yetenek["yetenek"]
  kisisel --> KB["Kisisel.tsx: bölüm seçici"]
  KB --> kBugun["bugun: BugunTakvim, BugunYapilacaklar, KisiselAbonelikler, IlacPlani askıda"]
  KB --> kTakvim["takvim: Takvim"]
  KB --> kNotlar["notlar: Notlar, NotAtaKarti"]
  KB --> kFinans["finans: KisiselFinans"]
```
Kaynak: `apps/desktop/src/renderer/kabuk/sekmeler.ts` `GRUPLAR` (grup → sekme kimlikleri), `apps/desktop/src/renderer/Uygulama.tsx` (panel `section id="panel-<id>"`, `UstBar`, `SekmeCubugu`, `Composer`, `KomutPaleti`, `SahneKatmani`), `apps/desktop/src/renderer/sekmeler/kisiselBolum.ts` `KISISEL_BOLUMLERI`, `apps/desktop/src/renderer/sekmeler/Kisisel.tsx`. Kimlikler `SekmeId` değeridir (ör. `is-kabul`, `su-an`; "Kim ne yapabilir" kimliği `yetenek`). Kişisel grubu tek sekmelidir (grup `kisisel`, sekme `kisisel`).

```mermaid
flowchart TD
  Y["host baslat/sahne.ts: sahneYerlesimi, sahne.yerlesim"] -->|"RPC yanıtı: girdi + calisiyor"| SG["durum/sahneGirdisi.ts: useSahneAnligi"]
  SG --> UY["Uygulama.tsx"]
  UY --> SKT["sahne/SahneKatmani.tsx"]
  SKT -->|"lazy"| TV["SahneTuvali.tsx, SahneIcerigi.tsx: R3F"]
  TV -->|"new SahneDenetcisi"| DN["sahne/denetci.ts: SahneDenetcisi"]
  OD["durum/olayDeposu.ts: host olayları"] -->|"SahneIcerigi dinle: olayGonder"| DN
  DN -->|"layout: kurumlar, odalar, calisanlar, projeler"| YL["packages/yerlesim: layout"]
  DN -->|"modelGirdisi"| SM["packages/sahne-model: SahneModeli"]
  SM --> YN["SahneYonetmeni: ilerlet dt"]
  YL --> DN
  YN --> DN
  DN --> TH["three nesneleri: kur/ofis.ts, karakterler, yuruyusler.ts"]
  TV -->|"useFrame"| DN
  SG -.->|"anlık yoksa"| TOH["yedekOfis (nötr; demo: onerilenOfis)"]
  TOH -.->|"girdi null ise"| DN
```
Kaynak: `packages/host/src/baslat/sahne.ts` `sahneYerlesimi` (kayıt `metotKaydet('sahne.yerlesim')`), `apps/desktop/src/renderer/durum/sahneGirdisi.ts` `useSahneAnligi`, `apps/desktop/src/renderer/sahne/SahneKatmani.tsx` (`lazy` `SahneTuvali`), `apps/desktop/src/renderer/sahne/SahneIcerigi.tsx` (`new SahneDenetcisi`, `useFrame`), `apps/desktop/src/renderer/sahne/denetci.ts` (`#sahneKur`: `layout`, `SahneModeli`, `SahneYonetmeni`; `olayGonder`), `packages/yerlesim/src/layout.ts`, `packages/sahne-model/src/model.ts`, `packages/sahne-model/src/yonetmen.ts`.

### 3a. Kabuk (`kabuk/`) ve ⌘K / arama
| dosya | ne yapar |
|---|---|
| `sekmeler.ts` | `SekmeId`, `GRUPLAR` (5 grup), sekme sayaçları, ok tuşu gezinmesi; yeni sekme buraya eklenir |
| `SekmeCubugu.tsx` | iki satır: grup şeridi + ARIA sekmeler |
| `UstBar.tsx` | logo, kurum çipleri (⌘1–⌘6), kota (`ortak/KotaCubugu.tsx`), "Ara ⌘K" düğmesi, Sahne anahtarı, "Terminal" düğmesi (Sahne'nin solunda; `Uygulama` `panel-terminal` görünümünü açar, sekme panelleri gizlenir), bağlantı durumu; macOS'ta gömülü trafik ışıkları (`main/index.ts` `titleBarStyle: 'hidden'`, `trafficLightPosition`; `kabuk.css` drag/no-drag; 84px ışık boşluğu yalnız `html[data-platform="darwin"]:not([data-tam-ekran="evet"])`, öznitelikleri `kabuk/pencereDurumu.ts` `pencereDurumuKur` yazar, `main.tsx` kurar) |
| `KomutPaleti.tsx` | ⌘K modal `<dialog>` (combobox+listbox); kısayol dinleyicisi `Uygulama.tsx` içinde (`metaKey` + `k`) |
| `paletDizini.ts` | palet dizini (`dizinKur`, `eslesmePuani`; `PaletGrubu`: sekmeler, projeler, kurumlar, çalışanlar, odalar, komutlar; `SahneKomutu`): RPC yok; kişisel finans metni girmez |
| `HostSurumSeridi.tsx` | eski host şeridi |
| `pencereDurumu.ts` | `<html>` `data-platform` / `data-tam-ekran` (köprü `platform`, `pencereDurumu`); `kabuk.css` trafik ışığı boşluğu |
| `kabuk.css` | grup şeridi, sekme satırı, kurum çipi, `.marka-logo` |
Testler: `komutPaleti.test.ts`, `paletDizini.test.ts`, `kabukSekmeler.test.ts`, `sekmeler.test.ts`, `hostSurumSeridi.test.ts`, `pencereDurumu.test.ts`.

Ekran başı arama (`ortak/AramaKutusu.tsx` + saf süzgeç `ortak/arama.ts`: TR küçük harf, aksan katlama, VE eşleşme; `/` odaklar, Esc temizler): Finans, Müşteriler, Projeler (+`projeler/ProjeDefteri.tsx`), Hesaplar, Görevler, Ortamlar, Vadeler, Kişisel Notlar ve Kişisel Finans. Alan listeleri: `sekmeler/finans/dokumMantik.ts`, `sekmeler/projeler/aramaAlanlari.ts`, `sekmeler/Kisisel/kisiselArama.ts`, `sekmeler/musteriler/musteriGosterim.ts`. Testler: `aramaMantik.test.ts`, `aramaEkranlari.test.ts`, `projelerArama.test.ts`, `ortamlarArama.test.ts`, `kisiselArama.test.ts`, `musterilerTablo.test.ts`.

### 3b. Durum (`durum/`)
| dosya | ne yapar |
|---|---|
| `baglam.tsx` | `OfisBaglamiNesnesi` (RPC istemcisi, kayıt modu, kurum, olay deposu), `useModRev` |
| `istemci.ts` | `RpcIstemcisi`: `window.ofis.cagir` sarmalayıcısı, şema doğrulama, modRev bekçisi |
| `olayDeposu.ts` | host olay akışı tamponu; sekmeler buradan dinler |
| `sahneGirdisi.ts` | sahne yerleşim anlığı (`sahne.yerlesim` ya da yedek) |
| `uzlastirma.ts` | kalıcı durumla uzlaştırma (bekleyen onay, açık eylem, görev listesi) |
| `hataMetinleri.ts` | host hata kodu → Türkçe metin (`disk_dolu`, `bellek_kritik` dahil) |
| `kaynakDurumu.ts` | `useKaynakDurumu` (`kaynak.durum`'u belge görünürken 30 sn'de bir yoklar, gizliyken durur), `KaynakSaglayici` (ana ve ayrık pencere kökü; tam durum `KaynakBaglami` + ilkel `BellekKademeBaglami`), `scrollbackSec` (bellek baskısında yeni xterm 2000 satır) |
Kaynak izleyici arayüzü (10 Ara): `ortak/KaynakSeridi.tsx` (bellek ya da disk normal değilken üstte `.kserit` şerit + "Ayrıntı"; Bağlantılar'da `KaynakBolumu` "Kaynak durumu"), metinler `ortak/kaynakGosterim.ts` (saf); bellek kritikte `sahne/SahneKatmani.tsx` tuvali söker ("Bellek kritik: sahne duraklatıldı"); yeni terminal/iş onayı `sekmeler/terminal/bellekOnayi.tsx` (bkz. `terminal.md` §6). Testler: `kaynakSeridi.test.ts`, `sahneBellek.test.ts`, `bellekOnayi.test.ts`, `terminalAski.test.ts`.
Testler: `mantik.test.ts`, `d6Panel.test.ts`, `d7.test.ts`, `d8.test.ts`, `d9.test.ts`, `olayKartlari.test.ts`.

### 3c. Sahne (`sahne/`, 3B izometrik ofis; R3F, `SahneTuvali` lazy yüklenir)
| dosya / klasör | ne yapar |
|---|---|
| `SahneKatmani.tsx` | panel arkası katman, WebGL yoksa çizmez; araç çubuğu; gömülü terminal `ofis:terminal` kancasını dinler (kayıt modunda kapalı) |
| `TerminalKarakterleri.tsx`, `mantik/terminalIstasyon.ts` | terminal oturumu karakterleri (masa ekranı, sunucu dolabı, kütüphane, Chrome köşesi, santral, beyaz tahta); `@ofis/sahne-model` `terminal.ts`; bkz. `terminal.md` |
| `SahneTuvali.tsx`, `SahneIcerigi.tsx` | R3F tuvali; kare döngüsü (`useFrame`) |
| `denetci.ts` | sahne denetçisi: yerleşim + `@ofis/sahne-model` + three nesneleri (React'siz) |
| `depo.ts` | araç çubuğu durumu (zustand) |
| `yerlestir.ts`, `yuruyusler.ts` | karakter yerleşimi; navGraph yürüyüşleri |
| `kameraKipleri.ts` | tanıtım turu, sinema kipi |
| `odaTiklama.ts` | planlama odasına tıklama → Kişisel › Bugün |
| `surukleme.ts` | proje sorumlusunu bölgeye bırakma (`proje.durumDegistir`) |
| `amblemYonetici.ts`, `dom/amblem*.ts` | kurum amblem dokuları |
| `artefakt.ts`, `dom/etiketKatmani.ts`, `dom/doku.ts` | resim önizleme, DOM etiketler, doku |
| `kur/` | geometri: `ofis.ts`, `yapi*.ts`, `mobilya*.ts`, `odaDekor.ts`, `masaDekor.ts`, `salonDekorOrnek.ts`, `dekorYardim.ts`, `karakter.ts`, `patron.ts`, `kedi.ts`, `efekt.ts`, `geometri.ts`, `kume.ts`, `olc.ts` |
| `mantik/` | saf sahne mantığı: `poz`, `yol`, `kamera`, `isik`, `oynatim`, `etiket`, `odaSecimi`, `amblem`, `bekleyenTeslim`, `ziyaretci`, `zamanlama`, `tur`, `patron`, `isimTabelasi`, `surukle`, `cakisma`, `canliEk`, `gecmisOlay`, `planZamani`, `ortam`, `parilti` (çalışan yanıp söner), `kedi` (ofis kedisi Kraker; çizici `kediCizici.ts`), `renk`... |
| `varlik/` | gömülü varlıklar (`amblem/`: yalnız `meanval.png` + `index.ts`; diğer kurum amblemleri `sahne.amblem` RPC'siyle `ofis.yaml` dizinindeki `amblemler/`den); tip bildirimleri `varlik/varlik.d.ts`, `sahne/ham.d.ts` |
| `sahne.css` | sahne katmanı stili |
Testler: `test/sahne/*.test.ts` (`m7`, `m8`, `m12`, `canliTur`, `ortam`, `masaDekor`, `amblem*`, `patron`, `kedi`, `butce`...; fixture `test/sahne/yardimci.ts`), `test/senaryo/sahne.test.ts`, `test/senaryo/etkinYapilandirma.test.ts` (`config.degisti` → sahne yeniden çeker), `renderer/sahneArayuz.test.ts`, `sahneBaglantisiz.test.ts`, `odaTiklama.test.ts`, `etiketKatmani.test.ts`.

### 3d. Sekmeler (`sekmeler/`) — ekran | ana bileşen | yardımcılar | test (`test/renderer/`)
Grup: İş / Projeler / Para / Kişisel / Sistem (`kabuk/sekmeler.ts`). Uygulama.tsx her sekmeyi `<section id="panel-<id>">` ile kurar. Test yardımcıları: `test/renderer/yardimci.ts` (sahte köprü/bağlam), `sekmeGit.ts` (grup→sekme), `isKabulKopru.ts`.
| ekran (grup) | ana dosya | mantık/yardımcı | testi |
|---|---|---|---|
| İş Kabul (İş) | `IsKabul.tsx` | `FormAlanlari`, `FormKarmaGirisleri`, `KayitKarti`, `BekleyenKayitlar`, `OnizlemeKarti`, `TaslakKarti`, `ProjeKurumTasima`, `intakeYardimci.ts`, `intakeYetenek.ts`, `intakeHizmet.ts`, `formCoz.ts`, `formKarma.ts` | `isKabul*.test.ts`, `intakeAyriMetot`, `isimDokusu` |
| Görevler (İş) | `Gorevler.tsx` | `GmPlanKarti` (plan kartı), `GorevKime` ("Görev ver" formu; terminal yolu ve yeni proje kartı), `terminal/` (gömülü Claude terminali: `TerminalPaneli.tsx`, `Gecmis.tsx` (+ `gunGruplari.ts`: Ofisten açılanlar son etkinlik gününe göre Bugün/Dün/gün adı; canlı oturum Bugün'de), Terminal görünümü: `TerminalGorunumu.tsx` (+ `terminalGorunumu.css`, `terminalGruplari.ts`), `KabukPaneli.tsx` + `kabukSekmeleri.ts` (zsh), `YeniTerminalMenusu.tsx`, `xtermBagla.ts`, `terminal.css`; sekmeler `Uygulama.tsx`'te `useTerminalSekmeleri`; bkz. `terminal.md`), `gorev/` (`GorevKarti`, `GorevAkisi` + `akisSatirlari.ts`/`akisGecmisi.ts` (RPC `gorev.akis`), `YanitKutusu`, `MudahaleKutusu`, `ModelEffortSecimi`, `KomutMenusu`, `KosuBilgiKarti`, `TarayiciGoruntusu`, `DiffGorunumu`, `BeklemeBilgisi`, `gorevDurumu.ts`, `kosuBilgisi.ts`, `beklemeGosterim.ts`) | `gorevBekleme`, `gorevLimit*`, `m3`, `p1Panolar`, `claudeYetenek`, `mudahale`, `gorevAkisi`, `akisSatirlari`, `akisGecmisi`, `akisHassas` |
| Canlı akış (İş) | `CanliAkis.tsx` | `canli/` (`EylemKarti`, `OnayKarti`, `UzaktanIstekler`, `UzaktanIstekKarti`, `canliDurum.ts`, `rozetSayaci.ts`) | `olayKartlari`, `uzaktanIstek`, `uzaktanRozet` |
| Teslim (İş) | `Teslim.tsx` | `PolitikaKarti`, `teslimDurumu.ts` | `digerSekmelerGorunum`, `d8` |
| Projeler (Projeler) | `Projeler.tsx` | `projeler/` (`CalistirKarti`, `CanliSatiri`, `KlasorSatiri`, `CoolifyBagiSatiri`, `ProjeDefteri`, `DefterFormu`, `IpucuKarti`, `SenkronDurumu`, `UzlastirmaRozetleri`, `ComposePortlari`, `pano.ts`, `defterGorunum.ts`, `aramaAlanlari.ts`, `projeler.css`) | `projeler`, `projeCanli`, `projeCoolifyBagi`, `projeDefteri`, `projelerArama`, `senkronDurumu`, `m13Yazma` |
| Kurum eşleme (Projeler) | `KurumEsleme.tsx` | — | `sekmeler.test.ts` |
| Şu An (Projeler) | `SuAn.tsx` | `GunlukBrifing.tsx`, `Ortamlar.tsx` (`Gozlem`, `CoolifyKartlari`) içe aktarır; `SimdiGorunumuSemasi` Hesaplar'a verir | `suAnOzet`, `gunlukBrifing`, `d9`, `p1Panolar` |
| Finans (Para) | `Finans.tsx` | `finans/` (`FaturaKuyrugu`, `faturaGosterim.ts`, `fatura.css`; fatura kuyruğu ve müşteri detayı, `FinansOzeti`, `TaksitKartlari.tsx` = `TaksitKartlari`+`HizmetKartlari`, `dilimTonu.ts`, `Kurlar.tsx`, `TumKayitlar.tsx` = 30 gün sınırsız açık alacak/yenileme/tahsilat (`musteri.finansDokumu`), `dokumMantik.ts`, `hataOzeti.ts` = son hatalar gruplama), `ortak/vadeGosterim.tsx`, `ortak/kurGosterim.ts` | `finansKayit`, `d6Panel`, `finansTumKayitlar`, `finansHataOzeti` |
| Vadeler (Para) | `Vadeler.tsx` | `ortak/` (`VadeKalemSatiri`, `vadeGruplari.ts`, `AbonelikYonetimi`, `abonelikBolumu.ts`, `vadeGosterim`) | `vadeTablo`, `vadeGrubu`, `vadelerKurum`, `vadeSahiplik`, `abonelik*` |
| Müşteriler (Para; `musteriler`) | `Musteriler.tsx` | `musteriler/` (`MusteriDetay`, `FaturaTablosu` + 12 aylık görünüm `BakimSeridi`/`bakimYerlesim.ts` (`bakim.serit`, `bakim.durum`; `BakimSeridi.tsx` ile büyük-küçük harf çakışmasın diye saf dosya adı `bakimYerlesim`), `bakimGosterim.ts` rozet/adım etiketleri, `TeknikBaglar`, `VarlikTablosu`, `OdemeTablosu`, liste (Yıllık ücret rozeti) ve `netlestirme/` üç sütunlu masa: `Netlestirme`, `KartFormu`; `eksikler/` Eksikler görünümü (Liste/Netleştirme yanında üçüncü; `Eksikler`, `EksikHizmetSatiri`, `YeniKayitFormu`, `EksikIslemleri` (alacak silme, teklif düzeltme), `eksikMantik.ts`, `islemMantik.ts`, `eksikler.css`; `musteri.eksikler`, `musteri.eksikKartAc` ve `musteri.eksikIslemAc`, kart Onay kutusuna gider, `Musteriler.tsx` `onayAc`); elenen/ertelenen kartta önce "Geri al", geç yanıt yalnız seçili karta yazılır) | `musterilerTablo`, `musteriDetay`, `bakimYerlesim`, `netlestirmeKuyruk`, `netlestirmeOnizleme`, `eksikler`, `eksikMantik` |
| Onay kutusu (Para; `onay-kutusu`) | `OnayKutusu.tsx` | `onay/` (`KartGovdesi`, `KayitKartGovdesi` (`kayit_duzeltme`), `IslemKartGovdesi` (`odeme_silme`, `teklif_duzeltme`), `GirdiFormu`, `FaturaFormu`, `FaturaTaslakMetni`, `faturaMantik.ts`, `onayMantik.ts`, `onizlemeGosterim.ts`, `onay.css`); açık kart rozeti (`oneri.liste` `yalnizSayilar`, dokuz tür toplamı; kartlar yalnız sekme açıkken), aciliyet sırası ve kaçan gün bandı (`bakim.durum`), bakım kartı girdi formu → `oneri.onizle` `girdi`, onaylı önizleme ve makbuz; ihlal/taslak/tahsilat kartında Reddet yok; onay diyaloğunda müşteri adı ve biçimli tutar; fatura kuyruğundan gelen kart kimliğine (`Uygulama.tsx` `oneriOdagi`) kaydırıp odaklanır | `onayKutusu`, `onayMantik`, `onizlemeGosterim`, `kayitKarti` |
| Kişisel (Kişisel; alt bölümler Bugün/Takvim/Notlar/Finans/İş ilanları) | `Kisisel.tsx` | `kisiselBolum.ts`, `KisiselKart.tsx`, `IlacPlani.tsx` (askıda), `Kisisel/` (`BugunTakvim`, `BugunYapilacaklar`, `Takvim`, `Notlar`, `NotAtaKarti`, `KisiselFinans`, `FinansFormu`, `FinansRaporu`, `KisiselAbonelikler`, `Ilanlar`, `ilanGosterim.ts`, `kfinansVeri.ts`, `kfinansRapor.ts`, `takvimGosterim.ts`, `bugunYapilacakMantik.ts`, `notSirala.ts`, `abonelikGider.ts`, `kisiselArama.ts`) | `kisisel*.test.ts`, `bugun*`, `takvimCakisma`, `notlarSiralaSil`, `googleBugun` |
| Kişisel > Bugün/Takvim görev yazımı (Google Tasks: tamamla/geri al, ekle; Takvim'de düzenle/sil; Mac Anımsatıcılar salt okunur) | `Kisisel/BugunTakvim.tsx`, `Kisisel/Takvim.tsx` | `Kisisel/useGorevYazim.ts`, `Kisisel/GorevSatiri.tsx`, `Kisisel/GorevEkle.tsx`, `Kisisel/takvimGosterim.ts` (saf mantık) | `gorevYazim.test.ts` |
| Ortamlar (Sistem) | `Ortamlar.tsx` | `ortamlar/` (`Envanter`, `CoolifyPanelleri`, `Gozlem`, `OrtamOzeti`, `Kesif`, `kesifDurumu.ts`, `ortamDurumu.ts`), `CoolifyYazma.tsx` | `ortamlar*`, `ortamSorun`, `ortamOzetiEski`, `kesifTablo` |
| Hesaplar (Sistem) | `Hesaplar.tsx` | `hesaplar/` (`HesapDurumu`, `KotaPaneli`, `kotaMantik.ts`, `kota.css`, `gruplar.ts`, `EtiketDuzenleyici`, `SaglayiciSecici`, `BaglantiDurumu`, `Ipucu`), `ortak/KotaCubugu.tsx`, `ortak/kota.ts` | `hesap*.test.ts`, `limitOzeti`, `kotaPencereEtiketi` |
| Bağlantılar (Sistem) | `Baglantilar.tsx` | `baglantilar/` (`CoolifyKarti`, `TelefonKarti`, `TelegramKarti`, `PinKarti`, `TakvimKarti`, `ShowcaseKarti`, `GoogleIstemciFormu`, `HazirlikOzeti`, `QrKod`, `baglantiDurumu.ts`, `telefonDurumu.ts`, `metinler.ts`) | `baglantilar*`, `telefon*`, `telegram*`, `qrKod` |
| Rutinler (Sistem) | `Rutinler.tsx` | `HaftalikOzet.tsx`; `Ortamlar.tsx`'ten `GorunenKimlikSemasi` | `rutinNeden`, `haftalikOzet` |
| Kim ne yapabilir (Sistem) | `KimNeYapabilir.tsx` | `yetenek/` (`YetenekSatiriGorunumu`, `yetenekGosterim.ts`, `yetenekListesi.ts`) | `yetenekListesi`, `yetenekTazele`, `duzen` |
| Composer (sekme değil; alt sabit "kime" çubuğu) | `Composer.tsx` | `terminal/SecimCipi.tsx`, `terminal/YeniProjeOnayKarti.tsx` (Kime = GM/Claude iken proje·hesap çipi ve GM `yeni_proje` onay kartı; Enter "Terminalde aç", Ctrl/Cmd+Enter ve "Planla (arka planda)"/"Arka planda" bilinçli SDK kaçışı; "Görevi ver" yetenek/Codex/agy/finans Kime'sinde), `composer/` (`kime.ts`, `kadroTazele.ts`, `EkAlani.tsx`, `ekYukle.ts`, `ek.css`) | `composer*.test.ts`, `yeniProjeCipi.test.ts` |
Not: Kişisel alt bölümüne dışarıdan geçiş `KisiselIstegi` (Uygulama.tsx ↔ `kisiselBolum.ts`); proje odağı `OdakIstegi` (`Projeler.tsx`). Ortak paylaşılan parçalar: `ortak/` (`YapilandirmaOnayi`, `YapilandirmaUyarisi`, `YineDeCalistir`, `SaglayiciLogosu`, `kurumlar.ts`, `bicim.ts`, `hatirlatma.ts`, `olayAlani.ts`).
Yeni ekran eklemek: `kabuk/sekmeler.ts` (SekmeId+GRUPLAR) → `Uygulama.tsx` panel → `kabuk/paletDizini.ts` → test.

## 4. CSS / tema (`src/renderer/`)
Dört global dosya `index.html` içinde sırayla bağlanır; geri kalanı bileşenden `import './x.css'`.
| dosya | içerik |
|---|---|
| `stil.css` | kök: `color-scheme: dark`, eski kısa jetonlar (`--zemin`, `--kart`, `--cizgi`, `--metin`, `--mavi`, `--yesil`), genel düzen, genel düğme sınıfları (`button.ikincil`, `button.kucuk`, `.secili`) |
| `tasarim/jetonlar.css` | tüm renk jetonları `light-dark(açık, koyu)`: `--t-zemin/yuzey/cizgi/metin/soluk/odak`; durum aileleri `--t-{iyi,hata,uyari,surec,durgun,bilinmiyor}-{zemin,metin,cizgi,dolu}`; sağlayıcı `--t-sg-{claude,agy,codex}-*`; `--t-vurgu` (kurum) |
| **Meanval renkleri** (`jetonlar.css` sonu) | `--t-marka` (#059669/#10B981), `--t-marka-koyu`, `--t-marka-ara`, `--t-marka-zemin`, `--t-marka-metin` (zümrüt; yalnız logo ve gezinme vurgusu) |
| `tasarim/bilesenler.css` | `t-` önekli ortak sınıflar (`.t-kart*`, `.t-rozet[data-ton]`, `.t-nokta`, `.t-sayac*`, `.t-ikon`) |
| `kabuk/kabuk.css` | üst bar, grup şeridi, sekme satırı, kurum çipi (`UstBar.tsx` içe aktarır) |
| `sahne/sahne.css` | sahne katmanı (index.html bağlar) |
| `sekmeler/hesaplar/kota.css` (`KotaPaneli`, `ProjeDefteri`), `sekmeler/projeler/projeler.css`, `sekmeler/composer/ek.css` (`EkAlani`), `sekmeler/composer/composer.css` (`Composer` tek satır çubuk), `sekmeler/musteriler/musteriler.css` (`Musteriler`), `sekmeler/finans/para.css` (Finans, Vadeler), `sekmeler/suan.css` (Şu An, brifing, haftalık özet), `sekmeler/rutinler.css`, `sekmeler/yetenek/yetenek.css` (Kim ne yapabilir tablosu), `sekmeler/Kisisel/kisisel.css` (bölüm segmenti), `ortak/serit.css` (`.kserit`: yapılandırma onayı/uyarısı, host sürümü şeridi) | ekran özel stiller (`import`; tip: `hesaplar/css.d.ts`) |
Bileşenler: `tasarim/Ikon.tsx` (16x16 SVG), `Durum.tsx` (`BosDurum`, `Yukleniyor`, `HataSeridi`), `MeanvalLogosu.tsx` (satır içi "M"), `Rozet.tsx`, `ton.ts`, `vurgu.ts` (kurum vurgusu CSSOM ile; CSP nedeniyle `style` özniteliği yok), `zaman.tsx`. Test: `tasarimJetonlari.test.ts`, `tasarimBilesenleri.test.ts`.

## 5. Paketleme ve kurulum
| yol | ne yapar | ne zaman bakılır |
|---|---|---|
| `electron-builder.yml` | `com.meanval.ofis`, ürün `MeanvalOfis`, mac arm64 `dir` hedefi, ad-hoc imza, `extraResources` (host.mjs + node_modules), `afterPack` | paket içeriği, izin metinleri (Takvim/Anımsatıcı) |
| `scripts/paketMac.mjs` | afterPack: ofis-mac ikilisi, imza düzenlemeleri | paket sonrası adım |
| `scripts/simgeUret.mjs` | `build/meanval-sembol.png` (varsayılan kaynak) → `build/icon.icns` (sips+iconutil), Cep simgeleri | simge değişimi |
| `build/` | `icon.icns`, `meanval-sembol.png`, `simge.svg` | uygulama simgesi |
| `scripts/gelistir.mjs` | `pnpm --filter @ofis/desktop dev` çalıştırıcısı | geliştirme modu |
| `tsconfig.build.json`, `tsconfig.renderer.json`, `vite.config.ts`, `vitest.config.ts` | main (tsc) / renderer (Vite) derlemesi; test yapılandırması (kök `vitest.ortak.ts`) | derleme/test hatası |
| `dist/` | derleme çıktısı (main, `dist/preload/index.cjs`, renderer; git dışı) | — |
| `release/mac-arm64/` | paket çıktısı (git dışı) | — |
| `tools/uygulama-guncelle.sh` (repo kökü) | main son commit'ini ayrı worktree'de paketleyip `/Applications/MeanvalOfis.app`'e kurar; kilit/bekleyen işareti; kayıt `~/Library/Logs/MeanvalOfis/guncelle.log`; `ZORLA=1` aynı sürümü yeniden kurar | kurulum sorunu |
| kullanıcının kendi `.git/hooks/post-commit` kancası (repo göndermez) | isteğe bağlı: main'de commit sonrası betiği arka planda çalıştırır | otomatik kurulum |
Kök betikler: `pnpm paket` (build + host bundle + `paket`), `pnpm uygulama-guncelle`. Ayrıntı: `docs/kurulum.md`. Paket testi: `test/paketMac.test.ts`.

Ek iş akışı İş Kabul içindeki Ek iş modundan başlar; kapsam ve fiyat kartı host RPC'leriyle hazırlanır ve Onay kutusundaki önizlemeyle uygulanır. Aynı modda "Yeni site" seçimi `siteIsi.kartAc` ile yerel site fiyat kartı açar (bant, öneri, dayanak; bedeli kullanıcı girer, Showcase'e yazılmaz). Kalibrasyon kayıtlı taslakta olmayan alanları host `onDolgu`'sundan (yoksa nötr `kalibrasyonTaslagi.ts`'ten) ön doldurur; katalog yalnız "Onayla" ile etkinleşir. Finans içindeki Tarife bölümü katalog ve kalibrasyonu, müşteri detayı ek iş kararlarını gösterir. Kayıt modunda bu alanlar gizlenir.

Bileşenler: `IsKabulKabugu` modu seçer, `EkIsModu` iş türünü ve kapsamı düzenler, `SiteIsiFormu` yeni site kartını açar (`KalemListesi` iki formun ortak kalem düzenleyicisi), `Tarife` ve `Kalibrasyon` kataloğu yönetir, `FiyatKartlari` onay girdilerini hazırlar, `FaturaliKutusu` faturalı iş kutusunu paylaşır, `SiteKartFormu` site kartında müşteri varsa Showcase ana teklif, yoksa yalnız yerel onay girdisi kurar; bakım kartlarında döviz alacağı `kurGosterim.ts` ile TL karşılığı ve kur kaynağıyla gösterilir, "Ödendi" formu döviz alacağında alınan TL ve kur (boşsa TCMB) ister, `finans/Kurlar.tsx` Finans özetinde kur listesini gösterir (faturalı işte KDV satırı), `BackendSorusu` bakım kartında backend sorusunu sorar, `YerelBilgi` müşteri detayında backend ve ödeyecek etiketini tutar, `EkIsler` müşteri kararlarını listeler.

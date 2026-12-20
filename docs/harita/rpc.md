# Harita: Host RPC ve olay sözleşmesi
Son doğrulama: 27 Kas 2026 · güncelleme kuralı: bu alanda dosya/tablo/RPC ekleyen ya da taşıyan iş bu dosyayı da günceller.

Kısaltma: `C/` = `packages/contracts/src/`, `H/` = `packages/host/src/`, `D/` = `apps/desktop/src/`.

## 1. Mekanizma
Akış: renderer → `window.ofis.cagir` → preload → main (`ofis:cagir`) → `HostVekili` → Unix soketi (NDJSON) → host `IpcSunucusu` → işleyici.

| Katman | Yol | Not |
|---|---|---|
| Metot adı listesi (tek doğru kaynak) | `C/rpcMetot.ts` (`MetodSemasi` z.enum) | Bazı gruplar spread: `BAGLANTI_METOTLARI` (`C/baglanti.ts`), `MOBIL_METOTLARI` (`C/mobil.ts`), `DEFTER_METOTLARI` (`C/defter.ts`), `HAFTALIK_METOTLARI` (`C/haftalik.ts`), `BRIFING_METOTLARI` (`C/brifing.ts`), `KESIF_METOTLARI` (`C/kesif.ts`), `MUSTERI_METOTLARI` (`C/musteri.ts`), `MUSTERI_BAGI_METOTLARI` (`C/musteriBagi.ts`), `ONERI_METOTLARI` (`C/oneri.ts`), `BAKIM_METOTLARI` (`C/bakim.ts`), `FATURA_METOTLARI` (`C/fatura.ts`), `FIYAT_METOTLARI` (`C/fiyat.ts`), `EK_IS_METOTLARI` (`C/ekIs.ts`), `SITE_ISI_METOTLARI` (`C/siteFiyat.ts`), `MUSTERI_YEREL_METOTLARI` (`C/musteriYerel.ts`), `MUSTERI_EKSIK_METOTLARI` (`C/musteriEksik.ts`), `MUSTERI_ISLEM_METOTLARI` (`C/musteriIslem.ts`), `NETLESTIRME_METOTLARI` (`C/netlestirme.ts`), `TERMINAL_METOTLARI` (`C/terminal.ts`; 16 `terminal.*` + 2 `kanca.*`), `KAYNAK_METOTLARI` (`C/kaynak.ts`; `kaynak.durum`) |
| Zarf / sonuç sözleşmesi | `C/rpc.ts` | `IstekSemasi` {v,id,method,params}, `YanitSemasi` (+`modRev`), `HataKoduSemasi`, `SONUC_SOZLESMELERI` (Partial; metot→{sema, adIcermez, sunum?}), `KISISEL_METOTLAR` |
| Kayıt modu sunumu | `C/sunum.ts` (`sunum()`, `SinifliAlanSemasi`, `GizlilikSinifiSemasi`), `C/semaKumeleri.ts` | Takma ad/redaksiyon; şema kümeleri `C/index.ts` barrel'ından türetilir |
| Params/sonuç şemaları | `C/<alan>.ts` (bkz. §2) | Çoğu `XxxParamsSemasi` / `XxxSonucuSemasi` adlı |
| Sunucu | `H/ipc/sunucu.ts` | `IpcSunucusu.metotKaydet(ad, isleyici, {roller, sonuc, modGecisi})`: çift kayıt hata; sözleşme = `SONUC_SOZLESMELERI[ad] ?? secenekler.sonuc` (ikisi de yoksa ya da çelişirse hata); sonucu şemayla doğrular, kayıt modunda `sunum()` uygular |
| Roller | `H/ipc/sunucu.ts` (`Rol` = `'ui'`\|`'kanca'`) | Varsayılan yalnız `ui`; `kanca.onayIste` yalnız `kanca` (`H/git/kancaOnay.ts`) |
| Çekirdek kayıt | `H/ipc/metotlar.ts` (`cekirdekMetotlariKaydet`) | `ofis.durum`, `ofis.yetenekler`, `olay.abone`, `olay.aboneIptal` + modül `*MetotlariKaydet` çağrıları; çağıran: `H/baslat/index.ts` |
| Modül kayıtları (ek) | `H/baslat/*.ts` | `index.ts` (config, hatirlatma, politika, uzlastirma, sahne, intake M0 `H/ipc/intakeKayit.ts`), `orkestrasyon.ts` (gm), `m3.ts` (kalkan), `m5.ts` (ortam/coolify/simdi; keşif `kesif.ts`, Onay kutusu ve müşteri bağları `oneri.ts`, fiyat `fiyat.ts`, ek iş `ekis.ts`, netleştirme `netlestirme.ts` üzerinden), `showcase.ts` (müşteri `musteri.ts` üzerinden), `hesapRutin.ts` (hesap, rutin, ozet), `kisiselMk.ts` (takvim, not, kfinans), `tamYetki.ts` (baglanti), `bildirim.ts` (outbox), `defter.ts`, `ekler.ts` (`ekMetodunuKaydet`), `intake.ts` (M1a); mobil: `H/mobil/index.ts` → `mobilMetotlariKaydet` |
| Olay aboneliği | `H/ipc/abonelik.ts`, `H/olayYazici.ts` | Önce yanıt `{abonelikId}`, sonra `afterEventId` sonrası geçmiş, sonra canlı |
| Çerçeveleme / istek / token | `H/ipc/cerceve.ts`, `istek.ts`, `token.ts`, `tipler.ts` | NDJSON, `MAKS_SATIR_BAYT` 1 MB; `IpcHatasi` `tipler.ts`'te |
| Ortak köprü sözleşmesi | `D/ortak/kopru.ts` | `KANALLAR` (`ofis:*` kanal adları), `OfisKoprusu` (`cagir`, `abone`, `baglanti`, `yenidenBaglan`, `googleGirisAc`, `projeBaglantiAc`, `uzaktanAc`, `terminalUzaktanAc` (girdisiz; main yalnız `https://claude.ai/code` açar), `hostSurumu?`, `hostYenidenBaslat?`), `CagriSonucu`; `D/ortak/modRevBekcisi.ts` |
| Preload | `D/preload/index.ts`, `D/preload/dogrulama.ts` | `contextBridge.exposeInMainWorld('ofis', kopru)`; `metodAdiGecerli` yalnız biçim denetler |
| Main köprüsü | `D/main/kopru.ts`, `D/main/kopruDogrulama.ts` | `ipcMain.handle(KANALLAR.cagir)`: çerçeve izni → `MetodSemasi` + boyut doğrulama → `vekili.cagir`; **izin listesi**: `YALNIZ_MAIN_METOTLARI` (renderer çağıramaz: `olay.abone`, `olay.aboneIptal`, `kanca.onayIste`, `kanca.terminalOlay`, `kanca.kalkanSor`, `bildirim.abone`, `bildirim.macSonuc`, `gorev.uzaktanAdres`, `terminal.izle`); `terminalMetoduMu` ile `terminal.*` çağrıları `D/main/terminalKanali.ts` (ikinci `ui` soketi) üzerinden gider |
| Host vekili | `D/main/hostVekili.ts` | Soket istemcisi, `VekilHatasi`, yeniden bağlanma |
| Renderer istemcisi | `D/renderer/durum/istemci.ts` (`RpcIstemcisi.cagir(metot, params, sema)`) | Sonucu zod şemasıyla doğrular, `modRev` bekçisi eski yanıtı atar; `cagirDaralt` şemasız; bağlam `D/renderer/durum/baglam.tsx`; olaylar `D/renderer/durum/olayDeposu.ts` |
| Renderer örnek kullanım | `D/renderer/sekmeler/Kisisel/Notlar.tsx` | `istemci.cagir('not.liste', {...}, NotListeSonucuSemasi)` |

Notlar:
- `hesap.ekle` sonucunu main ayrıca işler (`komutDosyasi` renderer'a gitmez; `D/main/kopru.ts`).
- Meanval Cep (`apps/cep`) bu soketi kullanmaz; telefon köprüsü `H/mobil/` (`MOBIL_METOTLARI` yalnız masaüstü Telefon kartı içindir).
- Kayıt modu: `H/cikis/kayitModu.ts`; kişisel metot sonucu `adIcermez` olamaz (sunucu fırlatır).

## 2. Yöntem tablosu (önek grubu: yöntemler | işleyici | sözleşme)
Toplam 219 yöntem (123 doğrudan + 96 spread); tam liste: `C/rpcMetot.ts`. Sonuç şeması: `C/rpc.ts` `SONUC_SOZLESMELERI`; olmayanlar kayıtta `{sonuc}` verir: `gorev.akis` (`C/gorevAkis.ts` `GOREV_AKIS_SONUC_SOZLESMESI`; `olaylar.ts` → `rpc.ts` döngüsü yüzünden), mobil/baglanti/defter/ozet/kesif/musteri/musteriBagi/musteriYerel/musteriEksik/musteriIslem/oneri/bakim/fatura/fiyat/ekIs/siteIsi/netlestirme (`C/<alan>.ts` sözleşme fonksiyonu), `terminal.birak` (`H/terminal/rpc.ts` kaydı, `C/terminal.ts` şeması), `config.*` (`H/baslat/yapilandirma.ts` yerel şema), `kurum.*`/`proje.kurumAta`/`proje.coolifyAta` (`H/kurum/rpc.ts`), `finans.yenile`/`vade.liste` (`H/finans/kayit.ts`), `bildirim.abone/macSonuc` (`H/bildirim/kayit.ts`), `bildirim.yenidenDene` (`H/outbox/rpc.ts`).

| Önek | Yöntemler | İşleyici | Sözleşme |
|---|---|---|---|
| `ofis.` / `olay.` | ofis.durum, ofis.yetenekler / olay.abone, olay.aboneIptal | `H/ipc/metotlar.ts` | `C/rpc.ts` |
| `kaynak.` | kaynak.durum (yalnız `ui`, kayıt modunda da açık, kişisel veri/olay yayını yok: bellek/takas/disk kademesi, host RSS, canlı terminal/kabuk ve PTY duraklama özeti, halka günlüğü) | `H/kaynak/rpc.ts` (kayıt `H/baslat/kaynak.ts`) | `C/kaynak.ts` |
| `kanca.` | kanca.onayIste (rol `kanca`) | `H/git/kancaOnay.ts` | `C/rpc.ts` (`KancaOnaySonucuSemasi`) |
| `gorev.` `kosu.` `calisan.hesapAta` `hesap.yokla` | gorev.olustur, gorev.iptal, gorev.devamEt, gorev.yanitla, gorev.yonlendir, gorev.mesaj, gorev.tarayiciGoruntu (`H/orkestrasyon/tarayiciGoruntu.ts`, `C/tarayici.ts`), gorev.uzaktanAdres (yalnız main; `H/orkestrasyon/uzaktanOturum.ts`, `C/uzaktan.ts`), gorev.akis (tek görevin koşu olayları ofis.db'den sayfalı, kayıt modu çıkış görünümüyle; `H/orkestrasyon/gorevAkis.ts`, `C/gorevAkis.ts`) / kosu.devam, kosu.hariciYap / calisan.hesapAta / hesap.yokla | `H/orkestrasyon/rpc.ts` | `C/gorev.ts` |
| `gm.` | gm.planla, gm.planOnayla | `H/orkestrasyon/router.ts` (`gmMetotlariKaydet`) | `C/plan.ts` |
| `onay.liste` `eylem.liste` `gorev.liste` | onay.liste, eylem.liste, gorev.liste | `H/orkestrasyon/uzlastirma.ts` | `C/uzlastirma.ts` |
| `onay.coz` `eylem.yurut` `eylem.reddet` | onay.coz, eylem.yurut, eylem.reddet (kalkan kartı kararları) | `H/kalkan/rpc.ts` | `C/kalkan.ts` |
| `proje.` `ipucu.` | proje.pano, proje.uzlastirma, proje.durumDegistir, proje.yolAyarla / ipucu.yanitla | `H/yasam/rpc.ts` | `C/yasam.ts` (`proje.uzlastirma`: `C/uzlastirma.ts`) |
| `proje.yeni*` | proje.yeniOner, proje.yeniKarar (yalnız `ui`, kayıt modunda `kayit_modu`, yalnız terminalsiz ret serbest (`projeYeniKararKayitSunumu`); GM yeni proje önerisini `approval(proje_ekle)` + `ofis.yaml` farkıyla onaylatır, onayda 0700 klasör + `ConfigYazici.projeEkle` + `terminal.isVer` (`kaynakOnayi` taşınır; terminal açılamazsa `onaylandi` + `terminalHatasi`)) | `H/terminal/yeniProje.ts` (kayıt `H/baslat/terminal.ts`) | `C/terminal.ts` |
| `proje.kurumAta` `proje.coolifyAta` `kurum.` | proje.kurumAta, proje.coolifyAta, kurum.eslemeOnayla, kurum.eslemeKartlari | `H/kurum/rpc.ts` | `C/m1a.ts` |
| `calistir.` `repo.klonlaCalistir` | calistir.profiller, calistir.baslat, calistir.durdur, calistir.yenidenBaslat, calistir.log, calistir.composePortlari, repo.klonlaCalistir | `H/calistir/rpc.ts` | `C/calistir.ts` |
| `calistir.uzaktan*` | calistir.uzaktanListe, calistir.uzaktanKarar | `H/telegram/uzaktanIstekRpc.ts` | `C/uzaktanIstek.ts` |
| `hesap.` | hesap.ekle, hesap.kaldir, hesap.liste, hesap.etiketDuzenle, hesap.baglantiTest (Hesaplar ekranı) | `H/hesaplar/rpc.ts` | `C/hesap.ts` |
| `rutin.` | rutin.calistir, rutin.atla, rutin.liste | `H/rutinler/rpc.ts` | `C/rutin.ts` |
| `calisan.liste` | calisan.liste (salt-okuma; hesaplar son yoklamanın saklanmış `modeller` listesini taşır, yoklama tetiklemez, kayıt modunda yok) | `H/ipc/calisanListe.ts` | `C/calisan.ts` |
| `intake.` | intake.baslat, intake.yanitla, intake.onizle, intake.sorular, intake.durum, intake.taslaklar, intake.onayHazirla, intake.onayReddet, intake.ikinciIs, intake.kurulumDene, intake.kaydet | `H/intake/rpc.ts` (kayıt: `H/ipc/intakeKayit.ts`, `H/baslat/intake.ts`) | `C/intake.ts`, `C/intakeTaslaklar.ts`, `C/m1a.ts` |
| `finans.` `vade.` | finans.yenile / vade.liste | `H/finans/kayit.ts` | `C/finans.ts` |
| `kur.` | kur.liste (yalnız `ui`; Finans → Kurlar: `doviz_kuru` satırları, TCMB bülteni ve elle girilen kur, yeni günden eskiye, son başarılı TCMB günü; kayıt modunda `gizli` boş, geçişte ret (`modGecisindeRet`)) | `H/kur/rpc.ts` (servis `H/kur/servis.ts`, kayıt `H/baslat/bakim.ts`) | `C/kur.ts` (`KurListeSonucuSemasi`; sonuç `C/rpc.ts` `SONUC_SOZLESMELERI`) |
| `envanter.` | envanter.senkron, envanter.liste | `H/github/rpc.ts` | `C/envanter.ts` |
| `yetenek.` | yetenek.liste, yetenek.yokla | `H/yetenek/rpc.ts` | `C/yetenek.ts` |
| `simdi.` | simdi.durum | `H/simdi/rpc.ts` | `C/simdi.ts` |
| `bildirim.` | bildirim.abone, bildirim.macSonuc (yalnız main) | `H/bildirim/kayit.ts` | `C/bildirim.ts` |
| `bildirim.yenidenDene` | bildirim.yenidenDene (outbox yeniden deneme) | `H/outbox/rpc.ts` | `C/bildirim.ts` |
| `bildirim.politikaKabul` | bildirim.politikaKabul (politika kartı) | `H/baslat/politika.ts` | `C/politika.ts` |
| `config.` | config.yenidenYukle, config.kalkanOnayla | `H/baslat/yapilandirma.ts` | sonuç şeması yerel (`YenidenYukleSonucu`, `KalkanSonucu`); YAML: `C/ofisYaml.ts`, `C/ofisYamlKurallar.ts` |
| `terminal.` | terminal.secim, terminal.baslat, terminal.isVer, terminal.liste, terminal.disGecmis, terminal.surdur, terminal.abone, terminal.birak, terminal.onay, terminal.yaz, terminal.boyut, terminal.ekle, terminal.kapat, terminal.izle, terminal.kabukBaslat, terminal.kabukListe (zsh kabuğu: kalkansız, DB'siz; `H/terminal/kabuk.ts`; yalnız `ui`; `terminal.izle` yalnız main, bağlantıyı sahne/durum izleyicisi yapar; kayıt modunda secim/baslat/geçmiş `kayit_modu`; gömülü Claude terminali, bkz. `terminal.md`) | `H/terminal/rpc.ts` (kayıt `H/baslat/terminal.ts`) | `C/terminal.ts` |
| `kanca.` (terminal) | kanca.terminalOlay, kanca.kalkanSor (yalnız `kanca` rolü, token terminal koşusuna bağlı; `H/ipc/kancaYetki.ts`) | `H/terminal/kancaRpc.ts` | `C/terminal.ts` |
| `sahne.` | sahne.yerlesim (normal modda `sahip?: {ad}` = ofis.yaml `ofis.sahip`), sahne.amblem (`{anahtar}` → `{png: base64 \| null}`; `<ofis.yaml dizini>/amblemler/<anahtar>.png`, ≤256 KB, sembolik bağ ve PNG olmayan dosya null, kayıt modunda null, `modGecisindeRet`) | `H/baslat/sahne.ts` (amblem `H/baslat/amblem.ts`) | `C/sahne.ts` |
| `ortam.` `coolify.` | ortam.yenile; coolify.yazmaHazirla, coolify.yazmaKarar | `H/ortamlar/coolify/rpc.ts` | `C/ortamlar.ts` |
| `ek.` | ek.yukle | `H/ekler/rpc.ts` (kayıt `H/baslat/ekler.ts`) | `C/ek.ts` |
| `abonelik.` | abonelik.kaydet, abonelik.sil, abonelik.odendi, abonelik.bagla, abonelik.durum | `H/kisisel/abonelik/rpc.ts` | `C/abonelik.ts` |
| `hatirlatma.` `kisisel.ozet` | hatirlatma.liste, hatirlatma.kaydet, hatirlatma.sil, hatirlatma.yanitla, hatirlatma.dene / kisisel.ozet | `H/kisisel/hatirlatma/depolar.ts` | `C/hatirlatma.ts` |
| `takvim.` `google.` | takvim.liste, takvim.yenile, takvim.kaynakAyarla, takvim.izinIste / google.baglan, google.kaldir | `H/kisisel/takvim/rpc.ts` | `C/takvim.ts` |
| `takvim.gorev*` | takvim.gorevEkle, takvim.gorevGuncelle, takvim.gorevSil (Google Tasks yazımı; not ≤2000; izin `GoogleDurumu.baglantilar[].yazma`, kaynak `yazilabilir`; kayıt modunda `kayit_modu`; sonuç yalnız kimlik; kapsam yetersiz/izinsiz bağlantı → `google_yazma_izni`, kota → `google_kota`, salt okunur kaynak → `salt_okunur`, Google'da yok → `google_gorev_yok`) | `H/kisisel/takvim/rpc.ts` → `H/kisisel/takvim/gorevYazma.ts` | `C/takvim.ts` |
| `kfinans.` | kfinans.liste, kfinans.kaydet, kfinans.sil, kfinans.toplam, kfinans.rapor (+ kapalı: kfinans.onizle, kfinans.izinVer, kfinans.yanit, kfinans.sor → `finans_yerel` hatası) | `H/kisisel/kfinans/rpc.ts` | `C/kfinans.ts` |
| `not.` | not.liste, not.kaydet, not.sil, not.tamamla, not.ertele, not.kopyala, not.ataOnizle, not.ata | `H/kisisel/notlar/rpc.ts` | `C/not.ts` |
| `ilan.` | ilan.durum, ilan.liste, ilan.baslat, ilan.ertele, ilan.isaretle (yalnız `ui`; `ilan.liste` en son görülen ≤200 satır + `devami`, ≤500 KiB; `ilan.durum`/`ilan.baslat` `KISISEL_METOTLAR`'da; kayıt modunda ret; hata kodları `ilan_kapali`, `chrome_yok`, `chrome_mesgul`, `tarama_suruyor`; olay `ilan.guncellendi` yalnız sayılar) | `H/kisisel/ilan/rpc.ts` (kayıt `H/baslat/kisiselMk.ts`) | `C/ilan.ts` |
| `baglanti.` | baglanti.durum, baglanti.telegramBotYaz, baglanti.telegramEslemeBaslat, baglanti.telegramEslemeDurum, baglanti.telegramEslemeIptal, baglanti.telegramPinAyarla, baglanti.coolifyYaz, baglanti.googleIstemciYaz, baglanti.sirSil | `H/baglanti/rpc.ts` | `C/baglanti.ts` |
| `mobil.` | mobil.durum, mobil.anahtarHazirla, mobil.eslemeBaslat, mobil.eslemeDurum, mobil.eslemeOnayla, mobil.eslemeIptal, mobil.cihazIptal | `H/mobil/rpc.ts` (servis gövdesi `H/mobil/index.ts`) | `C/mobil.ts` (`MOBIL_SEMALARI`) |
| `defter.` | defter.liste, defter.kaydet, defter.sil | `H/defter/rpc.ts` (kayıt `H/baslat/defter.ts`) | `C/defter.ts` |
| `kesif.` | kesif.liste, kesif.tara, kesif.alanEkle, kesif.alanSil (yalnız `ui`; tara beklemez, arka planda başlatır) | `H/kesif/rpc.ts` (kayıt `H/baslat/kesif.ts`, `m5Kur` içinden) | `C/kesif.ts` (`KESIF_SEMALARI`) |
| `musteri.` | musteri.liste, musteri.detay, musteri.esitle, musteri.finansDokumu (yalnız `ui`; liste/detay/finansDokumu ağsız son nesil, kayıt modunda `gizli: true` boş; finansDokumu 30 gün sınırsız tüm açık alacak, etkin hizmet bitişi ve tahsilat; esitle bekler, yalnız sayı/durum) | `H/musteri/rpc.ts` (kayıt `H/baslat/musteri.ts`, `showcaseKur` içinden) | `C/musteri.ts` (`MUSTERI_SEMALARI`) |
| `musteri.bag` | musteri.baglar, musteri.bagEkle, musteri.bagKarar, musteri.bagSil (yalnız `ui`; yalnız yerel bağ; kayıt modunda liste `gizli`, yazım `kayit_modu`) | `H/musteri/bagRpc.ts` (kayıt `H/baslat/oneri.ts`, `m5Kur` içinden) | `C/musteriBagi.ts` (`MUSTERI_BAGI_SEMALARI`) |
| `musteri.yerel` | musteri.yerel, musteri.yerelKaydet (yalnız `ui`; göç 024 yalnız yerel bilgi: backend `var`/`yok`/`bilinmiyor` (elle işaret → onaylı `panel` bağı → bilinmiyor) ve hizmetin ödeyecek etiketi (kişi adı; loga/olaya girmez); yazım bakım taramasını zorlar; kayıt modunda okuma `gizli`, yazım `kayit_modu`) | `H/musteri/yerelRpc.ts` (kayıt `H/baslat/bakim.ts`) | `C/musteriYerel.ts` (`MUSTERI_YEREL_SEMALARI`) |
| `musteri.eksikler` | musteri.eksikler, musteri.eksikKartAc, musteri.eksikIslemAc (eksikIslemAc tek açık alacak silme `odeme_silme`, teklif düzeltme `teklif_duzeltme`, proje taksit planı `proje_taksidi` ya da ödendi işareti `odeme_odendi` kartı açar, `{oneriId}`; yalnız `ui`; eksikler yansımadan ağsız canlı türetilir, kayıt modunda `gizli: true` boş; eksikKartAc müşteri başına tek `kayit_duzeltme` kartı açar ve `{oneriId}` döner, kayıt modunda `kayit_modu`; yazım yalnız Onay kutusundan) | `H/eksik/rpc.ts`, `H/eksik/kartRpc.ts` (eksikIslemAc da burada; kayıt `H/baslat/eksik.ts`, `m5Kur` içinden) | `C/musteriEksik.ts` (`MUSTERI_EKSIK_SEMALARI`), `C/musteriIslem.ts` (`MUSTERI_ISLEM_SEMALARI`) |
| `bakim.` | bakim.durum, bakim.serit, bakim.tara (yalnız `ui`; kayıt modunda durum ve şerit gizli, tarama kapalı; tarama güncel v3/v4 kesit ister; IPC bütçesini aşan durum ve şerit `kirpildi: true` döner) | `H/bakim/rpc.ts`, `H/baslat/bakim.ts` | `C/bakim.ts` (`BAKIM_SEMALARI`) |
| `fatura.` | fatura.kuyruk, fatura.kartAc, fatura.ayar, fatura.ayarKaydet, fatura.gerekli (göç 024: ayar = varsayılan `gerekmez`/`gerekli`, satır yoksa `gerekmez`; gerekli = alacağın yerel "fatura gerekli" işareti, `null` varsayılana döner; ikisi de yazımdan sonra taramayı çalıştırır; kayıt modunda ayar `gizli`, yazımlar `kayit_modu`; yalnız `ui`; kuyruk güncel v4 kesit ister, yoksa `hazir: false` boş; kayıt modunda kuyruk `gizli`, kartAc `kayit_modu`; kartAc hataları `fatura_uygun_degil`, `yansima_eski`) | `H/fatura/rpc.ts`, `H/baslat/fatura.ts` (`m5Kur` içinden) | `C/fatura.ts` (`FATURA_SEMALARI`) |
| `fiyat.` | fiyat.durum, fiyat.kalibrasyonAl (normal modda `onDolgu?` = ofis.yaml `fiyat.kalibrasyonOnDolgu`), fiyat.kalibrasyonKaydet, fiyat.katalogOner, fiyat.katalogOnayla, fiyat.hesapla, fiyat.kararlar (yalnız `ui`; katalog önerisi `plan` onayı açar, onay sürüm + onay + hash ister; hesap yazmaz; kayıt modunda durum/kalibrasyonAl/kararlar `gizli` boş, diğerleri `kayit_modu`; hatalar `kalibrasyon_eksik`, `katalog_onerisi_yok`, `onizleme_bayat`, `onay_gecersiz`) | `H/fiyat/rpc.ts` | `C/fiyat.ts` (`FIYAT_SEMALARI`) |
| `ekIs.` | ekIs.kapsam, ekIs.kartAc (yalnız `ui`; İş Kabul ek iş modu; `kapsam` metni kimlik + tutar maskesiyle araçsız modele verir, sonuç yerelde geri çevrilir ve bakım işareti alır, sağlayıcı yoksa `form`; `kartAc` bakım kontrolü → etkin katalogla fiyat → `ek_is_fiyati` kartı, sonuç `kart`/`bakim_kapsaminda`/`kalibrasyon_gerekli`/`efor_gerekli`; kayıt modunda ikisi de `kayit_modu`; hatalar `musteri_yok`, `girdi_gecersiz`, `aciliyet_tanimsiz`) | `H/ekis/rpc.ts` (kayıt `H/baslat/ekis.ts`, `m5Kur` içinden) | `C/ekIs.ts` (`EK_IS_SEMALARI`) |
| `siteIsi.` | siteIsi.kartAc (yalnız `ui`; yeni site bedeli: müşteri isteğe bağlı, backend `var`/`yok`, kalemler isteğe bağlı → etkin katalogdaki bantla öneri → yerel `site_fiyat_karari` + `site_fiyati` kartı; Showcase'e yazım yok, v5 gerekmez; sonuç `kart`/`kalibrasyon_gerekli`; kayıt modunda `kayit_modu`) | `H/ekis/siteRpc.ts` (kayıt `H/baslat/ekis.ts`) | `C/siteFiyat.ts` (`SITE_ISI_SEMALARI`) |
| `oneri.` | oneri.liste, oneri.onizle, oneri.uygula, oneri.reddet, oneri.makbuzAl (yalnız `ui`; `oneri.liste` `yalnizSayilar` ile kartsız rozet sayısı; bakım önizlemesi `girdi` alır ve güncel v3/v4 ister; fatura kartı (`fatura_taslagi`, `fatura_kesim`) önizlemesi `girdi` alır ve güncel v4 ister, taslakta her alacağın revizyonu denetlenir; fiyat kartları (`ek_is_fiyati` P1, `teklif_taksidi` P2, `katalog_guncelleme` yerel `plan` onayı) güncel v5 ister, `teklif_taksidi` reddedilemez; önizleme dış yazımlı kartta `approval` açar, yansıma aynı hedeften olmalı; uygula onay + hash + `showcaseBagiAl` özeti ister; kayıt modunda liste `gizli`, diğerleri `kayit_modu`) | `H/oneri/rpc.ts` (kayıt `H/baslat/oneri.ts`, `m5Kur` içinden) | `C/oneri.ts` (`ONERI_SEMALARI`) |
| `netlestirme.` | netlestirme.kuyruk, netlestirme.yenile, netlestirme.kart, netlestirme.taslakKaydet, netlestirme.ertele, netlestirme.topluEle, netlestirme.geriAl, netlestirme.onizle, netlestirme.onayReddet, netlestirme.yaz, netlestirme.makbuzAl (yalnız `ui`; kayıt modunda kuyruk/kart `gizli`, yazımlar `kayit_modu`; yazım onaylı changeset; kart yanıtı bütçeli (`H/netlestirme/butce.ts`), `onizle` önizlemeyi yalnız `kart.onizleme` içinde döner) | `H/netlestirme/rpc.ts` (kayıt `H/baslat/netlestirme.ts`, `m5Kur` içinden) | `C/netlestirme.ts` (`NETLESTIRME_SEMALARI`) |
| `ozet.` | ozet.haftalik / ozet.brifing | `H/ozet/haftalikRpc.ts` / `H/ozet/brifingRpc.ts` | `C/haftalik.ts` / `C/brifing.ts` |

## 3. Olay türleri (yayın)
Şema: `C/olaylar.ts` (`OlaySemasi`: koşu olayları sıkı, ofis olayları `z.looseObject` + `OfisOlayTuruSemasi` (export değil, dosya içi enum); `KayitliOlay` = olay + `id`). Yazıcı: `H/olayYazici.ts` (`OlayYazici`, `Yayinci`). Renderer'a `abone` ile akar.

| Olay | Yayınlayan |
|---|---|
| started, text, reasoning, tool_use, waiting_permission, permission_resolved, usage, rate_limit, done, error, bilgi (`tur`: sikistirma, mcp, yapilacaklar, mesaj, kesildi, uzaktan, ilerleme; `araId`) (tool_use: `ustAraId`, `akisAdi`) (koşu; `KOSU_OLAY_TURLERI`) | sağlayıcı adaptörleri `H/adapters/` (bilgi: `H/adapters/claude/olay.ts`), koşu `H/orkestrasyon/kosu.ts` |
| gorev.olustu, gorev.iptal, adim.kuyrukta (+gorev.hata) | `H/orkestrasyon/servis.ts`; gorev.olustu/iptal/hata ayrıca `H/orkestrasyon/zincir.ts` |
| gorev.basladi, gorev.bitti, gorev.hata (+iptal), adim.kuyrukta, adim.hata, hesap.durum | `H/orkestrasyon/motor.ts` (`gorevOlayi`); `hesap.durum` ayrıca `H/hesaplar/servis.ts` |
| adim.basladi, adim.bitti, adim.hata | `H/orkestrasyon/kosu.ts` (`ofisOlayi`) |
| plan.hazir, adim.devir | `H/orkestrasyon/zincir.ts` |
| adim.hata, gorev.hata, onay.suresiDoldu | `H/orkestrasyon/devam.ts` |
| onay.bekliyor, onay.cozuldu, onay.suresiDoldu | `H/kalkan/servis.ts` |
| eylem.onerildi | `H/kalkan/oneri.ts` |
| proje.durum, proje.ipucu | `H/yasam/servis.ts` |
| calistir.durum | `H/calistir/servis.ts` |
| rutin.tetik | `H/rutinler/servis.ts` |
| now.updated, ziyaretci.geldi, ziyaretci.gitti | `H/simdi/servis.ts` |
| capability.changed | `H/yetenek/servis.ts` |
| inventory.sync | `H/github/senkron.ts` |
| finance.updated | `H/finans/zamanlayici.ts` |
| artifact.created | `H/artifacts/toplayici.ts` |
| notification.queued | `H/outbox/depo.ts`, `H/outbox/rpc.ts`, `H/vade/teslimGrubu.ts` |
| notification.sent, .failed, .retry | `H/outbox/calisan.ts` |
| notification.policy_accepted | `H/outbox/politika.ts` |
| config.degisti, config.onayBekliyor, kayitModu.degisti | `H/baslat/index.ts` |
| intake.teslim | `H/baslat/intake.ts` |
| run.attribution_hit | `H/baslat/m3.ts` |
| telegram.komut | `H/baslat/uzaktanKomut.ts`, `H/telegram/yetkili.ts`, `H/telegram/uzaktanIstekler.ts` |
| worktree.hazir | `H/baslat/worktree.ts` |
| coolify.yazma | `H/ortamlar/coolify/yazma.ts` |
| kesif.guncellendi (yalnız sayılar: alanSayisi, uyariSayisi, hataSayisi; alan adı yok) | `H/kesif/servis.ts` |
| musteri.guncellendi (yalnız sayılar ve bayrak: basarili, degisti, nesil, musteriAdedi, hizmetAdedi, odemeAdedi, teklifAdedi; ad/tutar yok) | `H/musteri/servis.ts` |
| oneri.guncellendi (yalnız sayılar: acikAdedi, kesifFarkiAdedi, sahiplikAdedi, bagAdedi, bakimAdedi, faturaAdedi, fiyatAdedi; alan adı/ad/tutar yok) | `H/oneri/servis.ts`, `H/oneri/uygula.ts` |
| netlestirme.guncellendi (yalnız sayılar: acikAdedi, ertelenenAdedi, elenenAdedi, yazildiAdedi, bekleyenMakbuzAdedi; alan adı/ad/tutar yok) | `H/netlestirme/servis.ts`, `H/netlestirme/yazim.ts` |
| Şemada var, yayınlayanı bulunamadı: eylem.yurutuldu, eylem.reddedildi, eylem.hata, intake.started/updated/preview/saved/error, inventory.repo, crm.saved/error | (rezerve; kullanmadan önce `rg` ile doğrula) |

Itme çerçeveleri (olay değil; RPC yanıtı da değil): `terminal.veri`, `terminal.durum`, `terminal.sahne` (`C/terminal.ts` `TerminalCercevesiSemasi`), host `H/terminal/akis.ts` (`ui` bağlantısı) → main `D/main/terminalKanali.ts` → `ofis:terminal` kanalı → preload `terminalDinle`; kayıt tutulmaz, `modRev` taşır. Ayrıntı: `terminal.md`.

Olay tüketicileri: renderer `D/renderer/durum/olayDeposu.ts`; telefon `H/mobil/index.ts` (`ONAY_OLAYLARI`); `H/telegram/onayKoprusu.ts`; `H/simdi/bildirim.ts`.

## 4. Yeni RPC eklerken
1. Sözleşme: params/sonuç zod şemasını `C/<alan>.ts`'e yaz (strictObject; kişisel alan `SinifliAlanSemasi`); `C/index.ts` barrel'ına aç.
2. Ad: `C/rpcMetot.ts` `MetodSemasi` listesine ekle (yeni grup ise `*_METOTLARI` sabiti + spread).
3. Sonuç sözleşmesi: `C/rpc.ts` `SONUC_SOZLESMELERI`'ne `{ sema, adIcermez }` ekle; kişisel veri ise `KISISEL_METOTLAR`'a da ekle (`adIcermez: false`); yapı bilen kayıt modu sunumu gerekirse `sunum`.
4. İşleyici: `H/<alan>/rpc.ts` içinde `sunucu.metotKaydet(ad, isleyici, {roller?, modGecisi?, sonuc?})` (`sonuc` yalnız `SONUC_SOZLESMELERI`'nde yoksa); params'ı şemayla çöz (`IpcHatasi('gecersiz_istek', ...)`).
5. Kayıt: modülün `*MetotlariKaydet` fonksiyonunu `H/ipc/metotlar.ts` (`cekirdekMetotlariKaydet`) ya da `H/baslat/<alan>.ts` içinden çağır; servis bağımlılığı opsiyonelse `CekirdekBagimliliklari`'na ekle.
6. Köprü izin listesi: renderer çağırmayacaksa `D/main/kopruDogrulama.ts` `YALNIZ_MAIN_METOTLARI`'na ekle; yoksa değişiklik gerekmez (preload yalnız biçim doğrular).
7. Renderer: `istemci.cagir('<ad>', params, SonucSemasi)` (`D/renderer/durum/istemci.ts`); hata kodu metni gerekiyorsa `D/renderer/durum/hataMetinleri.ts`.
8. Olay yayınlıyorsa: tür adını `C/olaylar.ts` `OfisOlayTuruSemasi`'ne ekle, `Yayinci` ile yaz; §3 tablosunu güncelle.
9. Test: `packages/contracts/test/rpc.test.ts` (ad/sözleşme), `packages/host/test/ipc/` ve modülün kendi testi, `apps/desktop/test/` köprü testleri (`kopru.test.ts`); `pnpm typecheck → lint → test → build`.
10. Bu dosyayı (§2/§3) güncelle.

## 5. Hata kodları
Çerçeve kodları `C/rpc.ts` `HataKoduSemasi`: yetkisiz, bilinmeyen_metod, gecersiz_istek, asiri_buyuk, ic_hata, surum_uyusmazligi. Aşağıdakiler işleyicilerin `IpcHatasi(kod, mesaj)` ile fırlattığı alan kodlarıdır (en önemlileri; tam liste için `rg "new IpcHatasi\('"`). Orkestrasyon kodlarının sabit kaynağı: `C/gorev.ts` `GOREV_HATA_KODLARI` (ofis_dur, gunluk_tavan, config_yok, calisan_yok, proje_gerekli, proje_yok, proje_klasoru_yok, saglayici_yok, model_yok, yetenek_hazir_degil, gorev_yok, kosu_yok, devam_edilemez, hesap_yok, yaml_yazilamadi, mesaj_desteklenmiyor, kosu_aktif_degil, kosu_mesgul). Renderer metni: `D/renderer/durum/hataMetinleri.ts`.

| Kod | Fırlatan dosya |
|---|---|
| ofis_dur, gunluk_tavan | `H/orkestrasyon/router.ts` (sabit: `C/gorev.ts`) |
| config_yok | `H/baslat/yapilandirma.ts`, `H/kurum/esleme.ts`, `H/yasam/servis.ts` |
| gecersiz_istek | hemen her `H/<alan>/rpc.ts` (params şeması reddi) |
| kayit_modu | `H/baglanti/rpc.ts`, `H/defter/rpc.ts`, `H/kesif/rpc.ts`, `H/musteri/bagRpc.ts`, `H/oneri/rpc.ts`, `H/netlestirme/rpc.ts`, `H/intake/rpc.ts`, `H/kalkan/servis.ts`, `H/kisisel/*/rpc.ts`, `H/mobil/rpc.ts` |
| kasa_kilitli | `H/baslat/kisiselMk.ts`, `H/kisisel/*/rpc.ts` |
| finans_yerel, finans_kapali | `H/kisisel/kfinans/rpc.ts`, `H/baslat/kisiselMk.ts` |
| notlar_kapali, takvim_kapali, abonelik_kapali | `H/kisisel/notlar/rpc.ts`, `H/kisisel/takvim/rpc.ts`, `H/kisisel/abonelik/rpc.ts` |
| google_keychain | `H/kisisel/takvim/rpc.ts` |
| gecersiz_alan, alan_var, alan_yok, alan_siniri | `H/kesif/hata.ts` (`KesifHatasi`, çeviri `H/kesif/rpc.ts`; sabit `C/kesif.ts` `KESIF_HATA_KODLARI`) |
| musteri_yok | `H/musteri/servis.ts` (`MusteriHatasi`, çeviri `H/musteri/rpc.ts`; sabit `C/musteri.ts` `MUSTERI_HATA_KODLARI`) |
| bag_var, bag_yok, gecersiz_bag (+ musteri_yok, kayit_modu) | `H/musteri/bagServis.ts` (`MusteriBagiHatasi`, çeviri `H/musteri/bagRpc.ts`; sabit `C/musteriBagi.ts` `MUSTERI_BAGI_HATA_KODLARI`) |
| oneri_yok, oneri_kapali, makbuz_bekliyor, onizleme_bayat, onay_gecersiz, crm_erisim_yok, crm_hiz_siniri, gecersiz_bag | `H/oneri/servis.ts` (`OneriHatasi`), `H/oneri/uygula.ts` (sabit `C/oneri.ts` `ONERI_HATA_KODLARI`; `crm_hiz_siniri` Showcase 429'unda, kart açık kalır) |
| aday_yok, kart_bayat, taslak_eksik, yansima_eski, onizleme_bayat, onay_gecersiz, makbuz_bekliyor, crm_erisim_yok | `H/netlestirme/depo.ts` (`NetlestirmeHatasi`), `H/netlestirme/yazim.ts` (sabit `C/netlestirme.ts` `NETLESTIRME_HATA_KODLARI`) |
| onizleme_bayat, onizleme_yazilamadi | `H/intake/kaydet.ts` |
| crm_erisim_yok, crm_kaydi_yok | `H/intake/kaydet.ts` |
| oturum_yok, onay_gecersiz, karar_gerekli, ikinci_is_yok | `H/intake/kaydet.ts` |
| makbuz_bekliyor, makbuz_hedefi_gecersiz | `H/intake/kaydet.ts` |
| showcase_kurum_sabit | `H/intake/kaydet.ts`, `H/kurum/esleme.ts` |
| esleme_bayat, kurum_var, kurum_yok, panel_yok, proje_yok | `H/kurum/esleme.ts` |
| onay_kapali, kosu_yok | `H/kalkan/servis.ts`, `H/kalkan/oneri.ts` |
| eylem_kapali, eylem_yok, depo_mesgul | `H/kalkan/oneri.ts` |
| onay_cok_buyuk | `H/baslat/yapilandirma.ts` |
| politika_yok, politika_degisti, alici_yok | `H/baslat/politika.ts` |
| saglayici_yok | `H/baslat/intake.ts`, `H/ipc/intakeKayit.ts` |
| asiri_abonelik, uygulanmadi | `H/ipc/metotlar.ts` |
| calistir_hata, calistir_saglayici_yasak | `H/calistir/rpc.ts` |
| calistir_plan_degisti, uzaktan_istek_yok, uzaktan_kapali | `H/telegram/uzaktanIstekler.ts` |
| esleme_yok, esleme_suruyor, dinleyici_mesgul | `H/baglanti/telegramEsleme.ts` |
| coolify_hata | `H/ortamlar/coolify/rpc.ts` |
| hesap_limiti | `H/hesaplar/servis.ts` |
| proje_bulunamadi, proje_durum_degisti, proje_gecici_bitis, proje_yaml_yazilamadi, proje_yaml_yuklenemedi, proje_var | `H/yasam/servis.ts`, `H/terminal/yeniProje.ts` |
| gecersiz_yol | `H/yasam/yol.ts` |
| ek_bicimi, ek_boyutu, ek_sirasi | `H/ekler/yukleme.ts` |
| ek_gecersiz, ek_kullanildi | `H/ekler/servis.ts`, `H/ekler/yukleme.ts` |
| ek_hazir_degil | `H/ekler/servis.ts` |
| terminal_yok, hedef_gecersiz, hesap_gecersiz, oturum_mesgul, guven_reddi, pty_yok, disk_dolu, bellek_kritik (+ kayit_modu) | `H/terminal/servis.ts`, `H/terminal/secim.ts`, `H/terminal/gecmis.ts`, `H/terminal/isGirisi.ts`, `H/terminal/kabuk.ts`, `H/orkestrasyon/servis.ts` (sabit `C/terminal.ts` `TERMINAL_HATA_KODLARI`, `C/gorev.ts` `GOREV_HATA_KODLARI`, `C/kaynak.ts` `KAYNAK_HATA_KODLARI`) |

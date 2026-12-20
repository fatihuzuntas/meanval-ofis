# Sahte CLI

Sağlayıcıları yerel JSONL senaryolarıyla taklit eder; ağ veya gerçek sağlayıcı kullanmaz. `senaryolar/` örnekleri **sentetiktir**, gerçek sağlayıcı kaydı değildir.

```sh
SAHTE_SENARYO="$PWD/senaryolar/codex-basit.jsonl" ./bin/codex exec --json -
# veya: node bin/sahte.mjs codex exec --json -
```

Senaryo yolu çalışma dizinine göre veya mutlak verilebilir. Her JSONL satırı sırasıyla işlenir:

- `stdout` / `stderr`: `veri` metnini ve satır sonunu yazar; isteğe bağlı `gecikmeMs` önce bekler.
- `stdinOku`: stdin'i EOF'a kadar okur; `SAHTE_STDIN_DOSYASI` varsa ham içeriği oraya yazar.
- `bekle`: `ms` milisaniye bekler.
- `dosyaYaz`: `yol` ile çalışma dizinine göre belirtilen dosyaya `icerik` yazar.
- `cikis`: `kod` ile çıkar. `sinyalBekle`, SIGTERM bekler; isteğe bağlı tek `sinyalCikis` satırının `kod` değeriyle çıkar (yoksa 0). Bu kural senaryonun herhangi bir yerinde bulunabilir.

`SAHTE_ARGV_DOSYASI` sağlayıcı adından sonraki argümanları JSON dizisi olarak; `SAHTE_ENV_DOSYASI` yalnız ortam değişkenlerinin adlarını JSON dizisi olarak yazar. Gözlem dosyası yolları ortam değişkenleriyle verilir. Boş, bozuk veya geçersiz senaryo stderr'e açıklama yazıp 70 koduyla çıkar.

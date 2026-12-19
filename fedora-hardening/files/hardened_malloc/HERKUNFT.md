# hardened_malloc (GrapheneOS) – unveränderte Quelle

* Herkunft: https://github.com/GrapheneOS/hardened_malloc
* Stand: Tag `2026121600`, Commit `d84693b1e0cf48f1308d672da9824205a967d97b`
* Lizenz: MIT (siehe `LICENSE`)
* Weggelassen: `test/`, `androidtest/`, `Android.bp`, `calculate-waste`, `KERNEL_FEATURE_WISHLIST.md`, `.clang-tidy`

Gebaut wird auf dem Server (`fedora-hardening/scripts/hardened-malloc.sh`) bzw. in einer Bau-Stufe der
Container-Images, immer mit `CONFIG_NATIVE=false` (läuft auch nach einer Verschiebung der VM auf einen Host
mit anderer CPU). Neue Version übernehmen: Verzeichnis durch den neuen Stand ersetzen, `VERSION` anpassen.
Server bauen die Bibliothek neu, sobald sich `VERSION` ändert.

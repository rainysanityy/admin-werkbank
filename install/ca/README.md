# Mitgelieferte CA-Zertifikate

`bw-pki-pca3.pem` – öffentliche CA-Kette der PKI der Bundeswehr (PCA3), mit der das
Keycloak des Service-Portals (`servicerequest.sanakbw.zsan`) signiert ist:

| Zertifikat | Aussteller | gültig bis | SHA-256-Fingerabdruck |
|---|---|---|---|
| Bw-PCA3-RCA-2023-1-R1 (Wurzel) | selbst | 2035-08-15 | `E6:CA:F9:A6:ED:7E:DA:21:62:60:01:4B:2A:B0:12:9D:11:03:5D:62:B8:09:60:7B:11:BF:9C:E5:1E:6A:57:03` |
| Bw-PCA3-IMCA-2023-1-R1-VN5 | RCA | 2029-08-15 | `FC:47:B4:C1:7E:9E:FA:BC:88:D2:C3:FF:A4:23:E3:B0:4A:F9:1D:8F:C3:AD:AE:63:37:34:B5:94:AA:E2:8C:E1` |
| Bw-PCA3-Global-ISCA-2023-1-R1-VN3 | IMCA | 2028-08-18 | `53:A9:2E:1B:5A:BF:CC:35:5E:B9:8F:5E:A7:38:7F:48:1A:6F:C7:DE:C1:56:87:5C:64:2D:3A:35:24:73:B1:B9` |

`install/werkbank-install.sh` legt die Datei bei jedem Lauf (auch `--update`) als
`/etc/pki/ca-trust/source/anchors/werkbank-bw-pki-pca3.pem` in den Vertrauensspeicher des
Hosts. Von dort übernehmen sie das Backend (`NODE_EXTRA_CA_CERTS` über `CA_BUNDLE`),
`install/keycloak-setup.sh`, curl, dnf und git. Abschalten: `BW_PKI_CA=0` in der
Installationskonfiguration. Eine eigene CA (z. B. die der TLS-Inspektion des Proxys) kommt
zusätzlich über `CA_FILE`.

Nur CA-Zertifikate, keine Serverzertifikate oder Schlüssel. Fingerabdrücke prüfen:

    openssl crl2pkcs7 -nocrl -certfile install/ca/bw-pki-pca3.pem | openssl pkcs7 -print_certs -noout
    awk '/BEGIN/{n++} {print > "/tmp/bwca" n ".pem"}' install/ca/bw-pki-pca3.pem
    for f in /tmp/bwca*.pem; do openssl x509 -in "$f" -noout -subject -fingerprint -sha256; done

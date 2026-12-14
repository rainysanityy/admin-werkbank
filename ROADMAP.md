# Roadmap

## Nach dem MVP
- ~~SSH-Terminal im Browser~~ – umgesetzt (Gateway `sshgw`, Schlüssel aus dem Tresor, Aufzeichnung). Offen: kurzlebige SSH-Zertifikate aus OpenBao (SSH-Engine) statt fester Schlüssel.
- ~~Wartungsfenster~~ und ~~Patch-Stand je Server~~ – umgesetzt. Offen: Updates gezielt aus der Werkbank anstoßen.
- Benachrichtigungen bei Ausfall zusätzlich per E-Mail oder Matrix/Teams-Webhook (in der Werkbank gibt es die Glocke).
- Weitere Rollen innerhalb der Werkbank (z. B. nur lesen), Freigabe einzelner Tresor-Einträge an Gruppen. (UHD-Rolle für das Lager gibt es seit 0.2.)
- Weitere Werkzeuge nach Bedarf (DNS-Abfrage, Port-Prüfung, Base64/JWT-Decoder).

# Roadmap

## Nach dem MVP
- **SSH-Terminal im Browser** (Eigenbau): xterm.js im Frontend, eigener Gateway-Container mit eigenem Netz,
  Schlüssel aus dem Tresor bzw. kurzlebige SSH-Zertifikate aus OpenBao (SSH-Engine), erneute 2FA-Bestätigung
  vor jeder Sitzung, Sitzungsaufzeichnung, Zugriff nur auf dokumentierte Hosts.
- Benachrichtigungen bei Ausfall (E-Mail, Matrix/Teams-Webhook) mit Wartungsfenstern.
- Weitere Rollen innerhalb der Werkbank (z. B. nur lesen), Freigabe einzelner Tresor-Einträge an Gruppen. (UHD-Rolle für das Lager gibt es seit 0.2.)
- Weitere Werkzeuge nach Bedarf (DNS-Abfrage, Port-Prüfung, Base64/JWT-Decoder).

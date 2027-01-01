# Bastion-Cluster: Werkbank auf zwei Knoten

Zwei Werkbank-Server (knoten1, knoten2) sichern sich gegenseitig ab. Fällt einer aus, übernimmt der andere in etwa
30–60 Sekunden, ohne dass jemand eingreifen muss. Ein dritter, kleiner Server (Zeuge) gibt bei der Abstimmung die
entscheidende Stimme; es darf die Zeugen-VM des Keycloak-Clusters sein.

```
            Admins (Browser)  ──►  gemeinsame Adresse HA_VIP  (DNS: WERKBANK_HOSTNAME)
                                        │ keepalived
                     ┌──────────────────┴──────────────────┐
              knoten1 (aktiv)                        knoten2 (bereit)
   Werkbank-Container (Podman)                 nur OpenBao läuft (bereit)
   PostgreSQL/Patroni  Leader  ───synchron──►  PostgreSQL/Patroni  Kopie
   OpenBao aktiv  ◄──────── Weiterleitung ───  OpenBao bereit
   etcd  ◄──────────────────────┬────────────►  etcd
                          Zeuge: nur etcd (Ports 2479/2480)
```

| Baustein | Aufgabe |
|---|---|
| etcd (3 Stimmen) | entscheidet, welcher Knoten Leader ist; ohne Mehrheit schreibt niemand (kein „Split Brain“) |
| Patroni + PostgreSQL (Paket der Distribution, mindestens 17: auf AlmaLinux 10 `postgresql18-server`, da 16 Standard ist und die Dumps aus 17 kommen; Pfad als `PGBIN` in cluster.env) | Datenbank der Werkbank und von OpenBao, synchrone Kopie auf dem Partner |
| Wächter (`werkbank-ha-waechter`) | startet die Werkbank-Container nur auf dem Leader, stoppt sie auf der Kopie |
| keepalived | legt `HA_VIP` auf den Knoten, dessen Werkbank antwortet |
| OpenBao | auf beiden Knoten, Speicher = Cluster-Datenbank (aktiv/bereit). **Nach jedem Neustart auf jedem Knoten entsperren.** |
| Zertifikats-Spiegel | hochgeladenes TLS-Zertifikat liegt verschlüsselt auch in der Datenbank, der Partner übernimmt es |

Bei einer Umschaltung brechen offene Web-SSH- und RDP-Sitzungen ab (neu verbinden). Anmeldungen bleiben gültig.
Die Anmeldung selbst hängt am Keycloak – für volle Ausfallsicherheit den zentralen Keycloak-Cluster (Repo keycloak) nutzen.

## Voraussetzungen

- Drei Server mit AlmaLinux 10 (Fedora 45 geht übergangsweise), feste IPv4-Adressen. knoten1/knoten2 je 4 vCPU, 8 GB RAM, 40 GB System- und 100 GB Datenplatte, Zeuge 1–2 vCPU, 2 GB RAM, 20 GB (32 GB bei getrennten Partitionen) (Herleitung: Betriebskonzept, *Kapazität und Performance*). etcd kommt auf AlmaLinux aus dem offiziellen GitHub-Release (v3.6.18, SHA-256 fest im Skript), weil EPEL 10 es nicht hat. knoten1 und knoten2 im **selben Netz** wie `HA_VIP` (VRRP).
- Eine freie Adresse `HA_VIP` in diesem Netz, VRRP-ID `HA_VRRP_ID` (Standard 61) dort nicht belegt.
- Zwischen den drei Servern offen (die Skripte setzen die Firewall auf den Servern selbst):
  2479/2480 (etcd), zwischen den Knoten 5432 (PostgreSQL), 8008 (Patroni), 8200/8201 (OpenBao), VRRP (IP-Protokoll 112).
- Zwei Netzwerkkarten: nur **eine** Standardroute (Dienstnetz). Die zweite Karte ohne Gateway:
  `sudo nmcli con mod <verbindung> ipv4.never-default yes && sudo nmcli con up <verbindung>`

## Aufbau

**1. knoten1** – wie eine normale Installation, zusätzlich der Abschnitt „Bastion-Cluster“ in der Konfiguration:

```
cp install/install.conf.example /root/werkbank-install.conf
vi /root/werkbank-install.conf     # wie bisher + HA_ROLLE=knoten1, HA_KNOTEN1_IP, HA_KNOTEN2_IP, HA_ZEUGE_IP, HA_VIP
sudo ./install/werkbank-install.sh /root/werkbank-install.conf
```

Am Ende meldet das Skript „Noch keine Leader-Datenbank“ – richtig so, es fehlt die zweite Stimme.

**2. Zeuge**

```
sudo werkbank-ha paket zeuge                       # auf knoten1 → /root/werkbank-ha-zeuge.tar.gz
scp /root/werkbank-ha-zeuge.tar.gz <admin>@<zeuge>:/tmp/
```

Auf dem Zeugen (Clone oder Paket der Werkbank, Konfiguration nur mit den HA-Zeilen):

```
cat > /root/werkbank-ha.conf <<'EOF'
HA_ROLLE=zeuge
HA_KNOTEN1_IP=…
HA_KNOTEN2_IP=…
HA_ZEUGE_IP=…
PROXY_URL=…            # falls dnf einen Proxy braucht
EOF
sudo ./ha/werkbank-ha.sh /root/werkbank-ha.conf --paket /tmp/werkbank-ha-zeuge.tar.gz
```

Danach legt Patroni auf knoten1 die Datenbank an, der Wächter startet die Werkbank (`sudo werkbank-ha status`).

**3. Daten der bisherigen Werkbank übernehmen** (optional, einmalig):

```
sudo ./ha/umzug-export.sh                          # auf der BISHERIGEN Werkbank – hält sie an
scp /root/werkbank-umzug-*.tar <admin>@<knoten1>:/tmp/
sudo werkbank-ha umzug-import /tmp/werkbank-umzug-….tar   # auf knoten1
sudo werkbank-ha entsperren                        # OpenBao mit den bisherigen Schlüsselteilen (3 von 5)
```

Übernommen werden Datenbank, Vault-Schlüssel, OpenBao (Daten und Schlüsselteile bleiben gleich), Protokoll-Schlüssel,
Gateway-Tokens, Keycloak-Dienstkonto und das hochgeladene Zertifikat. Danach den DNS-Namen auf `HA_VIP` umstellen.
Ohne Umzug: OpenBao auf der Vault-Seite einrichten wie bei einer neuen Werkbank.

**4. knoten2**

```
sudo werkbank-ha paket knoten2                     # auf knoten1 (enthält ALLE Schlüssel der Werkbank)
scp /root/werkbank-ha-knoten2.tar.gz <admin>@<knoten2>:/tmp/
```

Auf knoten2 dieselbe Konfiguration wie auf knoten1, aber `HA_ROLLE=knoten2` und `HA_PAKET=/tmp/werkbank-ha-knoten2.tar.gz`:

```
sudo ./install/werkbank-install.sh /root/werkbank-install.conf
sudo werkbank-ha entsperren
shred -u /tmp/werkbank-ha-knoten2.tar.gz           # und auf knoten1 /root/werkbank-ha-knoten2.tar.gz
```

Wird OpenBao später über die Vault-Seite neu eingerichtet, das Paket für knoten2 neu erstellen und dort `--update` ausführen.

## Betrieb

| Befehl | Wirkung |
|---|---|
| `sudo werkbank-ha status` | Mehrheit, Leader/Kopie, Werkbank, OpenBao, wo die VIP liegt |
| `sudo werkbank-ha umschalten` | geplant auf den anderen Knoten wechseln (ohne Datenverlust) |
| `sudo werkbank-ha wartung-start` / `wartung-ende` | Knoten für Updates/Neustart freiräumen und wieder aufnehmen |
| `sudo werkbank-ha entsperren` | OpenBao dieses Knotens entsperren – nach **jedem** Neustart, auf **beiden** Knoten |

Updates einer neuen Werkbank-Version: erst auf der Kopie `werkbank-install.sh … --update`, dann `werkbank-ha umschalten`,
dann auf dem anderen Knoten `--update`. Die Datenbank-Migrationen laufen beim Start auf dem Leader.

Fällt der Zeuge aus, läuft alles weiter (2 von 3 Stimmen); fällt danach noch ein Knoten aus, steht die Werkbank,
bis wieder zwei Stimmen da sind. Fallen beide Knoten aus, startet sie nach dem Hochfahren von selbst wieder
(OpenBao entsperren).

# =============================================================================
#  OpenBao – Schlüsselverwaltung für den Tresor der Admin-Werkbank
#  Nur im internen Netz "vault" erreichbar (ausschließlich Backend), nur TLS 1.3.
#  Kein Web-UI, keine Telemetrie. Speicher: integriertes Raft (Volume).
# =============================================================================
ui            = false
log_level     = "info"
log_format    = "json"
api_addr      = "https://openbao:8200"
cluster_addr  = "https://openbao:8201"
default_lease_ttl = "1h"
max_lease_ttl     = "4h"

storage "raft" {
  path    = "/openbao/file"
  node_id = "werkbank-bao-1"
}

listener "tcp" {
  address            = "0.0.0.0:8200"
  cluster_address    = "0.0.0.0:8201"
  tls_cert_file      = "/run/secrets/openbao_tls_crt"
  tls_key_file       = "/run/secrets/openbao_tls_key"
  tls_min_version    = "tls13"
  # Kein Durchreichen von X-Forwarded-For; keine unauthentifizierten Metriken
  telemetry {
    unauthenticated_metrics_access = false
  }
}

# Audit-Log deklarativ (über die API ist das Anlegen von Audit-Geräten in OpenBao gesperrt).
# Werte von Geheimnissen stehen nur als HMAC im Log.
audit "file" "werkbank-audit" {
  description = "Audit-Log der Admin-Werkbank"
  options {
    file_path = "/openbao/logs/audit.log"
    mode      = "0600"
  }
}

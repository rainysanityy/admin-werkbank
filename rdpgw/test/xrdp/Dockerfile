# Nur für Tests (CI): kleiner RDP-Server (xrdp) mit Testbenutzer – Ziel für die Ende-zu-Ende-Tests von rdpgw + guacd.
FROM ubuntu:24.04
RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends xrdp xorgxrdp xterm openbox dbus-x11 ssl-cert openssl \
 && rm -rf /var/lib/apt/lists/*
RUN useradd -m -s /bin/bash wbtest && echo 'wbtest:Test-Kennwort-123' | chpasswd \
 && printf 'xterm -geometry 100x30+50+50 -e "echo WERKBANK_RDP_OK; bash" &\nexec openbox\n' > /home/wbtest/.xsession && chown wbtest /home/wbtest/.xsession \
 && adduser xrdp ssl-cert
CMD ["bash", "-c", "rm -f /var/run/xrdp/*.pid; xrdp-sesman && exec xrdp --nodaemon"]

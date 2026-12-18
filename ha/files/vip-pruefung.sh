#!/usr/bin/env bash
# keepalived (als keepalived_script): gemeinsame Adresse nur auf dem Knoten mit der Leader-Datenbank,
# auf dem der Proxy der Werkbank antwortet (Wächter hat die Anwendung gestartet).
# /run/werkbank-ha/rolle schreibt der Wächter (werkbank-ha waechter) alle 5 s.
r=/run/werkbank-ha/rolle
[[ -r "$r" ]] || exit 1
# veraltet (Wächter hängt) → keine Adresse
(( $(date +%s) - $(stat -c %Y "$r") < 30 )) || exit 1
[[ "$(cat "$r")" == "leader-bereit" ]]

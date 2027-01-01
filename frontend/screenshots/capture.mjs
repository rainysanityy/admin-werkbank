#!/usr/bin/env node
/**
 * Bilder für Handbuch und README aus dem Demo-Modus der Werkbank.
 *
 *   cd frontend && npm run build:demo
 *   npx vite preview --outDir dist-demo --port 5176 &   # läuft im Hintergrund weiter
 *   node screenshots/capture.mjs http://localhost:5176 /tmp/bilder
 *   ONLY=24-,168- node screenshots/capture.mjs http://localhost:5176 ../docs/screenshots   # nur Bilder, deren Dateiname so beginnt
 *
 * Braucht Playwright mit Chromium (npm i --no-save playwright && npx playwright install chromium).
 * Alle Bilder zeigen denselben erfundenen Tag (Mittwoch, 16.12.2026, 10:12 Uhr), deutsche
 * Datumsfelder und 1440 × 960 Punkte in doppelter Auflösung. Jedes Bild beginnt mit frisch
 * geladener Demo, damit Eingaben eines Bildes das nächste nicht verändern. Der Browser ruft die
 * Demo unter https://werkbank.example.local auf (umgeleitet auf die Adresse oben), damit Bilder
 * mit eingesetzter Werkbank-Adresse keinen lokalen Port zeigen. Sätze, die es nur in der Demo
 * gibt („Demo: …“), werden vor der Aufnahme ausgeblendet. Dunkles Design, Handy und Tablet nur
 * dort, wo ein Bild genau das zeigen soll.
 */
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

const BASE = (process.argv[2] ?? 'http://localhost:5176').replace(/\/$/, '');
const ORIGIN = 'https://werkbank.example.local';
const OUT = process.argv[3] ?? '../docs/screenshots';
const ONLY = (process.env.ONLY ?? '').split(',').map((x) => x.trim()).filter(Boolean);
const wanted = (name) => !ONLY.length || ONLY.some((p) => name.startsWith(p));
const NOW = new Date('2026-12-16T10:12:00+01:00');
/** Einstellung des Designs, wie die Werkbank sie im Browser ablegt (ThemeProvider) */
const THEME_KEY = 'srp.theme.v1';

/** Bildliste: name, Pfad, Optionen (as: uhd|lead|extern, flags, dark, mobile, touch, w, h, full, el: nur dieses Element), Schritte */
const SHOTS = [];
function shot(name, path, a, b) {
  const [opts, act] = typeof a === 'function' ? [{}, a] : [a ?? {}, b];
  SHOTS.push({ name, path, ...opts, act });
}

// ---------------------------------------------------------------- kleine Helfer für die Schritte
const pause = (p, ms = 350) => p.waitForTimeout(ms);
/** Knopf, Reiter oder Link mit diesem Namen anklicken */
async function click(p, name, o = {}) {
  const exact = o.exact ?? false;
  for (const role of ['button', 'tab', 'link', 'menuitem', 'menuitemradio', 'radio', 'checkbox']) {
    const l = p.getByRole(role, { name, exact });
    if (await l.count()) { await l.nth(o.nth ?? 0).click(); await pause(p, o.wait ?? 350); return; }
  }
  await p.getByText(name, { exact }).nth(o.nth ?? 0).click(); await pause(p, o.wait ?? 350);
}
const dialog = (p) => p.getByRole('dialog').last();
/** Feld im offenen Dialog (oder auf der Seite) über seine Beschriftung füllen */
async function fill(p, label, value, o = {}) {
  const scope = (await p.getByRole('dialog').count()) ? dialog(p) : p;
  await scope.getByLabel(label, { exact: o.exact ?? false }).nth(o.nth ?? 0).fill(value);
}
async function choose(p, label, option, o = {}) {
  const scope = (await p.getByRole('dialog').count()) ? dialog(p) : p;
  await scope.getByLabel(label, { exact: o.exact ?? false }).nth(o.nth ?? 0).selectOption({ label: option });
  await pause(p, 250);
}
/** Seite so weit rollen, dass dieser Text oben steht */
async function scrollTo(p, text, offset = 90) {
  await p.getByText(text, { exact: false }).first().evaluate((e, off) => {
    const y = e.getBoundingClientRect().top + window.scrollY - off;
    window.scrollTo(0, Math.max(0, y));
    for (let x = e.parentElement; x; x = x.parentElement) if (x.scrollHeight > x.clientHeight + 40 && getComputedStyle(x).overflowY !== 'visible') { x.scrollTop += e.getBoundingClientRect().top - x.getBoundingClientRect().top - off; break; }
  }, offset);
  await pause(p, 300);
}

/** Seite so weit rollen, dass dieses Element oben steht */
async function scrollToEl(p, locator, offset = 90) {
  await locator.first().evaluate((e, off) => window.scrollTo(0, Math.max(0, e.getBoundingClientRect().top + window.scrollY - off)), offset);
  await pause(p, 300);
}
/** Knopf mit diesem Namen in dem Kasten anklicken, der den Text enthält (z. B. „Verbinden“ bei srv-db01) */
async function clickIn(p, boxText, buttonName, wait = 400) {
  const h = await p.evaluateHandle(([t, b]) => {
    const name = (x) => (x.innerText || '').replace(/\s+/g, ' ').trim();
    let best = null; let depth = Infinity;
    for (const x of document.querySelectorAll('button, a')) {
      if (name(x) !== b && (x.getAttribute('aria-label') || '') !== b) continue;
      for (let a = x.parentElement, d = 0; a && d < 7; a = a.parentElement, d++) if ((a.innerText || '').includes(t)) { if (d < depth) { depth = d; best = x; } break; }
    }
    return best;
  }, [boxText, buttonName]);
  await h.asElement().click();
  await pause(p, wait);
}
/** Warten, bis die Meldung unten (Toast) wieder verschwunden ist */
/** Die nächste Rückfrage des Browsers („Wirklich …?“) mit OK beantworten */
const confirmNext = (p) => p.once('dialog', (d) => void d.accept());
const toastGone = (p, text) => p.getByText(text).first().waitFor({ state: 'hidden', timeout: 8000 }).catch(() => {});
const tlTop = (p) => scrollToEl(p, p.getByRole('button', { name: 'Woche', exact: true }), 100);

// ================================================================ Rollen, Oberfläche, Start
shot('36-uhd-ansicht', '/lager', { as: 'uhd' });
shot('75-abteilungsleiter-uptime-lesen', '/uptime', { as: 'lead' }, async (p) => { await click(p, /Service-Portal/); });
shot('02-uptime-dunkel', '/uptime', { dark: true });
shot('78-suche', '/', async (p) => { await p.keyboard.press('Control+k'); await pause(p); await p.keyboard.type('srv-db', { delay: 30 }); await pause(p, 500); });
shot('38-startseite', '/');
shot('100-startseite-anpassen', '/', async (p) => { await click(p, 'Startseite anpassen'); });
shot('211-startseite-abteilungsleitung', '/', { as: 'lead' });
shot('70-abteilungsleiter-start', '/', { as: 'lead' }); // dasselbe Bild für die README
shot('212-startseite-uhd', '/', { as: 'uhd' }, async (p) => { await scrollTo(p, 'Ungelesene Benachrichtigungen', 150); });
shot('41-glocke', '/', async (p) => { await click(p, /Benachrichtigungen, \d+ ungelesen/); });

// ================================================================ Aufgaben
shot('55-aufgaben-board', '/aufgaben');
shot('171-kanban-bahnen', '/aufgaben', async (p) => { await choose(p, 'Bahnen (Swimlanes)', 'Bahnen nach Zuständigen'); await scrollTo(p, 'Spalten anpassen', 110); });
shot('173-kanban-wip-eingeklappt', '/aufgaben', async (p) => {
  await click(p, 'Spalten anpassen');
  await dialog(p).getByLabel(/WIP-Limit/).first().fill('5');
  await click(p, 'Speichern');
  await click(p, 'Spalte „Erledigt“ einklappen');
  await toastGone(p, 'Spalten gespeichert');
  await scrollTo(p, 'Spalten anpassen', 110);
});
shot('59-aufgaben-liste', '/aufgaben/liste');
shot('174-zeitstrahl-monat', '/aufgaben/zeitstrahl', async (p) => { await tlTop(p); });
shot('175-zeitstrahl-ziehen', '/aufgaben/zeitstrahl', async (p) => {
  await tlTop(p);
  // Balken greifen und halten: das Bild zeigt den Zeitraum über dem Balken
  const bar = p.locator('.tl-task-bar.prio-normal:not(.narrow) .tl-bar-btn').first();
  const b = await bar.boundingBox();
  await p.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await p.mouse.down();
  await p.mouse.move(b.x + b.width / 2 + 40, b.y + b.height / 2, { steps: 6 });
  await p.mouse.move(b.x + b.width / 2 + 96, b.y + b.height / 2, { steps: 6 });
});
shot('176-zeitstrahl-quartal', '/aufgaben/zeitstrahl', async (p) => { await click(p, 'Quartal', { exact: true }); await tlTop(p); });
shot('177-projekt-anlegen', '/aufgaben/zeitstrahl', async (p) => {
  await click(p, 'Neues Projekt');
  await fill(p, 'Name', 'Umzug Serverraum');
  await fill(p, 'Start', '2027-01-11');
  await fill(p, 'Ende', '2027-02-19');
  await fill(p, 'Beschreibung', 'Racks 3 und 4 ziehen in den neuen Serverraum um. Ansprechpartner: Liegenschaften.');
});
shot('178-aufgabe-projekt', '/aufgaben', async (p) => { await click(p, /^#103 /); });
shot('179-kanban-bahnen-projekt', '/aufgaben', async (p) => { await choose(p, 'Bahnen (Swimlanes)', 'Bahnen nach Projekt'); await scrollTo(p, 'Spalten anpassen', 110); });
shot('180-zeitstrahl-dunkel', '/aufgaben/zeitstrahl', { dark: true }, async (p) => { await tlTop(p); });
shot('172-kanban-spalten', '/aufgaben', async (p) => { await click(p, 'Spalten anpassen'); });
shot('58-aufgabe-anlegen', '/aufgaben', async (p) => {
  await click(p, 'Neue Aufgabe');
  await fill(p, /Was ist zu tun/, 'Firewall-Regel für das DMZ-Netz (VLAN 50) anpassen');
  await dialog(p).getByLabel('Person hinzufügen').selectOption({ label: 'Lara Muster' });
  await fill(p, /Fällig/, '2026-12-18');
  await choose(p, 'Priorität', 'Hoch');
  await fill(p, 'Beschreibung', 'Port 443 von der DMZ zum Reverse Proxy freigeben, alte Regel 4711 entfernen.');
  await fill(p, 'Checkliste', 'Change beantragen\nRegel anlegen\nTest mit curl von srv-web02');
});
shot('204-aufgaben-wiederkehrend', '/aufgaben/wiederkehrend');
shot('205-wiederkehrend-dialog', '/aufgaben/wiederkehrend', async (p) => { await click(p, 'Neue wiederkehrende Aufgabe'); await click(p, 'Patchday', { exact: true }); });
shot('206-aufgaben-wiederkehrend-karte', '/aufgaben', async (p) => { await scrollTo(p, 'Spalten anpassen', 110); });
shot('57-aufgabe-detail', '/aufgaben', async (p) => {
  await click(p, /^#101 /);
  const box = p.getByRole('checkbox', { name: 'Änderungen zeigen' });
  if (!(await box.isChecked())) await box.check();
});
shot('247-aufgabe-mehrere-zustaendige', '/aufgaben', async (p) => {
  await click(p, /^#108 /);
  const box = p.getByRole('checkbox', { name: 'Änderungen zeigen' });
  if (!(await box.isChecked())) await box.check();
  await dialog(p).getByLabel('Person hinzufügen').selectOption({ label: 'Tim Beispiel' });
  await pause(p, 500);
});
shot('60-startseite-aufgaben', '/', async (p) => { await scrollTo(p, 'Meine Aufgaben', 120); });
shot('216-aufgabe-mehrere-server', '/aufgaben', async (p) => { await click(p, /^#103 /); await scrollTo(p, 'Server', 300); });
shot('217-aufgabe-anlegen-mehrere-server', '/aufgaben', async (p) => {
  await click(p, 'Neue Aufgabe');
  await fill(p, /Was ist zu tun/, 'Patchday Januar: Datenbankserver');
  await click(p, /Server, Monitore, Schlagworte, Ticket/);
  await dialog(p).getByLabel('Server hinzufügen').selectOption({ index: 1 });
  await pause(p);
  await dialog(p).getByLabel('Server hinzufügen').selectOption({ index: 1 });
  await pause(p);
  await dialog(p).getByLabel('Monitor hinzufügen').selectOption({ index: 1 });
  await scrollTo(p, 'Ticket im Service-Portal', 420);
});
shot('56-aufgaben-board-dunkel', '/aufgaben', { dark: true });
shot('61-mobil-aufgaben', '/aufgaben', { mobile: true }, async (p) => { await scrollToEl(p, p.getByLabel('Bahnen (Swimlanes)'), 80); });
shot('248-aufgaben-anwesenheit', '/aufgaben', async (p) => { await click(p, 'Anwesenheit einblenden'); await pause(p, 600); });
shot('249-zeitstrahl-anwesenheit', '/aufgaben/zeitstrahl', async (p) => { await click(p, 'Anwesenheit einblenden'); await pause(p, 600); await scrollToEl(p, p.getByRole('button', { name: 'Anwesenheit ausblenden' }), 100); });

// ================================================================ Uptime
shot('01-uptime-hell', '/uptime');
shot('04-monitor-anlegen', '/uptime', async (p) => {
  await click(p, 'Monitor hinzufügen');
  await p.fill('#m-name', 'Mailserver IMAP');
  await p.fill('#m-group', 'Netzwerk');
  await p.fill('#m-target', 'https://mail.example.local/health');
});
shot('03-monitor-detail', '/monitore/m1');
shot('79-wartungsfenster', '/uptime/wartung');
shot('80-wartung-planen', '/uptime/wartung', async (p) => {
  await click(p, 'Wartung planen');
  await p.fill('#w-title', 'Patchday Dezember');
  await p.fill('#w-start', '2026-12-16T18:00');
  await p.fill('#w-end', '2026-12-16T20:00');
  await p.fill('#w-desc', 'Sicherheitsupdates und Neustart. Das Intranet ist kurz nicht erreichbar.');
});
shot('49-monitor-oeffentlich', '/monitore/m4', async (p) => { await click(p, 'Bearbeiten'); await scrollTo(p, 'Öffentliche Statusseite', 420); });
shot('50-statusseite', '/status');

// ================================================================ Server & IPs
shot('05-server-liste', '/inventar');
shot('06-server-anlegen', '/inventar', async (p) => {
  await click(p, 'Server hinzufügen');
  await p.fill('#h-name', 'srv-app01');
  await p.fill('#h-ip', '10.20.30.17');
  await p.fill('#h-os', 'Fedora Server 43');
  await p.fill('#h-loc', 'RZ 1, Rack B4');
  await p.fill('#h-resp', 'M. Beispiel');
  await p.fill('#h-purpose', 'Anwendungsserver für das Fachverfahren');
  await p.fill('#h-tags', 'docker, fachverfahren');
});
shot('125-server-steckbrief', '/inventar/server/h1');
shot('126-steckbrief-patch-faellig', '/inventar/server/h6');
shot('07-netze', '/inventar/netze');
shot('08-netz-detail', '/inventar/netze/s2');

// ================================================================ Remote Access: SSH
/** Von der SSH-Startseite ins Terminal eines Servers; die Demo spielt dort von selbst einige Befehle ab */
async function sshOpen(p, host = 'srv-db01', wait = 5200) {
  await clickIn(p, host, 'Verbinden');
  await p.locator('dialog[open] button.btn.filled').click();
  await pause(p, wait);
  await toastGone(p, 'Verbindung wird aufgebaut');
}
async function snippets(p, search) {
  await click(p, /Schnellbefehle \(/);
  if (search) { await p.getByPlaceholder(/Befehl suchen/).fill(search); await pause(p, 400); }
}
shot('152-vault-zurueck', '/vault?zurueck=/ssh', { flags: 'gesperrt' });
shot('97-ssh-start', '/ssh');
shot('85-ssh-verbinden', '/ssh', async (p) => { await clickIn(p, 'srv-db01', 'Verbinden'); });
shot('87-ssh-hostkey', '/ssh', async (p) => {
  // Die Demo fragt nach dem Fingerabdruck, wenn dieser Merker gesetzt ist
  await p.evaluate(() => sessionStorage.setItem('wb-demo-hostkey', '1'));
  await clickIn(p, 'srv-db01', 'Verbinden'); await p.locator('dialog[open] button.btn.filled').click(); await pause(p, 1800);
});
shot('86-ssh-terminal', '/ssh', async (p) => { await sshOpen(p); });
shot('148-ssh-schnellbefehle-seitenleiste', '/ssh', async (p) => { await sshOpen(p); await snippets(p, 'Patch'); });
shot('145-ssh-schnellbefehle-verwalten', '/ssh/schnellbefehle', async (p) => { await p.getByRole('searchbox').first().fill('Patch'); });
shot('150-ssh-schnellbefehl-platzhalter', '/ssh', async (p) => {
  await sshOpen(p); await snippets(p, 'Logs eines Dienstes');
  await click(p, /^Logs eines Dienstes (?!zur Kette|bearbeiten)/);
  await p.locator('dialog[open] input').first().fill('nginx');
});
shot('147-ssh-agent-installieren', '/ssh', async (p) => { await sshOpen(p); await snippets(p, 'Patch-Agent installieren'); await click(p, /^Patch-Agent installieren (?!zur Kette|bearbeiten)/); });
shot('146-ssh-schnellbefehl-mitgeliefert', '/ssh/schnellbefehle', async (p) => { await click(p, 'Patch-Agent installieren bearbeiten'); });
shot('149-ssh-mitgelieferte-befehle', '/ssh/schnellbefehle', async (p) => { await scrollToEl(p, p.getByRole('heading', { name: 'Mitgeliefert' }), 100); });
shot('151-ssh-zertifikat-vertrauen', '/ssh', async (p) => { await sshOpen(p); await snippets(p, 'Werkbank-Zertifikat'); await click(p, /^Werkbank-Zertifikat vertrauen (?!zur Kette|bearbeiten)/); });
async function multiPick(p, snippet, hosts = ['srv-backup01', 'srv-db01', 'srv-portal01', 'srv-test01', 'srv-web02', 'srv-werkbank01']) {
  for (const h of hosts) await p.getByRole('checkbox', { name: new RegExp(h) }).check();
  await p.locator('main select').first().selectOption({ label: snippet });
  await pause(p, 300);
}
shot('129-ssh-mehrere-auswahl', '/ssh/mehrere', async (p) => { await multiPick(p, 'Plattenplatz'); });
shot('130-ssh-mehrere-bestaetigen', '/ssh/mehrere', async (p) => { await multiPick(p, 'Plattenplatz'); await click(p, /Auf 6 Servern ausführen/); });
shot('131-ssh-mehrere-ausgaben', '/ssh/mehrere', async (p) => { await multiPick(p, 'Plattenplatz'); await click(p, /Auf 6 Servern ausführen/); await p.locator('dialog[open] button.btn.filled').click(); await pause(p, 6000); });
shot('132-ssh-mehrere-riskant', '/ssh/mehrere', async (p) => { await multiPick(p, 'Neustart ⚠', ['srv-portal01', 'srv-werkbank01']); await click(p, /Auf 2 Servern ausführen/); });

// ================================================================ Remote Access: RDP
shot('113-rdp-start', '/rdp');
shot('121-rdp-anordnen', '/rdp', async (p) => { await click(p, 'Anordnen'); });
shot('114-rdp-zertifikat', '/rdp', async (p) => { await clickIn(p, 'dc02', 'Verbinden'); });
shot('115-rdp-verbinden', '/rdp', async (p) => { await clickIn(p, 'srv-file01', 'Verbinden'); });
shot('116-rdp-sitzung', '/rdp', async (p) => { await clickIn(p, 'srv-file01', 'Verbinden'); await p.locator('dialog[open] button.btn.filled').click(); await pause(p, 3000); await toastGone(p, 'Verbindung wird aufgebaut'); });
shot('117-rdp-zwischenablage', '/rdp', async (p) => {
  await clickIn(p, 'srv-file01', 'Verbinden'); await p.locator('dialog[open] button.btn.filled').click(); await pause(p, 3000);
  await toastGone(p, 'Verbindung wird aufgebaut');
  await click(p, /Zwischenablage/);
  await p.locator('dialog[open] textarea').last().fill('Get-Service W32Time | Restart-Service');
});
shot('120-server-remotedesktop', '/inventar', async (p) => { await p.getByText('dc01', { exact: true }).first().click(); await pause(p, 500); });

// ================================================================ Vault
const vaultEntry = (p, name) => p.getByRole('button', { name: new RegExp(`^${name}`) }).first().click().then(() => pause(p, 500));
shot('09-tresor', '/vault');
shot('10-tresor-dunkel', '/vault', { dark: true });
shot('25-tresor-code-einrichten', '/vault', { flags: 'einrichten' }, async (p) => { await click(p, 'Einrichten', { exact: true, wait: 700 }); });
shot('24-tresor-gesperrt', '/vault', { flags: 'gesperrt' });
shot('26-tresor-totp-zugaenge', '/vault', { flags: 'gesperrt' }, async (p) => {
  await p.locator('main input').first().fill('123456');
  await click(p, 'Entsperren');
  await click(p, 'TOTP-Zugänge');
});
shot('168-openbao-einrichten', '/vault', { flags: 'openbao-neu' }, async (p) => {
  await p.getByRole('checkbox').first().check();
  await p.locator('main input[inputmode="numeric"], main input[autocomplete="one-time-code"]').last().fill('123456').catch(() => {});
  await p.evaluate(() => document.activeElement?.blur());
});
shot('169-openbao-schluesselteile', '/vault', { flags: 'openbao-neu' }, async (p) => {
  await p.getByRole('checkbox').first().check();
  await p.locator('main input[inputmode="numeric"], main input[autocomplete="one-time-code"]').last().fill('123456').catch(() => {});
  await click(p, 'OpenBao jetzt einrichten', { wait: 1200 });
  for (const i of [0, 1]) await p.getByRole('checkbox', { name: /übergeben/ }).nth(i).check();
  await p.getByRole('button', { name: 'Anzeigen', exact: true }).first().click();
});
shot('170-openbao-eingerichtet', '/vault', { flags: 'openbao-neu' }, async (p) => {
  await p.getByRole('checkbox').first().check();
  await p.locator('main input[inputmode="numeric"], main input[autocomplete="one-time-code"]').last().fill('123456').catch(() => {});
  await click(p, 'OpenBao jetzt einrichten', { wait: 1200 });
  for (const i of [0, 1, 2, 3, 4]) await p.getByRole('checkbox', { name: /übergeben/ }).nth(i).check();
  await click(p, /Alle Teile übergeben/, { wait: 900 });
});
shot('109-vault-versiegelt', '/vault', { flags: 'versiegelt' });
shot('110-vault-entsperren-teil', '/vault', { flags: 'versiegelt' }, async (p) => {
  await p.locator('main input').first().fill('kT4mB9xQ2vLz7Hc1RwYd5NsUa8GfEj3PoIiXtVbMhC0=');
  await click(p, 'Teil eingeben', { wait: 900 });
});
shot('162-vault-versiegeln', '/vault', async (p) => {
  await click(p, 'Versiegeln', { exact: true });
  await p.locator('#seal-reason').fill('Verdacht auf kompromittiertes Admin-Konto');
  await p.locator('dialog[open] input[type="checkbox"]').check();
  await p.locator('#seal-code').fill('123456');
});
shot('164-vault-von-hand-versiegelt', '/vault', { flags: 'versiegelt-hand' });
shot('165-hinweis-vault-versiegelt', '/', { flags: 'versiegelt-hand' });
shot('163-vault-versiegeln-ohne-recht', '/vault', { flags: 'ohne-siegelrecht' }, async (p) => { await click(p, 'Versiegeln', { exact: true }); });
shot('166-siegelrecht-teile-eingeben', '/vault', { flags: 'ohne-siegelrecht&siegelrecht-teil' }, async (p) => {
  await click(p, 'Versiegeln', { exact: true });
  await p.locator('dialog[open] input[type="password"]').first().fill('kT4mB9xQ2vLz7Hc1RwYd5NsUa8GfEj3PoIiXtVbMhC0=').catch(() => {});
});
shot('111-vault-ssh-oeffentlich', '/vault', async (p) => { await vaultEntry(p, 'Deploy-Schlüssel Backup'); });
shot('122-vault-rdp-gesperrt', '/vault', async (p) => { await vaultEntry(p, 'Domänen-Admin'); });
shot('11-tresor-neuer-eintrag', '/vault', async (p) => { await click(p, 'Neuer Eintrag'); });
shot('12-tresor-kennwort', '/vault', async (p) => { await vaultEntry(p, 'iDRAC srv-backup01'); });
shot('13-tresor-zertifikat', '/vault', async (p) => { await vaultEntry(p, 'intranet.example.local'); });
shot('128-vault-hygiene', '/vault', async (p) => { await click(p, 'Nur diese zeigen'); });
shot('127-zertifikats-ablauf', '/zertifikate', async (p) => { await click(p, 'Alle', { exact: true }); });
shot('157-vault-automatisch-ausrollen', '/vault', async (p) => { await vaultEntry(p, 'werkbank.example.local'); await scrollTo(p, 'Automatisch ausrollen', 300); });
shot('27-tresor-bereitstellen', '/vault', { h: 1120 }, async (p) => { await vaultEntry(p, 'intranet.example.local'); await click(p, 'Bereitstellen'); });
shot('28-bereitstellen-link-pin', '/vault', async (p) => { await vaultEntry(p, 'intranet.example.local'); await click(p, 'Bereitstellen'); await p.locator('dialog[open] input[type="text"]').first().fill('Dienstleister Webhosting').catch(() => {}); await click(p, 'Link erzeugen', { wait: 900 }); });

// ================================================================ Bastion und Sicherheit
shot('234-bastion', '/infrastruktur');
shot('133-sicherheit-haertung-alle', '/sicherheit');
shot('134-sicherheit-haertung-server', '/sicherheit', async (p) => { await click(p, 'srv-db01', { exact: true, wait: 600 }); });
shot('230-heap-haertung', '/sicherheit', async (p) => {
  await click(p, 'srv-db01', { exact: true, wait: 600 });
  await scrollTo(p, 'Heap-Härtung (GrapheneOS hardened_malloc)', 150);
});
shot('144-haertung-pruefung-details', '/sicherheit', async (p) => {
  await click(p, 'srv-db01', { exact: true, wait: 600 });
  await click(p, /^KbdInteractiveAuthentication/);
  await scrollTo(p, 'Abweichungen & Hinweise', 110);
});
shot('139-sicherheit-patch-stand', '/sicherheit/patches');
const patchDialog = async (p, host = 'srv-db01') => { await p.locator('main tbody tr', { hasText: host }).first().click(); await pause(p, 600); };
shot('143-patch-stand-details', '/sicherheit/patches', { h: 1120 }, async (p) => { await patchDialog(p); });
shot('84-patch-agent-einrichten', '/sicherheit/patches', { h: 1120 }, async (p) => { await patchDialog(p); confirmNext(p); await click(p, 'Token erneuern', { wait: 700 }); });
const agentViaSsh = async (p) => { await patchDialog(p); confirmNext(p); await click(p, 'Token erneuern', { wait: 700 }); await click(p, 'Per SSH einrichten', { wait: 900 }); };
shot('153-patch-per-ssh-einrichten', '/sicherheit/patches', async (p) => { await agentViaSsh(p); });
shot('154-ssh-agent-einrichten-dialog', '/sicherheit/patches', async (p) => {
  await agentViaSsh(p);
  await p.locator('dialog[open] button.btn.filled').click();
  await p.getByRole('dialog', { name: /Patch-Agent auf/ }).waitFor({ timeout: 15000 });
  await toastGone(p, 'Verbindung wird aufgebaut');
});
shot('155-ssh-agent-eingerichtet', '/sicherheit/patches', async (p) => {
  await agentViaSsh(p);
  await p.locator('dialog[open] button.btn.filled').click();
  await p.getByRole('dialog', { name: /Patch-Agent auf/ }).waitFor({ timeout: 15000 });
  await click(p, 'Einrichten', { exact: true, wait: 9000 });
  await toastGone(p, 'Verbindung wird aufgebaut');
});
shot('135-sicherheit-anmeldungen', '/sicherheit/anmeldungen');
shot('137-glocke-anmeldungen', '/sicherheit/anmeldungen', async (p) => { await click(p, /Benachrichtigungen, \d+ ungelesen/); });
shot('136-zugriffspruefung', '/sicherheit/zugriffe');
shot('244-honeypot-treffer', '/sicherheit/honeypot', async (p) => { await click(p, 'Alle', { exact: true, wait: 500 }); });
shot('245-honeypot-details', '/sicherheit/honeypot', { h: 1120 }, async (p) => { await click(p, 'Details', { wait: 600 }); });
shot('246-honeypot-einstellungen', '/sicherheit/honeypot', async (p) => { await p.locator('main').getByRole('button', { name: 'Einstellungen', exact: true }).click(); await pause(p, 500); });
shot('250-log-server-suche', '/sicherheit/log-server', { h: 1120 }, async (p) => { await click(p, 'Minuten öffnen', { wait: 800 }); await click(p, 'Fehlgeschlagene Anmeldungen', { wait: 800 }); });
shot('251-log-server-verbinden', '/sicherheit/log-server', async (p) => {
  await click(p, 'Minuten öffnen', { wait: 800 });
  await click(p, 'Server', { exact: true }); await click(p, 'Verbindung entfernen', { wait: 500 }); await click(p, 'Entfernen', { exact: true, wait: 800 });
  await click(p, 'Weiter', { exact: true, wait: 800 }); await click(p, 'Befehl ausgeführt', { wait: 800 });
});
shot('140-sicherheit-ssh-sitzungen', '/sicherheit/ssh-sitzungen');
shot('89-ssh-aufzeichnung', '/sicherheit/ssh-sitzungen', async (p) => { await click(p, 'Abspielen', { wait: 2600 }); });
shot('141-sicherheit-rdp-sitzungen', '/sicherheit/rdp-sitzungen');
shot('119-rdp-aufzeichnung', '/sicherheit/rdp-sitzungen', async (p) => { await click(p, 'Abspielen', { wait: 2600 }); });
shot('160-aufzeichnungen-aufbewahrung', '/sicherheit/rdp-sitzungen', { h: 600 });
shot('161-aufzeichnungen-aufbewahrung-dialog', '/sicherheit/ssh-sitzungen', async (p) => { await click(p, 'Ändern', { exact: true, wait: 500 }); });

// ================================================================ Lager
/** Im Unterschriftsfeld des offenen Dialogs eine geschwungene Linie ziehen */
async function sign(p) {
  const c = p.locator('dialog[open] canvas').last();
  await c.scrollIntoViewIfNeeded();
  const b = await c.boundingBox();
  const at = (t) => [b.x + b.width * (0.1 + 0.55 * t), b.y + b.height * (0.55 + 0.24 * Math.sin(t * 21) * (1 - 0.55 * t))];
  await p.mouse.move(...at(0));
  await p.mouse.down();
  for (let i = 1; i <= 70; i++) await p.mouse.move(...at(i / 70));
  await p.mouse.up();
  await pause(p, 300);
}
/** Person im Feld „Ausgegeben an“ suchen und den ersten Vorschlag mit diesem Namen nehmen */
async function pickPerson(p, field, typed, name) {
  await p.locator(field).pressSequentially(typed, { delay: 40 });
  await pause(p, 600);
  if (name) { await p.locator('dialog[open]').getByText(name, { exact: false }).first().click(); await pause(p, 400); }
}
const stockRow = async (p, text) => { await p.locator('main tbody tr', { hasText: text }).first().click(); await pause(p, 600); };
shot('31-lager-bestand', '/lager');
shot('162-lager-lagerort', '/lager', async (p) => { await p.locator('main tbody tr', { hasText: 'Lenovo ThinkPad T14 Gen 5' }).getByText('Lenovo ThinkPad T14 Gen 5').click(); await pause(p, 600); });
shot('189-lager-ausgabe-person-suchen', '/lager/geraete', async (p) => { await stockRow(p, 'PF4XK2M1'); await click(p, 'Ausgeben', { exact: true }); await pickPerson(p, '#m-person', 'jon'); });
shot('34-lager-buchen', '/lager', { h: 1120 }, async (p) => {
  await clickIn(p, 'Logitech M100', 'Buchen');
  await p.locator('#b-qty').fill('2');
  await p.locator('#b-ticket').fill('SR-2026-0151');
  await pickPerson(p, '#b-person', 'jon', 'Jonas Beispiel');
});
shot('101-lager-unterschrift', '/lager/geraete', { h: 1120 }, async (p) => {
  await stockRow(p, 'PF4XK2M1'); await click(p, 'Ausgeben', { exact: true });
  await pickPerson(p, '#m-person', 'jon', 'Jonas Beispiel');
  await p.locator('#m-ticket').fill('SR-2026-0151');
  await sign(p);
});
shot('102-lager-uebernahmeprotokoll', '/lager/journal', async (p) => { await click(p, 'Unterschrieben', { wait: 700 }); });
shot('188-lager-geraet-person-ticket', '/lager/geraete', async (p) => { await stockRow(p, 'PF4XK2M7'); });
shot('32-lager-geraete', '/lager/geraete');
shot('33-lager-geraet', '/lager/geraete', async (p) => { await stockRow(p, 'PF3ZZ9A0'); });
shot('183-lager-personen', '/lager/personen');
shot('184-lager-person-gesperrt', '/lager/personen', async (p) => { await stockRow(p, 'Lea Schmidt'); });
shot('185-lager-sammelruecknahme', '/lager/personen', { h: 1120 }, async (p) => {
  await stockRow(p, 'Lea Schmidt'); await click(p, 'Zurücknehmen …', { wait: 500 });
  await p.locator('#pr-note').fill('Austritt zum 31.12.');
  await sign(p);
});
shot('186-lager-person-verknuepfen', '/lager/personen', async (p) => { await stockRow(p, 'Jonas Beispiel (Logistik)'); await click(p, 'Mit Konto verknüpfen', { wait: 600 }); });
shot('187-lager-ticket', '/lager/personen', async (p) => { await click(p, 'SR-2026-0142', { wait: 600 }); });
shot('103-lager-prognose', '/lager/prognose');
// Bei 1440 Punkten Breite ragt die letzte Spalte (Nachweis) aus der Tabelle
shot('35-lager-journal', '/lager/journal', { w: 1680 });
shot('99-transponder', '/lager/transponder');
shot('100-transponder-detail', '/lager/transponder', async (p) => { await stockRow(p, 'T-0106'); });

// ================================================================ Werkzeuge und Dokumentation
shot('14-werkzeuge', '/werkzeuge');
shot('203-werkzeuge-berechtigungen', '/werkzeuge', { h: 1120 }, async (p) => { await click(p, 'Berechtigungen', { wait: 600 }); });
// nur das Fenster, für die README
shot('69-werkzeug-berechtigungen', '/werkzeuge', { h: 1120, el: (p) => dialog(p) }, async (p) => { await click(p, 'Berechtigungen', { wait: 600 }); });
const DOKU = '/werkzeuge/doku';
const docFolder = async (p, name) => { await p.locator('main').getByRole('button', { name: new RegExp(`^${name}`) }).first().click(); await pause(p, 500); };
const docEdit = async (p) => { await click(p, 'Bearbeiten', { exact: true, wait: 900 }); };
shot('90-doku', DOKU);
shot('207-doku-vorlagen', DOKU, { h: 1040 }, async (p) => {
  await click(p, 'Neue Seite');
  await p.locator('dialog[open] label', { hasText: 'Serverdokumentation' }).first().click();
  await pause(p, 400);
  const srv = p.locator('dialog[open] select').filter({ has: p.locator('option', { hasText: 'srv-db01' }) }).first();
  if (await srv.count()) await srv.selectOption({ label: await srv.locator('option', { hasText: 'srv-db01' }).first().innerText() });
  await pause(p, 400);
});
shot('93-doku-neue-seite', DOKU, { h: 1040 }, async (p) => {
  await click(p, 'Neue Seite');
  await p.locator('dialog[open] label', { hasText: 'Betriebshandbuch' }).first().click();
  await p.locator('#np-title').fill('Betriebshandbuch Fileserver');
  await p.locator('#np-folder').selectOption({ label: 'Betriebshandbücher' });
  await pause(p, 300);
});
shot('92-doku-editor', `${DOKU}/d5`, async (p) => { await docEdit(p); await scrollTo(p, 'Rückgängig', 0).catch(() => {}); await scrollToEl(p, p.getByRole('button', { name: /^Rückgängig/ }), 130); });
shot('98-doku-tabelle', `${DOKU}/d5`, async (p) => {
  await docEdit(p);
  await scrollToEl(p, p.getByRole('button', { name: /^Rückgängig/ }), 70);
  await p.locator('.ProseMirror td, .ProseMirror th').nth(4).click();
  await p.getByRole('button', { name: 'Tabelle', exact: true }).click();
  await pause(p, 400);
});
shot('163-doku-einstufung-freitext', `${DOKU}/d4`, async (p) => {
  await click(p, 'Eigenschaften', { wait: 500 });
  const cls = p.getByPlaceholder('z. B. intern, vertraulich, nur Admins').first();
  await cls.fill('nur Admins');
  await pause(p, 300);
});
shot('104-doku-zeichnen', `${DOKU}/d5`, async (p) => {
  await docEdit(p);
  await click(p, 'Zeichnen oder Whiteboard einfügen', { wait: 600 });
  await click(p, 'Vom Whiteboard übernehmen', { wait: 500 });
  await click(p, /^Netzplan Standort Nord/, { wait: 900 });
});
shot('91-doku-seite', `${DOKU}/d5`);
shot('208-doku-serverdoku', `${DOKU}/d8`);
shot('209-doku-ueberpruefung', `${DOKU}/d5`, async (p) => { await click(p, 'Überprüfung bestätigen', { wait: 500 }); await dialog(p).locator('input[type="text"], textarea').first().fill('Telefonnummern geprüft, keine Änderungen nötig').catch(() => {}); });
shot('210-doku-pruefung-faellig', DOKU, async (p) => { await click(p, 'Überprüfung in 30 Tagen', { wait: 500 }); });
shot('202-doku-ordnerrechte', DOKU, async (p) => { await docFolder(p, 'Verträge & Nachweise'); await click(p, 'Zugriff auf Verträge & Nachweise', { wait: 500 }); });
shot('201-doku-ordner-beschraenkt', DOKU, async (p) => { await docFolder(p, 'Verträge & Nachweise'); });
shot('181-doku-mitgeliefert', DOKU, async (p) => { await docFolder(p, 'Werkbank-Dokumentation'); });
// nur der Kopf mit Chips und Knöpfen: die Demo zeigt statt des Textes einen Hinweis
shot('182-doku-konzept-pdf', `${DOKU}/dw2`, { h: 350 });

// ---------------------------------------------------------------- Onboarding und Offboarding
shot('105-onboarding', '/werkzeuge/onboarding');
shot('106-onboarding-detail', '/werkzeuge/onboarding/onb1');
shot('107-onboarding-startseite', '/', { as: 'uhd' });
shot('108-onboarding-vorlagen', '/werkzeuge/onboarding/vorlagen');
const OFF = '/werkzeuge/offboarding';
shot('218-offboarding', OFF);
shot('224-offboarding-starten', OFF, async (p) => {
  await click(p, 'Offboarding starten');
  await pickPerson(p, '#off-person', 'tob', 'Tobias Neumann');
  await p.locator('#off-day').fill('2026-12-18');
  await pickPerson(p, '#off-succ', 'lar', 'Lara Muster');
});
shot('219-offboarding-detail', `${OFF}/off1`);
shot('221-offboarding-uebertragen', `${OFF}/off1`, async (p) => { await click(p, 'An Lara Muster übertragen', { wait: 500 }); });
shot('222-offboarding-konto-sperren', `${OFF}/off1`, async (p) => { await click(p, 'Konto sperren', { wait: 500 }); });
shot('223-offboarding-abschliessen', `${OFF}/off1`, async (p) => { await click(p, 'Abschließen', { exact: true, wait: 500 }); });
shot('225-offboarding-vorlage', `${OFF}/vorlage`);

// ---------------------------------------------------------------- Besprechungen und Anwesenheit
const MEET = '/werkzeuge/besprechungen';
shot('199-werkzeuge-abteilungsleitung', '/werkzeuge', { as: 'lead' });
shot('190-besprechungen', MEET);
shot('195-besprechung-folgetermin', `${MEET}/dm13`, async (p) => { await click(p, 'Folgetermin', { wait: 500 }); });
shot('191-besprechung-anwesenheitsliste', `${MEET}/dm13`);
shot('192-besprechung-ins-kanban', `${MEET}/dm13`, async (p) => { await click(p, /^\d+ ins Kanban$/, { wait: 500 }); });
shot('193-besprechung-aufgaben-im-kanban', `${MEET}/dm13`, async (p) => {
  await click(p, /^\d+ ins Kanban$/, { wait: 500 });
  await p.locator('dialog[open] button.btn.filled').click();
  await pause(p, 700);
  await toastGone(p, 'Aufgaben im Kanban angelegt');
  await toastGone(p, 'Übernommen');
  await scrollToEl(p, p.locator('main a[title="Im Kanban öffnen"]'), 260);
});
shot('194-besprechung-protokoll-druck', `${MEET}/dm13`, async (p) => { await p.emulateMedia({ media: 'print' }); await pause(p, 400); });
const CAL = '/werkzeuge/anwesenheit';
shot('196-anwesenheit', CAL);
shot('243-anwesenheit-wiederkehrend', CAL, { h: 1160 }, async (p) => {
  await click(p, 'Eintrag', { exact: true });
  await dialog(p).getByRole('radio', { name: 'Mobiles Arbeiten' }).click();
  await p.locator('#tc-person').fill('Max Beispiel');
  await dialog(p).getByRole('button', { name: 'Wöchentlich' }).click();
  await pause(p, 300);
  await dialog(p).getByRole('button', { name: 'Freitag' }).click();
  await dialog(p).getByRole('button', { name: 'Mittwoch' }).click(); // der heutige Wochentag ist vorbelegt
  await p.locator('#tc-from').fill('2026-12-18');
  await p.locator('#tc-note').fill('Homeoffice');
  await pause(p, 300);
});
shot('197-anwesenheit-eintrag', CAL, { h: 1160 }, async (p) => {
  await click(p, 'Eintrag', { exact: true });
  await dialog(p).getByRole('radio', { name: 'Freitext' }).click();
  await pause(p, 300);
  await p.locator('#tc-label').fill('Schulung');
  await p.locator('#tc-person').fill('Max Beispiel');
  await p.locator('#tc-from').fill('2026-12-21');
  await p.locator('#tc-to').fill('2026-12-21');
  await p.locator('#tc-deputy').fill('Tim Beispiel');
  await p.locator('#tc-note').fill('Linux-Härtung, ganztägig');
  await pause(p, 300);
});
shot('198-anwesenheit-dunkel', CAL, { dark: true });

// ---------------------------------------------------------------- übrige Werkzeuge
shot('15-csv-ersteller', '/werkzeuge/csv-ersteller');
const WB = '/werkzeuge/whiteboard';
const wbOpen = async (p) => { await click(p, 'Netzplan Standort Nord öffnen', { wait: 900 }); };
shot('66-whiteboard-uebersicht', WB);
shot('67-whiteboard', WB, async (p) => { await wbOpen(p); });
shot('68-whiteboard-zeichnen', WB, async (p) => {
  await wbOpen(p);
  await click(p, 'Notizzettel', { exact: true });
  await click(p, 'Farbe #ffcc80');
  const b = await p.locator('svg.wb-canvas').boundingBox();
  await p.mouse.click(b.x + b.width * 0.16, b.y + b.height * 0.42);
  await p.locator('textarea.wb-editor').fill('Neu: Monitoring für VLAN 60 einplanen');
  await pause(p, 300);
});
shot('94-whiteboard-icons', WB, async (p) => { await wbOpen(p); await click(p, 'Icon einfügen', { wait: 500 }); });
shot('76-whiteboard-dunkel', WB, { dark: true }, async (p) => { await wbOpen(p); });
shot('77-tablet-whiteboard', WB, { w: 1024, h: 768, touch: true }, async (p) => { await wbOpen(p); });
shot('72-mobil-whiteboard', WB, { mobile: true }, async (p) => { await wbOpen(p); });
// Erfundenes Beispielzertifikat (nur der öffentliche Teil); die Demo zeigt dazu ihr festes Beispielergebnis
const SAMPLE_CERT = `-----BEGIN CERTIFICATE-----
MIIB0zCCAXigAwIBAgIISh8sPV5reoAwCgYIKoZIzj0EAwIwNDEfMB0GA1UEAwwW
QmVpc3BpZWwgSXNzdWluZyBDQSAwMjERMA8GA1UECgwIQmVpc3BpZWwwHhcNMjYw
ODEyMDkxNTAwWhcNMjcwODEyMDkxNTAwWjA0MR8wHQYDVQQDDBZpbnRyYW5ldC5l
eGFtcGxlLmxvY2FsMREwDwYDVQQKDAhCZWlzcGllbDBZMBMGByqGSM49AgEGCCqG
SM49AwEHA0IABL/3VySCQjKad4qgG6aQQPZnW1CeVt08SIeH+UkSnnUUtUWZhhld
NbUw0j/FgkFtGhX71IjKo41PVHe4ygH+iCejdDByMD0GA1UdEQQ2MDSCFmludHJh
bmV0LmV4YW1wbGUubG9jYWyCGnd3dy5pbnRyYW5ldC5leGFtcGxlLmxvY2FsMAwG
A1UdEwEB/wQCMAAwDgYDVR0PAQH/BAQDAgeAMBMGA1UdJQQMMAoGCCsGAQUFBwMB
MAoGCCqGSM49BAMCA0kAMEYCIQC6U+dvfyBX8tYb8gnG2KDqyjhu+iJs1ugoXAQb
GfH3vwIhAJoNf//QyolEHa1cx4Wry3M0dpO7cSM77nYlh9EP1aCt
-----END CERTIFICATE-----`;
shot('20-zertifikat-auslesen', '/werkzeuge/zertifikat', async (p) => {
  await p.locator('main textarea').first().fill(SAMPLE_CERT);
  await click(p, 'Auslesen', { wait: 700 });
});
/** Firewall-Antrag mit erfundenen Angaben füllen */
async function firewallForm(p) {
  const set = async (sel, v) => { await p.locator(sel).fill(v); };
  await set('#nhs-date', '2026-12-16');
  await set('#nhs-a-name', 'Beispiel'); await set('#nhs-a-first', 'Max'); await set('#nhs-a-phone', '0228 12345-678');
  await set('#nhs-a-mail', 'max.beispiel@example.org'); await set('#nhs-a-sap', '12345678'); await set('#nhs-a-org', 'Zentrale IT');
  await set('#nhs-hnr', '1234'); await set('#nhs-site', 'Musterkaserne'); await set('#nhs-fp', 'it-musterkaserne@example.org');
  await set('#nhs-app', 'Max Beispiel'); await set('#nhs-app-fp', 'it-musterkaserne@example.org');
  const rules = [
    ['hinzufügen', '10.20.1.0/24', '> 1024', '10.40.5.10/32', '443', 'TCP', 'https', 'Intranet-Portal'],
    ['hinzufügen', '10.20.1.0/24', '> 1024', '10.40.5.11/32', '636', 'TCP', 'ldaps', 'Verzeichnisdienst'],
    ['löschen', '10.20.1.0/24', '> 1024', '10.40.5.12/32', '21', 'TCP', 'ftp', 'alter Dateiserver'],
  ];
  for (let i = 0; i < rules.length; i++) {
    const n = `Regel ${i + 1}: `;
    if (i > 0) { await p.getByRole('button', { name: 'Regel', exact: true }).click(); await pause(p, 250); }
    const [action, src, sport, dst, dport, proto, app, note] = rules[i];
    await p.getByLabel(`${n}Aktion`).selectOption({ label: action });
    await p.getByLabel(`${n}Source`, { exact: true }).fill(src);
    await p.getByLabel(`${n}Source-Port`).fill(sport);
    await p.getByLabel(`${n}Destination`, { exact: true }).fill(dst);
    await p.getByLabel(`${n}Destination-Port`).fill(dport);
    await p.getByLabel(`${n}Protokoll`, { exact: true }).selectOption({ label: proto });
    await p.getByLabel(`${n}Anwendungsprotokoll`).fill(app);
    await p.getByLabel(`${n}Bemerkung`).fill(note);
  }
  await p.locator('body').click({ position: { x: 700, y: 40 } });
}
shot('111-firewall-antrag', '/werkzeuge/firewall-antrag', async (p) => { await firewallForm(p); await p.evaluate(() => window.scrollTo(0, 0)); await pause(p, 300); });
shot('112-firewall-antrag-regeln', '/werkzeuge/firewall-antrag', async (p) => { await firewallForm(p); await scrollTo(p, 'Weitere Freischaltungen', 110); });

// ================================================================ Links
shot('101-links-abteilung', '/links/abteilung');
shot('42-meine-links', '/links');
shot('43-link-anlegen', '/links', async (p) => {
  await click(p, 'Link hinzufügen', { exact: true });
  await p.locator('#l-title').fill('Proxmox Backup');
  await p.locator('#l-url').fill('https://pbs01.example.local:8007');
  await p.locator('#l-cat').selectOption(await p.locator('#l-cat option', { hasText: 'Backup' }).first().getAttribute('value'));
  await p.locator('#l-icon-q').fill('backup');
  await pause(p, 400);
});
shot('115-links-abteilung-dunkel', '/links/abteilung', { dark: true });
shot('113-link-kategorie-farbe', '/links/abteilung', async (p) => { await click(p, 'Kategorie Abteilung bearbeiten'); await click(p, 'Orange', { exact: true }); });
shot('114-link-kategorien', '/links/abteilung', async (p) => { await click(p, 'Kategorien', { exact: true, wait: 500 }); });

// ================================================================ Einstellungen
const SET = '/einstellungen';
const newUser = async (p) => {
  await click(p, 'Nutzer anlegen');
  await p.locator('#nu-first').fill('Jana'); await p.locator('#nu-last').fill('Köhler');
  await p.locator('#nu-mail').fill('jana.koehler@example.org'); // der Anmeldename entsteht aus Vor- und Nachname
  await p.locator('#nu-access').selectOption({ label: 'User-Help-Desk' });
  await pause(p, 300);
};
shot('44-nutzerverwaltung', SET);
shot('63-nutzer-anlegen', SET, async (p) => { await newUser(p); });
shot('64-nutzer-angelegt', SET, async (p) => { await newUser(p); await click(p, 'Anlegen', { exact: true, wait: 800 }); await toastGone(p, 'Konto angelegt'); });
shot('102-konto-loeschen', SET, async (p) => { await click(p, 'Konto löschen: Paul Krause', { wait: 500 }); await p.locator('#del-confirm').fill('uhd.krause'); });
shot('45-nutzer-kennwort', SET, async (p) => { await click(p, 'Kennwort zurücksetzen: Lena Weber', { wait: 500 }); await click(p, 'Zurücksetzen', { exact: true, wait: 800 }); await toastGone(p, 'Kennwort zurückgesetzt'); });
shot('74-rollen', `${SET}/rollen`);
// höheres Fenster: zwei Seiten mit Personenbezug und darunter alle sechs Bereiche, die nur Admins sehen
shot('138-rollen-sicherheit-onboarding', `${SET}/rollen`, { h: 1220 }, async (p) => { await scrollToEl(p, p.locator('main tr', { hasText: 'Anwesenheit & Vertretung' }), 72); });
shot('235-rollen-bastion', `${SET}/rollen`, { h: 620 }, async (p) => { await scrollToEl(p, p.getByRole('heading', { name: 'Bastion', exact: true }), 100); });
shot('104-extern-start', '/', { as: 'extern' });
shot('213-rollen-startseite', `${SET}/rollen`, async (p) => { await scrollToEl(p, p.getByRole('heading', { name: 'Werkzeuge', exact: true }), 100); });
shot('214-startseite-rolle-gestalten', `${SET}/rollen`, async (p) => { await clickIn(p, 'Abteilungsleitung', 'Gestalten', 900); });
shot('21-protokoll', `${SET}/protokoll`);
shot('65-protokoll-hashkette', `${SET}/protokoll`, async (p) => { await click(p, 'Kette prüfen', { wait: 1200 }); await toastGone(p, 'Prüfung abgeschlossen'); });
shot('47-haertung', `${SET}/haertung`);
shot('73-haertung-nicht-umgesetzt', `${SET}/haertung`, async (p) => { await click(p, 'Nicht umgesetzt', { exact: true, wait: 500 }); });
shot('48-statusseite-verwaltung', `${SET}/statusseite`);
shot('54-statusseite-vorschau-handy', `${SET}/statusseite`, { dark: true }, async (p) => { await click(p, 'Handy', { exact: true, wait: 500 }); });
shot('62-zertifikat-hochladen', `${SET}/zertifikat`, async (p) => { await scrollTo(p, 'Aktives Zertifikat', 110); });

// ================================================================ am Handy
shot('52-mobil-startseite', '/', { mobile: true });
shot('22-mobil-uptime', '/uptime', { mobile: true });
shot('53-mobil-statusseite', '/status', { mobile: true });
shot('23-mobil-tresor', '/vault', { mobile: true, dark: true });

/** Neues TLS-Zertifikat für das Portal speichern: die Demo rollt es danach „automatisch“ aus */
async function newPortalCert(p) {
  await click(p, 'Neuer Eintrag');
  await p.locator('dialog[open]').getByRole('button', { name: 'TLS', exact: true }).click();
  await p.locator('#v-name').fill('portal.example.local (2027)');
  await p.locator('#v-host').selectOption({ label: await p.locator('#v-host option').filter({ hasText: 'srv-portal01' }).first().innerText() });
  await p.locator('#v-p12').setInputFiles({ name: 'portal.example.local.p12', mimeType: 'application/x-pkcs12', buffer: Buffer.from('Beispiel') });
  await p.locator('#v-p12pw').fill('beispiel-kennwort');
  await click(p, 'Verschlüsselt speichern', { wait: 700 });
}
shot('158-zertifikat-hochgeladen-ausrollen', '/vault', async (p) => { await newPortalCert(p); });
shot('156-zertifikat-ausrollen', '/einstellungen/zertifikat');
shot('159-zertifikat-ausrollen-laeuft', '/vault', async (p) => {
  await newPortalCert(p);
  await click(p, 'Einstellungen', { exact: true });
  await click(p, 'Zertifikat', { exact: true, wait: 600 });
  await toastGone(p, 'Im Vault gespeichert');
  await toastGone(p, 'wird automatisch ausgerollt');
});
shot('160-portal-verbindung-pruefen', '/einstellungen/zertifikat', async (p) => { await click(p, 'Verbindung prüfen', { wait: 1200 }); });
const PICKUP = '/abholen/5b0f7c1e-2d4a-4e8b-9c3f-1a2b3c4d5e6f#q83vEjRWeJq83vEjRWeJq83vEjRWeJq83vEjRWeJq80';
shot('29-abholseite', PICKUP);
shot('30-abholseite-fertig', PICKUP, async (p) => {
  await p.locator('input').first().fill('12345678');
  await p.locator('button[type="submit"], button.filled').first().click();
  await pause(p, 1500);
});

// ================================================================ Ablauf
// Anfragen, die der Browser an der Umleitung vorbei stellt (z. B. das Seitensymbol), sollen den Rechner nicht verlassen
const noProxy = [process.env.NO_PROXY ?? process.env.no_proxy, new URL(ORIGIN).hostname].filter(Boolean).join(',');
const launchOpts = {
  args: ['--lang=de-DE', `--host-resolver-rules=MAP ${new URL(ORIGIN).hostname} 127.0.0.1`, '--disable-component-update', '--disable-background-networking'],
  env: { ...process.env, LANGUAGE: 'de', LANG: 'de_DE.UTF-8', NO_PROXY: noProxy, no_proxy: noProxy },
};
// Nur der volle Chromium (neuer Headless-Modus) zeigt Datumsfelder als tt.mm.jjjj
// Die Vorschau braucht nach dem Start einen Moment: bis zu 15 Sekunden warten
let up = false;
for (let i = 0; i < 30 && !up; i++) { up = await fetch(BASE).then((r) => r.ok, () => false); if (!up) await new Promise((r) => setTimeout(r, 500)); }
if (!up) { console.error(`Die Demo antwortet nicht unter ${BASE} – läuft „vite preview“?`); process.exit(1); }
const browser = await chromium.launch({ channel: 'chromium', ...launchOpts }).catch(() => chromium.launch(launchOpts));
mkdirSync(OUT, { recursive: true });
const failed = [];
for (const s of SHOTS) {
  if (!wanted(s.name)) continue;
  const viewport = s.mobile ? { width: 390, height: 844 } : { width: s.w ?? 1440, height: s.h ?? 960 };
  const context = await browser.newContext({
    viewport, deviceScaleFactor: 2, locale: 'de-DE', timezoneId: 'Europe/Berlin', colorScheme: s.dark ? 'dark' : 'light',
    isMobile: !!s.mobile, hasTouch: !!(s.mobile || s.touch), reducedMotion: 'reduce',
  });
  await context.clock.setFixedTime(NOW);
  await context.addInitScript(([key, mode]) => { window.localStorage.setItem(key, JSON.stringify({ theme: mode })); }, [THEME_KEY, s.dark ? 'dark' : 'light']);
  // Zufallswerte der Seite (Token des Patch-Agenten, Farbe eines neuen Projekts …) sollen in jedem Lauf dieselben sein
  await context.addInitScript(() => {
    let s = 20261210;
    const next = () => { s = (s * 16807) % 2147483647; return s; };
    Math.random = () => next() / 2147483647;
    crypto.getRandomValues = (a) => { const b = new Uint8Array(a.buffer, a.byteOffset, a.byteLength); for (let i = 0; i < b.length; i++) b[i] = next() & 255; return a; };
  });
  const page = await context.newPage();
  if (process.env.DEBUG) page.on('requestfailed', (r) => console.log('  nicht geladen:', r.url().slice(0, 120), r.failure()?.errorText));
  const flags = [s.as, s.flags].filter(Boolean).join('&');
  try {
    await context.route(`${ORIGIN}/**`, async (route) => {
      try { await route.fulfill({ response: await route.fetch({ url: route.request().url().replace(ORIGIN, BASE) }) }); } catch { await route.abort().catch(() => {}); }
    });
    await page.goto(`${ORIGIN}${s.path}${flags ? `${s.path.includes('?') ? '&' : '?'}${flags}` : ''}`, { waitUntil: 'networkidle' });
    // Umschalter der Demo-Ansicht ausblenden, er verdeckt sonst die Ecke unten rechts
    await page.addStyleTag({ content: '.demo-ribbon{display:none!important} *{caret-color:transparent!important}' });
    await page.evaluate(() => document.fonts.ready);
    await pause(page, 500);
    if (s.act) await s.act(page);
    await pause(page, 400);
    // Sätze, die nur die Demo zeigt („Demo: Jeder 6-stellige Code entsperrt …“), stehen im Betrieb nicht da
    await page.evaluate(() => {
      const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let n = w.nextNode(); n; n = w.nextNode()) if (n.data.includes('Demo: ')) n.data = n.data.replace(/\s*Demo: (?:z\. B\.|[^.])*\./g, '');
    });
    const path = join(OUT, `${s.name}.png`);
    if (s.el) await s.el(page).screenshot({ path }); else await page.screenshot({ path, fullPage: !!s.full });
    console.log(`✓ ${s.name}`);
  } catch (e) {
    failed.push(s.name);
    console.log(`✗ ${s.name}: ${String(e).split('\n')[0].slice(0, 200)}`);
  }
  await context.close();
}
await browser.close();
if (failed.length) { console.log(`\n${failed.length} Bild(er) fehlgeschlagen: ${failed.join(', ')}`); process.exitCode = 1; }

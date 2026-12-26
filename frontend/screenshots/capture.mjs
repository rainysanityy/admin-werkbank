#!/usr/bin/env node
/**
 * Bilder für Handbuch und README aus dem Demo-Modus der Werkbank.
 *
 *   cd frontend && npm run build:demo && npx vite preview --outDir dist-demo --port 5176 &
 *   node screenshots/capture.mjs http://localhost:5176 ../docs/screenshots
 *   ONLY=55,171 node screenshots/capture.mjs …          # nur Bilder, deren Dateiname so beginnt
 *
 * Braucht Playwright mit Chromium (npm i -D playwright && npx playwright install chromium).
 * Alle Bilder zeigen denselben erfundenen Tag (Donnerstag, 10.12.2026, 10:15 Uhr), deutsche
 * Datumsfelder und 1440 × 960 Punkte in doppelter Auflösung. Jedes Bild beginnt mit frisch
 * geladener Demo, damit Eingaben eines Bildes das nächste nicht verändern. Der Browser ruft die
 * Demo unter https://werkbank.example.local auf (umgeleitet auf die Adresse oben), damit Bilder
 * mit eingesetzter Werkbank-Adresse keinen lokalen Port zeigen.
 */
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

const BASE = (process.argv[2] ?? 'http://localhost:5176').replace(/\/$/, '');
const ORIGIN = 'https://werkbank.example.local';
const OUT = process.argv[3] ?? '../docs/screenshots';
const ONLY = (process.env.ONLY ?? '').split(',').map((x) => x.trim()).filter(Boolean);
const wanted = (name) => !ONLY.length || ONLY.some((p) => name.startsWith(p));
const NOW = new Date('2026-12-10T10:15:00+01:00');

/** Bildliste: name, Pfad, Optionen (as: uhd|lead|extern, flags, dark, mobile, w, h, full), Schritte */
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
const toastGone = (p, text) => p.getByText(text).first().waitFor({ state: 'hidden', timeout: 8000 }).catch(() => {});
const tlTop = (p) => scrollToEl(p, p.getByRole('button', { name: 'Woche', exact: true }), 100);

// ================================================================ Rollen, Oberfläche, Start
shot('36-uhd-ansicht', '/lager', { as: 'uhd' });
shot('75-abteilungsleiter-uptime-lesen', '/uptime', { as: 'lead' }, async (p) => { await click(p, /Service-Portal/); });
shot('71-abteilungsleiter-werkzeuge', '/werkzeuge', { as: 'lead' });
shot('02-uptime-dunkel', '/uptime', { dark: true });
shot('78-suche', '/', async (p) => { await p.keyboard.press('Control+k'); await pause(p); await p.keyboard.type('srv-db', { delay: 30 }); await pause(p, 500); });
shot('38-startseite', '/');
shot('100-startseite-anpassen', '/', async (p) => { await click(p, 'Startseite anpassen'); });
shot('211-startseite-abteilungsleitung', '/', { as: 'lead' });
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
shot('247-aufgaben-anwesenheit', '/aufgaben', async (p) => { await click(p, 'Anwesenheit einblenden'); await pause(p, 600); });
shot('248-zeitstrahl-anwesenheit', '/aufgaben/zeitstrahl', async (p) => { await click(p, 'Anwesenheit einblenden'); await pause(p, 600); await scrollToEl(p, p.getByRole('button', { name: 'Anwesenheit ausblenden' }), 100); });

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
  await p.fill('#w-start', '2026-12-15T18:00');
  await p.fill('#w-end', '2026-12-15T20:00');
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
shot('25-tresor-code-einrichten', '/vault', { flags: 'einrichten' });
shot('24-tresor-gesperrt', '/vault', { flags: 'gesperrt' });
shot('26-tresor-totp-zugaenge', '/vault', { flags: 'gesperrt' }, async (p) => {
  await p.locator('main input').first().fill('123456');
  await click(p, 'Entsperren');
  await click(p, 'TOTP-Zugänge');
});
shot('168-openbao-einrichten', '/vault', { flags: 'openbao-neu' }, async (p) => {
  await p.getByRole('checkbox').first().check();
  await p.locator('main input[inputmode="numeric"], main input[autocomplete="one-time-code"]').last().fill('123456').catch(() => {});
});
shot('169-openbao-schluesselteile', '/vault', { flags: 'openbao-neu' }, async (p) => {
  await p.getByRole('checkbox').first().check();
  await p.locator('main input[inputmode="numeric"], main input[autocomplete="one-time-code"]').last().fill('123456').catch(() => {});
  await click(p, 'OpenBao jetzt einrichten', { wait: 1200 });
  for (const i of [0, 1]) await p.getByRole('checkbox', { name: /übergeben/ }).nth(i).check();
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
  args: ['--lang=de-DE', `--host-resolver-rules=MAP ${new URL(ORIGIN).hostname} 127.0.0.1`],
  env: { ...process.env, LANGUAGE: 'de', LANG: 'de_DE.UTF-8', NO_PROXY: noProxy, no_proxy: noProxy },
};
// Nur der volle Chromium (neuer Headless-Modus) zeigt Datumsfelder als tt.mm.jjjj
if (!(await fetch(BASE).then((r) => r.ok, () => false))) { console.error(`Die Demo antwortet nicht unter ${BASE} – läuft „vite preview“?`); process.exit(1); }
const browser = await chromium.launch({ channel: 'chromium', ...launchOpts }).catch(() => chromium.launch(launchOpts));
mkdirSync(OUT, { recursive: true });
const failed = [];
for (const s of SHOTS) {
  if (!wanted(s.name)) continue;
  const viewport = s.mobile ? { width: 390, height: 844 } : { width: s.w ?? 1440, height: s.h ?? 960 };
  const context = await browser.newContext({
    viewport, deviceScaleFactor: 2, locale: 'de-DE', timezoneId: 'Europe/Berlin', colorScheme: s.dark ? 'dark' : 'light',
    isMobile: !!s.mobile, hasTouch: !!s.mobile, reducedMotion: 'reduce',
  });
  await context.clock.setFixedTime(NOW);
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
    await page.screenshot({ path: join(OUT, `${s.name}.png`), fullPage: !!s.full });
    console.log(`✓ ${s.name}`);
  } catch (e) {
    failed.push(s.name);
    console.log(`✗ ${s.name}: ${String(e).split('\n')[0].slice(0, 200)}`);
  }
  await context.close();
}
await browser.close();
if (failed.length) { console.log(`\n${failed.length} Bild(er) fehlgeschlagen: ${failed.join(', ')}`); process.exitCode = 1; }

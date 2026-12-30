import { describe, expect, it } from 'vitest';
import { highlightLine, isPrompt } from '../src/util/termHighlight';

const tok = (s: string) => highlightLine(s).sort((a, b) => a.start - b.start).map((t) => `${t.kind}:${s.slice(t.start, t.end)}`);

describe('Hervorhebung im Terminal', () => {
  it('Prompt von AlmaLinux und Debian samt Befehl', () => {
    expect(tok('[borg@srv-db01 ~]$ sudo dnf -y upgrade | tail -4')).toEqual(
      ['dim:[', 'user:borg', 'dim:@', 'host:srv-db01', 'dim: ', 'dir:~', 'dim:]', 'mark:$', 'sudo:sudo', 'cmd:dnf', 'opt:-y', 'op:|', 'cmd:tail', 'opt:-4']);
    expect(tok('root@web:/etc# LANG=C grep "a b" /etc/hosts && echo $HOME')).toEqual(
      ['root:root', 'dim:@', 'host:web', 'dim::', 'dir:/etc', 'root:#', 'key:LANG=C', 'cmd:grep', 'str:"a b"', 'path:/etc/hosts', 'op:&&', 'cmd:echo', 'key:$HOME']);
  });
  it('normale Ausgabe ist kein Prompt', () => {
    for (const s of ['Mail an admin@example.org: 5 $', 'Preis: 5 $', '-rw-r--r-- 1 root root 5 x', '']) expect(isPrompt(s)).toBe(false);
  });
  it('Fehler, Warnungen und Erfolge; „0 failed“ und Namen wie fail2ban zählen nicht', () => {
    expect(tok('Permission denied')).toEqual(['err:denied']);
    expect(tok('0 failed, 3 passed')).toEqual(['num:0', 'num:3', 'ok:passed']);
    expect(tok('fail2ban error.log --failed keine Fehler')).toEqual([]);
    expect(tok('Zugriff verweigert.')).toEqual(['err:verweigert']);
    expect(tok('inactive (dead)')).toEqual(['warn:inactive', 'warn:dead']);
  });
  it('df: Füllstand nach Höhe, Kopfzeile am Stück', () => {
    expect(tok('/dev/sda1 40G 38G 95% /var')).toEqual(['path:/dev/sda1', 'num:40G', 'num:38G', 'err:95%', 'path:/var']);
    expect(tok('/dev/sda1 28% /')).toEqual(['path:/dev/sda1', 'ok:28%']);
    expect(tok('  UNIT LOAD ACTIVE SUB DESCRIPTION')).toEqual(['head:UNIT LOAD ACTIVE SUB DESCRIPTION']);
  });
  it('Adressen, Zeiten, Versionen', () => {
    expect(tok('inet 10.20.30.30/24 fe80::1/64')).toEqual(['ip:10.20.30.30/24', 'ip:fe80::1/64']);
    expect(tok('Dec 30 11:47:12 srv sshd[204]: port 22')).toEqual(['date:Dec 30 11:47:12', 'num:204', 'num:22']);
    expect(tok('2026-12-30T10:00:00Z kernel 6.12.0-124.el10 https://a.de/x?y=1')).toEqual(['date:2026-12-30T10:00:00Z', 'ver:6.12.0-124.el10', 'url:https://a.de/x?y=1']);
  });
  it('Port hinter einem Namen ist keine Uhrzeit, der Punkt eines ausgefallenen Dienstes ist rot', () => {
    expect(tok('srv-backup01:22').some((x) => x.startsWith('date'))).toBe(false);
    expect(tok('● a.service loaded failed')[0]).toBe('err:●');
    expect(tok('● a.service active')[0]).toBe('ok:●');
  });
  it('lange Zeilen bleiben schnell', () => {
    const t0 = performance.now();
    for (const s of ['a/'.repeat(1000), '1.'.repeat(1000), 'a:'.repeat(1000), '"'.repeat(2000), '='.repeat(2000), '/a'.repeat(1000), '[a@b '.repeat(400)]) highlightLine(s);
    expect(performance.now() - t0).toBeLessThan(400);
  });
});

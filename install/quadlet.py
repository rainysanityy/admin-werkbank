#!/usr/bin/env python3
# =============================================================================
#  Compose → Podman-Quadlet (rootless, systemd-Benutzerdienste)
#
#  Die Compose-Dateien bleiben die einzige Beschreibung der Dienste (Entwicklung und CI nutzen sie
#  weiter mit Docker). Für den Betrieb auf AlmaLinux erzeugt dieses Skript daraus Quadlet-Units
#  (~/.config/containers/systemd/<projekt>/) und baut die Images mit "podman build".
#
#  Aufruf (als Dienstkonto, im Projektordner mit .env):
#    quadlet.py [--dir DIR] [--project NAME] [--out DIR] units      Units schreiben (veraltete entfernen)
#    quadlet.py ... build [--pull] [DIENST …]                       Images bauen (podman build)
#    quadlet.py ... pull                                            fremde Images laden (ohne build)
#    quadlet.py ... services                                        Dienste in Startreihenfolge
#    quadlet.py ... config                                          aufgelöste Konfiguration (JSON)
#
#  Unterstützt die in den Repos benutzte Teilmenge von Compose: services (image, build, environment,
#  volumes, tmpfs, secrets, networks, ports, depends_on mit condition, healthcheck, user, read_only,
#  cap_drop/cap_add, security_opt no-new-privileges, sysctls, command, entrypoint, restart, profiles,
#  deploy.resources.limits, memswap_limit), Netze mit festem Subnetz/internal, benannte Volumes,
#  Secrets aus Dateien, mehrere Dateien (COMPOSE_FILE) mit !override/!reset, Variablen ${A:-b} usw.
#
#  Erweiterung x-quadlet je Dienst:
#    sockets: ["0.0.0.0:8443", …]  systemd-Socket-Aktivierung statt Portweiterleitung. Der Dienst sieht so
#                                   die echte Client-IP (rootless Port-Weiterleitung zeigt sonst eine interne
#                                   Adresse). Die Sockets werden in dieser Reihenfolge ab fd 3 übergeben.
#    environment: {…}               zusätzliche Variablen nur im Quadlet-Betrieb (z. B. NGINX: "3;4;")
#    autostart: false               nicht beim Booten starten (Bastion-Cluster: der Wächter startet die
#                                   Werkbank nur auf dem Knoten mit der Leader-Datenbank)
# =============================================================================
import argparse
import hashlib
import json
import os
import re
import shlex
import shutil
import subprocess
import sys

try:
    import yaml
except ImportError:  # pragma: no cover
    sys.exit("python3-pyyaml fehlt (dnf install python3-pyyaml)")


# ----------------------------------------------------------------------------- YAML mit !override/!reset
class Override:
    def __init__(self, v): self.v = v


class Reset:
    def __init__(self, v): self.v = v


class Loader(yaml.SafeLoader):
    pass


def _tag(cls):
    def ctor(loader, node):
        if isinstance(node, yaml.MappingNode):
            return cls(loader.construct_mapping(node, deep=True))
        if isinstance(node, yaml.SequenceNode):
            return cls(loader.construct_sequence(node, deep=True))
        return cls(loader.construct_scalar(node))
    return ctor


Loader.add_constructor('!override', _tag(Override))
Loader.add_constructor('!reset', _tag(Reset))


# ----------------------------------------------------------------------------- Variablen
def read_env_file(path):
    env = {}
    if not os.path.isfile(path):
        return env
    with open(path, encoding='utf-8') as f:
        for line in f:
            line = line.strip()
            if not line or line.startswith('#') or '=' not in line:
                continue
            k, v = line.split('=', 1)
            k = k.strip()
            if k.startswith('export '):
                k = k[7:].strip()
            v = v.strip()
            if len(v) >= 2 and v[0] == v[-1] and v[0] in '"\'':
                v = v[1:-1]
            env[k] = v
    return env


class Interp:
    def __init__(self, env):
        self.env = env

    def __call__(self, s):
        out, i, n = [], 0, len(s)
        while i < n:
            c = s[i]
            if c == '$' and i + 1 < n and s[i + 1] == '$':
                out.append('$'); i += 2; continue
            if c == '$' and i + 1 < n and s[i + 1] == '{':
                j, depth = i + 2, 1
                while j < n and depth:
                    if s[j] == '{': depth += 1
                    elif s[j] == '}': depth -= 1
                    j += 1
                if depth:
                    raise SystemExit(f'Variable ohne schließende Klammer: {s}')
                out.append(self.expr(s[i + 2:j - 1])); i = j; continue
            if c == '$' and i + 1 < n and (s[i + 1].isalpha() or s[i + 1] == '_'):
                m = re.match(r'[A-Za-z_][A-Za-z0-9_]*', s[i + 1:])
                out.append(self.env.get(m.group(0), '')); i += 1 + m.end(); continue
            out.append(c); i += 1
        return ''.join(out)

    def expr(self, e):
        m = re.match(r'([A-Za-z_][A-Za-z0-9_]*)(?:(:?[-?+])(.*))?$', e, re.S)
        if not m:
            raise SystemExit(f'Ungültiger Ausdruck ${{{e}}}')
        name, op, arg = m.group(1), m.group(2), m.group(3) or ''
        val = self.env.get(name)
        unset_or_empty = val is None or val == ''
        if op is None:
            return val or ''
        if op == ':-':
            return self(arg) if unset_or_empty else val
        if op == '-':
            return self(arg) if val is None else val
        if op == ':?':
            if unset_or_empty:
                raise SystemExit(f'{name}: {self(arg) or "fehlt"}')
            return val
        if op == '?':
            if val is None:
                raise SystemExit(f'{name}: {self(arg) or "fehlt"}')
            return val
        if op == ':+':
            return '' if unset_or_empty else self(arg)
        if op == '+':
            return '' if val is None else self(arg)
        return val or ''


def interpolate(obj, it):
    if isinstance(obj, str):
        return it(obj)
    if isinstance(obj, Override):
        return Override(interpolate(obj.v, it))
    if isinstance(obj, Reset):
        return obj
    if isinstance(obj, dict):
        return {k: interpolate(v, it) for k, v in obj.items()}
    if isinstance(obj, list):
        return [interpolate(v, it) for v in obj]
    return obj


# ----------------------------------------------------------------------------- Zusammenführen
REPLACE_KEYS = {'command', 'entrypoint', 'test', 'image', 'user'}


def strip_tags(v):
    if isinstance(v, (Override, Reset)):
        v = v.v
    if isinstance(v, dict):
        return {k: strip_tags(x) for k, x in v.items() if not isinstance(x, Reset)}
    if isinstance(v, list):
        return [strip_tags(x) for x in v]
    return v


def merge(a, b, key=None):
    if isinstance(b, Reset):
        return None
    if isinstance(b, Override):
        return strip_tags(b.v)
    if isinstance(a, dict) and isinstance(b, dict):
        r = dict(a)
        for k, v in b.items():
            if isinstance(v, Reset):
                r.pop(k, None)
            elif k in r:
                m = merge(r[k], v, k)
                if m is None:
                    r.pop(k, None)
                else:
                    r[k] = m
            else:
                r[k] = strip_tags(v)
        return r
    if isinstance(a, list) and isinstance(b, list) and key not in REPLACE_KEYS:
        r = list(a)
        for x in strip_tags(b):
            if x not in r:
                r.append(x)
        return r
    return strip_tags(b)


def load(project_dir, files, env):
    it = Interp(env)
    merged = {}
    for f in files:
        p = f if os.path.isabs(f) else os.path.join(project_dir, f)
        with open(p, encoding='utf-8') as fh:
            data = yaml.load(fh, Loader=Loader) or {}
        data = {k: v for k, v in data.items() if not k.startswith('x-') or k == 'x-quadlet'}
        merged = merge(merged, interpolate(data, it))
    return merged


# ----------------------------------------------------------------------------- Hilfen
def as_list_env(e):
    if e is None:
        return {}
    if isinstance(e, dict):
        return {k: ('' if v is None else str(v)) for k, v in e.items()}
    r = {}
    for x in e:
        k, _, v = str(x).partition('=')
        r[k] = v
    return r


def norm_networks(n):
    if n is None:
        return ['default']
    if isinstance(n, dict):
        return list(n.keys())
    return list(n)


def norm_depends(d):
    if not d:
        return {}
    if isinstance(d, list):
        return {x: 'service_started' for x in d}
    return {k: (v or {}).get('condition', 'service_started') for k, v in d.items()}


def qualify(image):
    first = image.split('/')[0]
    if '/' in image and ('.' in first or ':' in first or first == 'localhost'):
        return image
    if '/' not in image:
        return 'docker.io/library/' + image
    return 'docker.io/' + image


def duration(v):
    return str(v) if v is not None else None


def mem(v):
    return str(v).lower().replace('ib', '').replace('b', '') if v is not None else None


# ----------------------------------------------------------------------------- Projekt
class Project:
    def __init__(self, project_dir, name=None, out=None):
        self.dir = os.path.abspath(project_dir)
        self.env = read_env_file(os.path.join(self.dir, '.env'))
        self.env.update({k: v for k, v in os.environ.items() if k not in ('PWD', 'OLDPWD', '_')})
        files = self.env.get('COMPOSE_FILE') or 'docker-compose.yml'
        sep = self.env.get('COMPOSE_PATH_SEPARATOR', ':')
        self.files = [f for f in files.split(sep) if f]
        self.c = load(self.dir, self.files, self.env)
        self.name = name or self.c.get('name') or self.env.get('COMPOSE_PROJECT_NAME') or os.path.basename(self.dir)
        profiles = set(filter(None, (self.env.get('COMPOSE_PROFILES') or '').split(',')))
        self.services = {}
        for s, d in (self.c.get('services') or {}).items():
            if d is None:
                continue
            p = d.get('profiles')
            if p and not (set(p) & profiles):
                continue
            self.services[s] = d
        home = os.path.expanduser('~')
        self.out = out or os.path.join(home, '.config/containers/systemd', self.name)

    # Pfade relativ zum Projekt
    def path(self, p):
        p = os.path.expanduser(p)
        return os.path.normpath(p if os.path.isabs(p) else os.path.join(self.dir, p))

    def inside(self, p):
        return os.path.commonpath([self.dir, p]) == self.dir

    def unit(self, svc):
        return f'{self.name}-{svc}'

    def image(self, svc):
        d = self.services[svc]
        img = d.get('image') or f'{self.name}-{svc}'
        built = {x.get('image') for x in self.services.values() if x.get('build')}
        if d.get('build') or img in built:
            first = img.split('/')[0]
            if not ('.' in first or ':' in first or first == 'localhost'):
                return 'localhost/' + img
            return img
        return qualify(img)

    def order(self):
        seen, res = set(), []

        def visit(s, stack=()):
            if s in seen:
                return
            if s in stack:
                raise SystemExit(f'Zyklische Abhängigkeit: {" → ".join(stack + (s,))}')
            for dep in norm_depends(self.services[s].get('depends_on')):
                if dep in self.services:
                    visit(dep, stack + (s,))
            seen.add(s); res.append(s)
        for s in self.services:
            visit(s)
        return res

    # Secrets: Dateien außerhalb des Projekts (z. B. CA-Bündel des Hosts) werden ins Projekt kopiert,
    # weil das Dienstkonto fremde Dateien nicht für SELinux umetikettieren darf.
    def secret_file(self, name):
        sec = (self.c.get('secrets') or {}).get(name) or {}
        f = sec.get('file')
        if not f:
            raise SystemExit(f'Secret {name}: nur "file:" wird unterstützt')
        src = self.path(f)
        if self.inside(src):
            return src
        dst_dir = os.path.join(self.dir, 'secrets', '.extern')
        os.makedirs(dst_dir, mode=0o700, exist_ok=True)
        dst = os.path.join(dst_dir, name)
        if os.path.exists(src):
            with open(src, 'rb') as fh:
                data = fh.read()
            old = open(dst, 'rb').read() if os.path.exists(dst) else None
            if old != data:
                if os.path.exists(dst):
                    os.chmod(dst, 0o600)
                with open(dst, 'wb') as fh:
                    fh.write(data)
                os.chmod(dst, 0o444)
        return dst

    # ------------------------------------------------------------------------- Units
    def render(self):
        units = {}
        nets_used, vols_used = set(), set()
        for svc in self.order():
            d = self.services[svc]
            for n in norm_networks(d.get('networks')):
                nets_used.add(n)
        netdefs = self.c.get('networks') or {}
        for n in sorted(nets_used):
            nd = netdefs.get(n) or {}
            if nd.get('external'):
                continue
            lines = ['[Unit]', f'Description={self.name}: Netz {n}', '', '[Network]',
                     f'NetworkName={nd.get("name") or f"{self.name}_{n}"}']
            for cfg in ((nd.get('ipam') or {}).get('config') or []):
                if cfg.get('subnet'):
                    lines.append(f'Subnet={cfg["subnet"]}')
                if cfg.get('gateway'):
                    lines.append(f'Gateway={cfg["gateway"]}')
            if nd.get('internal'):
                lines.append('Internal=true')
            # DNS-Namen der Dienste (aardvark-dns) – wie Docker-Netze
            lines.append('DisableDNS=false')
            units[f'{self.unit(n)}.network'] = '\n'.join(lines) + '\n'

        for svc in self.order():
            d = self.services[svc]
            u = self.unit(svc)
            xq = d.get('x-quadlet') or {}
            sockets = [str(s) for s in (xq.get('sockets') or [])]
            deps = {k: v for k, v in norm_depends(d.get('depends_on')).items() if k in self.services}
            restart = str(d.get('restart') or 'no')
            oneshot = restart == 'no'
            hc = d.get('healthcheck') or {}
            has_hc = bool(hc.get('test')) and not hc.get('disable') and hc.get('test') != ['NONE']

            unit = ['[Unit]', f'Description={self.name}: {svc}']
            req, wants, after = [], [], []
            for dep, cond in deps.items():
                du = self.unit(dep) + '.service'
                after.append(du)
                (req if cond in ('service_healthy', 'service_completed_successfully') else wants).append(du)
            if sockets:
                req.append(f'{u}.socket'); after.append(f'{u}.socket')
            if req:
                unit.append('Requires=' + ' '.join(req))
            if wants:
                unit.append('Wants=' + ' '.join(wants))
            if after:
                unit.append('After=' + ' '.join(after))

            c = ['', '[Container]', f'ContainerName={u}', f'Image={self.image(svc)}']
            # Dienstname als DNS-Name in allen Netzen (wie Compose)
            c.append(f'PodmanArgs=--network-alias={svc}')
            for n in norm_networks(d.get('networks')):
                nd = netdefs.get(n) or {}
                c.append(f'Network={nd["name"]}' if nd.get('external') and nd.get('name') else f'Network={self.unit(n)}.network')
            if d.get('read_only'):
                c.append('ReadOnly=true')
            for so in d.get('security_opt') or []:
                so = str(so)
                if so.startswith('no-new-privileges') and not so.endswith(':false'):
                    c.append('NoNewPrivileges=true')
                else:
                    c.append(f'PodmanArgs=--security-opt={so}')
            for cap in d.get('cap_drop') or []:
                c.append(f'DropCapability={str(cap).lower()}')
            for cap in d.get('cap_add') or []:
                c.append(f'AddCapability={cap}')
            if d.get('user') is not None:
                us, _, gr = str(d['user']).partition(':')
                c.append(f'User={us}')
                if gr:
                    c.append(f'Group={gr}')
            # Umgebung als Datei (keine Probleme mit $, % oder Anführungszeichen in systemd-Zeilen)
            env = as_list_env(d.get('environment'))
            env.update(as_list_env(xq.get('environment')))
            if env:
                for k, v in env.items():
                    if '\n' in v:
                        raise SystemExit(f'{svc}: Variable {k} enthält einen Zeilenumbruch')
                c.append(f'EnvironmentFile=%h/.config/containers/systemd/{self.name}/env/{svc}.env')
            for v in d.get('volumes') or []:
                c.append('Volume=' + self.volume(v, vols_used))
            for name in d.get('secrets') or []:
                if isinstance(name, dict):
                    src, tgt = name['source'], name.get('target') or name['source']
                else:
                    src = tgt = name
                tgt = tgt if tgt.startswith('/') else f'/run/secrets/{tgt}'
                c.append(f'Volume={self.secret_file(src)}:{tgt}:ro,z')
            tm = d.get('tmpfs') or []
            for t in ([tm] if isinstance(tm, str) else tm):
                c.append('Tmpfs=' + self.tmpfs(str(t)))
            sc = d.get('sysctls') or {}
            if isinstance(sc, list):
                sc = dict(str(x).split('=', 1) for x in sc)
            for k, v in sc.items():
                c.append(f'PodmanArgs="--sysctl={k}={v}"')
            sock_ports = {x.rsplit(':', 1)[-1] for x in sockets}
            for p in d.get('ports') or []:
                p = str(p)
                if p.split(':')[-1].split('/')[0] in sock_ports:
                    continue  # kommt per Socket-Aktivierung
                c.append(f'PublishPort={p}')
            lim = (((d.get('deploy') or {}).get('resources') or {}).get('limits') or {})
            if lim.get('cpus'):
                c.append(f'PodmanArgs=--cpus={lim["cpus"]}')
            if lim.get('memory'):
                c.append(f'PodmanArgs=--memory={mem(lim["memory"])}')
            if lim.get('pids'):
                c.append(f'PodmanArgs=--pids-limit={lim["pids"]}')
            if d.get('memswap_limit'):
                c.append(f'PodmanArgs=--memory-swap={mem(d["memswap_limit"])}')
            if d.get('entrypoint') is not None:
                ep = d['entrypoint']
                ep = json.dumps(ep) if isinstance(ep, list) and len(ep) > 1 else (ep[0] if isinstance(ep, list) else ep)
                c.append('PodmanArgs=' + self.sd_quote(f'--entrypoint={ep}'))
            if d.get('command') is not None:
                cmd = d['command']
                c.append('Exec=' + (' '.join(self.sd_quote(x) for x in cmd) if isinstance(cmd, list) else cmd))
            if has_hc:
                t = hc['test']
                if isinstance(t, list):
                    if t[0] == 'CMD-SHELL':
                        c.append('HealthCmd=' + self.sd_escape(t[1]))
                    else:
                        c.append('HealthCmd=' + self.sd_escape(json.dumps(t[1:] if t[0] == 'CMD' else t)))
                else:
                    c.append('HealthCmd=' + self.sd_escape(t))
                for k, q in (('interval', 'HealthInterval'), ('timeout', 'HealthTimeout'),
                             ('start_period', 'HealthStartPeriod')):
                    if hc.get(k):
                        c.append(f'{q}={duration(hc[k])}')
                if hc.get('retries'):
                    c.append(f'HealthRetries={hc["retries"]}')
                # systemd meldet den Dienst erst als gestartet, wenn er healthy ist (depends_on: service_healthy)
                c.append('Notify=healthy')
            c.append('LogDriver=journald')
            c.append(f'Label=io.werkbank.compose.project={self.name}')
            c.append(f'Label=io.werkbank.compose.service={svc}')

            s = ['', '[Service]']
            if oneshot:
                s += ['Type=oneshot', 'RemainAfterExit=yes', 'Restart=no']
            else:
                s.append('Restart=on-failure' if restart.startswith('on-failure') else 'Restart=always')
                s.append('RestartSec=5')
            s.append('TimeoutStartSec=900')
            s.append('TimeoutStopSec=60')
            autostart = xq.get('autostart', True) not in (False, 'false', 'no', '0', 0)
            inst = ['', '[Install]', 'WantedBy=default.target'] if autostart else []
            units[f'{u}.container'] = '\n'.join(unit + c + s + inst) + '\n'
            if env:
                units[f'env/{svc}.env'] = ''.join(f'{k}={v}\n' for k, v in env.items())
            if sockets:
                sk = ['[Unit]', f'Description={self.name}: {svc} (Sockets, echte Client-IP)', '', '[Socket]']
                sk += [f'ListenStream={x}' for x in sockets]
                if autostart:
                    sk += ['', '[Install]', 'WantedBy=sockets.target']
                units[f'{u}.socket'] = '\n'.join(sk) + '\n'

        voldefs = self.c.get('volumes') or {}
        for v in sorted(vols_used):
            vd = voldefs.get(v) or {}
            if vd.get('external'):
                continue
            units[f'{self.unit(v)}.volume'] = '\n'.join([
                '[Unit]', f'Description={self.name}: Volume {v}', '', '[Volume]',
                f'VolumeName={vd.get("name") or f"{self.name}_{v}"}']) + '\n'
        return units

    @staticmethod
    def sd_escape(v):
        # systemd ersetzt %-Platzhalter in Unit-Dateien
        return str(v).replace('%', '%%')

    @staticmethod
    def sd_quote(v):
        v = str(v).replace('%', '%%')
        if re.fullmatch(r'[A-Za-z0-9_@%+=:,./-]+', v):
            return v
        return '"' + v.replace('\\', '\\\\').replace('"', '\\"') + '"'

    def tmpfs(self, t):
        path, _, opts = t.partition(':')
        out, chown = [], False
        for o in filter(None, opts.split(',')):
            if o.startswith(('uid=', 'gid=')):
                chown = True  # Podman kennt uid=/gid= nicht: "U" gibt den tmpfs dem Container-Nutzer
                continue
            out.append(o)
        if chown:
            out.append('U')
        return path + (':' + ','.join(out) if out else '')

    def volume(self, v, used):
        if isinstance(v, dict):
            src, tgt = v.get('source'), v['target']
            opts = ['ro'] if v.get('read_only') else []
            typ = v.get('type', 'volume')
        else:
            parts = str(v).split(':')
            if len(parts) == 1:
                return parts[0]
            src, tgt = parts[0], parts[1]
            opts = parts[2].split(',') if len(parts) > 2 else []
            typ = 'bind' if src.startswith(('.', '/', '~')) else 'volume'
        if typ == 'volume':
            used.add(src)
            return f'{self.unit(src)}.volume:{tgt}' + (':' + ','.join(opts) if opts else '')
        hp = self.path(src)
        # SELinux: Dateien des Projekts gemeinsam (z) etikettieren – Z (privat) bräche Dateien, die mehrere
        # Container einbinden. Fremde Pfade (z. B. Bericht des root-Timers) etikettiert die Härtung selbst.
        opts = [o for o in opts if o not in ('Z', 'z')]
        if self.inside(hp):
            opts.append('z')
        return f'{hp}:{tgt}' + (':' + ','.join(opts) if opts else '')

    def write_units(self):
        units = self.render()
        os.makedirs(os.path.join(self.out, 'env'), mode=0o700, exist_ok=True)
        os.chmod(os.path.join(self.out, 'env'), 0o700)
        changed = []
        keep = set()
        for rel, content in units.items():
            p = os.path.join(self.out, rel)
            keep.add(os.path.normpath(p))
            old = open(p, encoding='utf-8').read() if os.path.exists(p) else None
            if old != content:
                tmp = p + '.neu'
                with open(tmp, 'w', encoding='utf-8') as fh:
                    fh.write(content)
                os.chmod(tmp, 0o600 if rel.startswith('env/') else 0o644)
                os.replace(tmp, p)
                changed.append(rel)
        for root, _, fl in os.walk(self.out):
            for f in fl:
                p = os.path.normpath(os.path.join(root, f))
                if p not in keep:
                    os.remove(p)
                    changed.append('-' + os.path.relpath(p, self.out))
        state = hashlib.sha256(json.dumps(units, sort_keys=True).encode()).hexdigest()[:12]
        return changed, state

    # ------------------------------------------------------------------------- Images
    def build(self, only=(), pull=False):
        for svc in self.order():
            d = self.services[svc]
            b = d.get('build')
            if not b or (only and svc not in only):
                continue
            if isinstance(b, str):
                b = {'context': b}
            ctx = self.path(b.get('context', '.'))
            cmd = ['podman', 'build', '--layers', '--format', 'docker', '-t', self.image(svc)]
            cmd += ['--pull=newer' if pull else '--pull=missing']
            df = b.get('dockerfile')
            if df:
                cmd += ['-f', df if os.path.isabs(df) else os.path.join(ctx, df)]
            if b.get('target'):
                cmd += ['--target', b['target']]
            for k, v in as_list_env(b.get('args')).items():
                cmd += ['--build-arg', f'{k}={v}']
            for k, v in (b.get('additional_contexts') or {}).items():
                cmd += ['--build-context', f'{k}={self.path(v)}']
            for s in b.get('secrets') or []:
                name = s['source'] if isinstance(s, dict) else s
                cmd += ['--secret', f'id={name},src={self.secret_file(name)}']
            cmd.append(ctx)
            print(f'==> {svc}: podman build ({self.image(svc)})', flush=True)
            r = subprocess.run(cmd)
            if r.returncode:
                raise SystemExit(f'Build von {svc} fehlgeschlagen ({r.returncode})')

    def pull(self):
        for svc in self.order():
            if self.services[svc].get('build'):
                continue
            img = self.image(svc)
            print(f'==> {svc}: podman pull {img}', flush=True)
            r = subprocess.run(['podman', 'pull', '-q', img], stdout=subprocess.DEVNULL)
            if r.returncode:
                raise SystemExit(f'Pull von {img} fehlgeschlagen')


def main():
    ap = argparse.ArgumentParser(description='Compose → Podman-Quadlet')
    ap.add_argument('--dir', default='.')
    ap.add_argument('--project')
    ap.add_argument('--out')
    ap.add_argument('cmd', choices=['units', 'build', 'pull', 'services', 'config', 'image'])
    ap.add_argument('args', nargs='*')
    ap.add_argument('--pull', action='store_true')
    a = ap.parse_args()
    p = Project(a.dir, a.project, a.out)
    if a.cmd == 'units':
        changed, state = p.write_units()
        for c in changed:
            print(c)
        print(f'# {len(changed)} Änderung(en), Stand {state}', file=sys.stderr)
    elif a.cmd == 'build':
        p.build(a.args, a.pull)
    elif a.cmd == 'pull':
        p.pull()
    elif a.cmd == 'services':
        print('\n'.join(p.order()))
    elif a.cmd == 'image':
        print(p.image(a.args[0]))
    else:
        print(json.dumps({'name': p.name, 'files': p.files, 'services': p.services,
                          'networks': p.c.get('networks'), 'volumes': p.c.get('volumes')},
                         indent=2, ensure_ascii=False, default=str))


if __name__ == '__main__':
    main()

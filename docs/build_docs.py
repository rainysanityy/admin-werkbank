#!/usr/bin/env python3
"""
Erzeugt die PDF-Dokumentation aus docs/src/*.md.

Pipeline: Markdown --pandoc--> HTML (M3-Druck-CSS) --Chromium (Playwright)--> PDF
  * Deckblatt separat (ohne Kopf-/Fußzeile)
  * Inhaltsverzeichnis mit Seitenzahlen (2 Durchläufe)
  * PDF-Lesezeichen (Outline) und Metadaten via pypdf
  * Screenshots werden für das PDF verkleinert (Pillow; PDF_IMG_MAX_WIDTH, PDF_IMG_QUALITY)

Voraussetzungen: pandoc >= 3, Python 3.11+, playwright (+ Chromium oder Google Chrome), pypdf, pdfplumber, pillow
  pip install playwright pypdf pdfplumber pillow && playwright install chromium
"""
from __future__ import annotations

import html
import logging
import math
import configparser
import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

import pdfplumber
from playwright.sync_api import sync_playwright
from pypdf import PdfReader, PdfWriter

logging.getLogger("pdfminer").setLevel(logging.ERROR)

ROOT = Path(__file__).resolve().parent
SRC = ROOT / "src"
ASSETS = ROOT / "assets"
OUT = ROOT / "pdf"


def blob(lobes: int, depth: float) -> str:
    pts = []
    for i in range(361):
        t = i / 360 * 2 * math.pi
        r = 0.5 - depth + depth * math.cos(lobes * t)
        pts.append(f"{0.5 + r * math.cos(t):.4f},{0.5 + r * math.sin(t):.4f}")
    return " ".join(pts)


def meta(md: str) -> dict[str, str]:
    m = re.match(r"^---\n(.*?)\n---\n", md, re.S)
    out: dict[str, str] = {}
    if m:
        for line in m.group(1).splitlines():
            k, _, v = line.partition(":")
            out[k.strip()] = v.strip().strip('"')
    return out


PROPS_FILE = ROOT / "eigenschaften.conf"
KEYMAP = {"titel": "title", "untertitel": "subtitle", "einstufung": "classification", "version": "version", "stand": "date",
          "zielgruppe": "audience"}


def properties(name: str, m: dict[str, str]) -> dict[str, str]:
    """Eigenschaften: Front Matter < [allgemein] < [Dokumentname] aus eigenschaften.conf."""
    out = dict(m)
    if PROPS_FILE.exists():
        cp = configparser.ConfigParser(interpolation=None)
        cp.read(PROPS_FILE, encoding="utf-8")
        for sec in ("allgemein", name):
            if cp.has_section(sec):
                for k, v in cp.items(sec):
                    out[KEYMAP.get(k, k)] = v.strip()
    return out


SOFT_BREAKS = ("sicherheits", "konzept", "handbuch", "anleitung", "berechtigungs", "schutz", "verwaltung")


def cover_title(title: str) -> tuple[str, int]:
    """Lange Komposita trennbar machen (weiches Trennzeichen) und Schriftgröße so wählen, dass nichts abgeschnitten wird."""
    words = []
    for w in title.split():
        if len(w) > 15:
            for part in SOFT_BREAKS:
                i = w.lower().find(part, 4)
                if i > 0:
                    w = w[:i] + "\u00ad" + w[i:]
        words.append(w)
    longest = max((len(seg) for w in words for seg in w.split("\u00ad")), default=10)
    size = max(34, min(58, int(560 / (longest * 0.6))))
    return " ".join(words), size


def cover_rows(p: dict[str, str]) -> str:
    rows = [("Version", p.get("version", "")), ("Stand", p.get("date", "")), ("Status", p.get("status", "")),
            ("Verantwortlich", p.get("verantwortlich", "")), ("Freigegeben", " am ".join(x for x in (p.get("freigegeben_von", ""), p.get("freigegeben_am", "")) if x)),
            ("Nächste Prüfung", p.get("naechste_pruefung", "")), ("Zielgruppe", p.get("audience", "")),
            ("Verteiler", p.get("verteiler", "")), ("Gültig für", p.get("gueltig_fuer", ""))]
    return "".join(f'<tr><td class="k">{html.escape(k)}</td><td>{html.escape(v)}</td></tr>' for k, v in rows if v)


def pandoc(args: list[str]) -> None:
    subprocess.run(["pandoc", *args], check=True)


def chrome_path() -> str | None:
    for c in ("google-chrome", "chromium", "chromium-browser"):
        p = shutil.which(c)
        if p:
            return p
    return None


HEADER = (
    '<div style="width:100%;font-family:Inter,sans-serif;font-size:7.5pt;color:#625B71;'
    'padding:0 18mm 0 20mm;display:flex;justify-content:space-between;">'
    '<span>{org} · {title}</span><span>{cls}</span></div>'
)
FOOTER = (
    '<div style="width:100%;font-family:Inter,sans-serif;font-size:7.5pt;color:#625B71;'
    'padding:0 18mm 0 20mm;display:flex;justify-content:space-between;">'
    '<span>Version {version} · Stand {date}</span>'
    '<span>Seite <span class="pageNumber"></span> von <span class="totalPages"></span></span></div>'
)


def norm(s: str) -> str:
    return re.sub(r"\s+", " ", s).strip().lower()


def find_heading_pages(pdf_path: Path, ids: list[str]) -> dict[str, int]:
    """Findet unsichtbare Marker (ZQM<n>QZ) im PDF-Text und liefert Seite je Überschriften-ID."""
    result: dict[str, int] = {}
    with pdfplumber.open(pdf_path) as pdf:
        for pno, p in enumerate(pdf.pages, start=1):
            txt = p.extract_text() or ""
            for mo in re.finditer(r"ZQM(\d+)QZ", txt):
                idx = int(mo.group(1))
                if idx < len(ids) and ids[idx] not in result:
                    result[ids[idx]] = pno
    return result


IMG_MAX_WIDTH = int(os.environ.get("PDF_IMG_MAX_WIDTH", "1600"))
IMG_QUALITY = int(os.environ.get("PDF_IMG_QUALITY", "85"))


def shrink_images(md: str, tmp: Path) -> str:
    """Screenshots für das PDF auf IMG_MAX_WIDTH Pixel Breite verkleinern und als JPEG einbetten.

    Die Aufnahmen liegen in doppelter Auflösung im Repository; unverkleinert wird das Handbuch
    rund 70 MB groß. Ohne Pillow oder mit PDF_IMG_MAX_WIDTH=0 bleiben die Originale.
    """
    if IMG_MAX_WIDTH <= 0:
        return md
    try:
        from PIL import Image
    except ImportError:
        print("   (Pillow fehlt: Bilder werden unverkleinert eingebettet)")
        return md
    out_dir = tmp / "bilder"
    out_dir.mkdir()

    def repl(mo: re.Match[str]) -> str:
        src = (SRC / mo.group(2)).resolve()
        if not src.is_file():
            return mo.group(0)
        dst = out_dir / (src.stem + ".jpg")
        if not dst.exists():
            with Image.open(src) as im:
                im = im.convert("RGB")
                if im.width > IMG_MAX_WIDTH:
                    im = im.resize((IMG_MAX_WIDTH, round(im.height * IMG_MAX_WIDTH / im.width)), Image.LANCZOS)
                im.save(dst, quality=IMG_QUALITY, subsampling=0)
        return f"{mo.group(1)}{dst.as_posix()}{mo.group(3)}"

    return re.sub(r"(!\[[^\]]*\]\()([^)\s]+\.png)(\))", repl, md)


def build(md_path: Path, browser) -> Path:
    md = md_path.read_text(encoding="utf-8")
    name = re.sub(r"^\d+-", "", md_path.stem)
    m = properties(name, meta(md))
    title = m.get("title", name)
    print(f"→ {name}.pdf")

    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        # ---- Deckblatt ------------------------------------------------------
        ctitle, csize = cover_title(title)
        pandoc([str(md_path), f"--template={ASSETS / 'cover.html'}", "-V", f"blob1={blob(9, 0.06)}",
                "-V", f"blob2={blob(6, 0.09)}", "-V", f"cover_title={html.escape(ctitle)}", "-V", f"title_size={csize}",
                "-V", f"cover_sub={html.escape(m.get('subtitle', ''))}", "-V", f"kicker={html.escape(m.get('organisation', 'Admin-Werkbank'))}",
                "-V", f"cover_cls={html.escape(m.get('classification', 'Intern'))}", "-V", f"cover_rows={cover_rows(m)}",
                "-o", str(tmp / "cover.html")])
        # ---- Inhalt ---------------------------------------------------------
        body_md = tmp / md_path.name
        body_md.write_text(shrink_images(md, tmp), encoding="utf-8")
        pandoc([str(body_md), "--from=markdown+fenced_divs+pipe_tables+implicit_figures",
                f"--template={ASSETS / 'body.html'}", f"--css={ASSETS / 'pdf.css'}", "--number-sections",
                "--toc", "--toc-depth=2", f"--resource-path={SRC}", "--embed-resources", "--standalone",
                "-o", str(tmp / "body.html")])
        body_html = (tmp / "body.html").read_text(encoding="utf-8")

        # TOC-Einträge ermitteln (id, Nummer, Titel)
        toc_entries = re.findall(
            r'<a href="#([^"]+)"[^>]*><span class="toc-section-number">([^<]+)</span>\s*(.*?)</a>', body_html, re.S)
        headings = [(i, n.strip(), html.unescape(re.sub(r"<[^>]+>", "", t)).strip()) for i, n, t in toc_entries]

        page = browser.new_page()
        pdf_opts = dict(format="A4", print_background=True, display_header_footer=True,
                        header_template=HEADER.format(org=html.escape(m.get("organisation", "Admin-Werkbank")), title=html.escape(title), cls=html.escape(m.get("classification", "Intern"))),
                        footer_template=FOOTER.format(version=m.get("version", "1.0"), date=html.escape(m.get("date", ""))),
                        margin={"top": "22mm", "bottom": "20mm", "left": "20mm", "right": "18mm"})

        def render(src_html: str, out: Path) -> None:
            (tmp / "render.html").write_text(src_html, encoding="utf-8")
            page.goto((tmp / "render.html").as_uri())
            page.wait_for_load_state("networkidle")
            page.pdf(path=str(out), **pdf_opts)

        # Durchlauf 1: Seitenzahlen über unsichtbare Marker in den Überschriften ermitteln
        ids = [h[0] for h in headings]
        marked = body_html
        for n, hid in enumerate(ids):
            pat = rf'(<section[^>]*\bid="{re.escape(hid)}"[^>]*>\s*<h[1-6][^>]*>|<h[1-6][^>]*\bid="{re.escape(hid)}"[^>]*>)'
            marked = re.sub(pat, rf'\1<span class="mk">ZQM{n}QZ</span>', marked, count=1)
        render(marked, tmp / "pass1.pdf")
        pages = find_heading_pages(tmp / "pass1.pdf", ids)

        # Durchlauf 2: Seitenzahlen ins Inhaltsverzeichnis schreiben
        def add_pg(mo: re.Match[str]) -> str:
            hid = mo.group(1)
            pg = pages.get(hid, "")
            return f'{mo.group(0)}<span class="pg">{pg}</span>'
        nav_start = body_html.index('<nav id="TOC"')
        nav_end = body_html.index('</nav>', nav_start)
        nav = re.sub(r'<a href="#([^"]+)"[^>]*>.*?</a>', add_pg, body_html[nav_start:nav_end], flags=re.S)
        body2 = body_html[:nav_start] + nav + body_html[nav_end:]
        render(body2, tmp / "body.pdf")
        page.close()

        # Deckblatt ohne Kopf-/Fußzeile
        cpage = browser.new_page()
        cpage.goto((tmp / "cover.html").as_uri())
        cpage.pdf(path=str(tmp / "cover.pdf"), format="A4", print_background=True,
                  margin={"top": "0", "bottom": "0", "left": "0", "right": "0"}, page_ranges="1")
        cpage.close()

        # ---- Zusammenführen + Lesezeichen -----------------------------------
        writer = PdfWriter()
        for p in PdfReader(str(tmp / "cover.pdf")).pages:
            writer.add_page(p)
        body_reader = PdfReader(str(tmp / "body.pdf"))
        for p in body_reader.pages:
            writer.add_page(p)
        parents: dict[int, object] = {}
        for hid, num, t in headings:
            if hid not in pages:
                continue
            level = num.count(".")
            target = pages[hid]  # 1-basiert im Body; Deckblatt = Seite 0
            parent = parents.get(level - 1) if level > 0 else None
            item = writer.add_outline_item(f"{num} {t}", target, parent=parent)
            parents[level] = item
        writer.add_metadata({
            "/Title": title,
            "/Subject": m.get("subtitle", ""),
            "/Author": m.get("verantwortlich", "") or "Admin-Werkbank · IT-Betrieb",
            "/Keywords": "Admin-Werkbank, OpenBao, Keycloak, BSI, NIST, DSGVO",
            "/Creator": "pandoc + Chromium",
        })
        writer.page_mode = "/UseOutlines"
        OUT.mkdir(exist_ok=True)
        out = OUT / f"{name}.pdf"
        with out.open("wb") as fh:
            writer.write(fh)
        missing = [h[2] for h in headings if h[0] not in pages]
        if missing:
            print(f"   ! ohne Seitenzahl: {missing[:5]}")
        print(f"   {len(writer.pages)} Seiten")
        return out


def main() -> int:
    files = sorted(SRC.glob("*.md"))
    if len(sys.argv) > 1:
        files = [f for f in files if any(a.lower() in f.name.lower() for a in sys.argv[1:])]
    with sync_playwright() as pw:
        exe = chrome_path()
        browser = pw.chromium.launch(executable_path=exe) if exe else pw.chromium.launch()
        for f in files:
            build(f, browser)
        browser.close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

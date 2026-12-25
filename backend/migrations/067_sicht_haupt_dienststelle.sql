-- Wer von der Haupt-Dienststelle welche anderen Dienststellen sieht.
-- Ohne Eintrag sieht eine Person der Haupt-Dienststelle alles, auch neue Dienststellen (Stand vor dieser Migration).
-- Mit Eintrag in site_view_limits sieht sie außer ihren eigenen nur die in site_view_grants genannten.
-- Zwei Quellen: „werkbank“ (Einstellungen → Dienststellen) und „portal“ (Abgleich mit dem Service-Portal). Es gilt immer
-- die engere: Das Portal kann nur einschränken, nie mehr freigeben, als hier eingestellt ist.
SET search_path TO werkbank;

CREATE TABLE site_view_limits (
  sub     TEXT NOT NULL CHECK (char_length(sub) BETWEEN 1 AND 100),
  source  TEXT NOT NULL CHECK (source IN ('werkbank','portal')),
  set_by  TEXT NOT NULL,
  set_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (sub, source)
);
CREATE TABLE site_view_grants (
  sub      TEXT NOT NULL,
  source   TEXT NOT NULL,
  site_id  UUID NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  PRIMARY KEY (sub, source, site_id),
  FOREIGN KEY (sub, source) REFERENCES site_view_limits(sub, source) ON DELETE CASCADE
);

-- Dürfte die Person der Haupt-Dienststelle diese andere Dienststelle ansehen? Reine Werkbank-Dienststellen kennt das Portal
-- nicht: Wer dort eingeschränkt ist, sieht sie nur, wenn sie hier ausdrücklich freigegeben sind.
CREATE FUNCTION site_view_ok(p_sub TEXT, p_site UUID) RETURNS BOOLEAN LANGUAGE sql STABLE AS $$
  SELECT NOT EXISTS (
    SELECT 1 FROM werkbank.site_view_limits l
     WHERE l.sub = p_sub
       AND NOT EXISTS (SELECT 1 FROM werkbank.site_view_grants g WHERE g.sub = l.sub AND g.source = l.source AND g.site_id = p_site)
       AND NOT (l.source = 'portal' AND EXISTS (
             SELECT 1 FROM werkbank.sites s JOIN werkbank.site_view_grants w ON w.site_id = s.id AND w.sub = l.sub AND w.source = 'werkbank'
              WHERE s.id = p_site AND s.portal_id IS NULL)))
$$;

-- Bleibt eine Dienststelle einer eingeschränkten Person verborgen? Für Verweise von Einträgen der Haupt-Dienststelle auf
-- Server, Monitore und Aufgaben anderer Dienststellen. Ohne Einschränkung immer FALSE.
CREATE FUNCTION site_hidden(p_sub TEXT, p_site UUID) RETURNS BOOLEAN LANGUAGE sql STABLE AS $$
  SELECT EXISTS (SELECT 1 FROM werkbank.site_view_limits l WHERE l.sub = p_sub)
     AND NOT werkbank.site_view_ok(p_sub, p_site)
     AND NOT EXISTS (SELECT 1 FROM werkbank.site_admins a WHERE a.sub = p_sub AND a.site_id = p_site)
     AND NOT EXISTS (SELECT 1 FROM werkbank.site_members m WHERE m.sub = p_sub AND m.site_id = p_site)
$$;

REVOKE ALL ON site_view_limits, site_view_grants FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON site_view_limits, site_view_grants TO werkbank_app;

-- Personen der Haupt-Dienststelle ohne Admin-Rolle sehen von den anderen Dienststellen nur noch, was ausdrücklich freigegeben ist
-- (bisher: alles, solange niemand die Sicht einschränkte). Admins der Haupt-Dienststelle bleiben unverändert.
-- Wer im Portal eine Auswahl hat, behält genau diese. Mehr geben Admins unter Einstellungen → Nutzer frei; „Alle“ ist weiterhin
-- „kein Eintrag in site_view_limits“. Neue Personen trägt die Anwendung eingeschränkt ein (routes/sites.ts).
SET search_path TO werkbank;

INSERT INTO site_view_limits (sub, source, set_by)
SELECT m.sub, 'werkbank', 'Update 068' FROM site_members m JOIN sites s ON s.id = m.site_id AND s.is_main
  LEFT JOIN werkbank_people p ON p.sub = m.sub
 WHERE coalesce(p.role, '') <> 'admin'
ON CONFLICT DO NOTHING;

INSERT INTO site_view_grants (sub, source, site_id)
SELECT g.sub, 'werkbank', g.site_id FROM site_view_grants g
  JOIN site_view_limits l ON l.sub = g.sub AND l.source = 'werkbank' AND l.set_by = 'Update 068'
 WHERE g.source = 'portal'
ON CONFLICT DO NOTHING;

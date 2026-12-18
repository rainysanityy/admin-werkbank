-- Anwesenheit: frei eingetragene Namen dem Konto mit genau diesem Namen zuordnen (nur wenn eindeutig),
-- damit eine Person nicht zweimal in der Monatsübersicht erscheint.
WITH acc AS (
  SELECT lower(trim(name)) AS k, min(sub) AS sub FROM werkbank_people
   WHERE role IN ('admin','uhd','lead') GROUP BY lower(trim(name)) HAVING count(*) = 1
)
UPDATE team_calendar t SET person_sub = acc.sub FROM acc
 WHERE t.person_sub IS NULL AND lower(trim(t.person_name)) = acc.k;

WITH acc AS (
  SELECT lower(trim(name)) AS k, min(sub) AS sub FROM werkbank_people
   WHERE role IN ('admin','uhd','lead') GROUP BY lower(trim(name)) HAVING count(*) = 1
)
UPDATE team_calendar t SET deputy_sub = acc.sub FROM acc
 WHERE t.deputy_sub IS NULL AND t.deputy_name <> '' AND lower(trim(t.deputy_name)) = acc.k;

-- Doku liegt jetzt unter Werkzeuge: gespeicherte Links in Onboarding-Checklisten und -Vorlagen nachziehen
-- (die alte Adresse /doku leitet ohnehin weiter)
UPDATE onboarding_steps SET link = '/werkzeuge/doku' || substr(link, 6) WHERE link = '/doku' OR link LIKE '/doku/%';
UPDATE onboarding_templates SET steps = (
  SELECT jsonb_agg(CASE WHEN x->>'link' = '/doku' THEN jsonb_set(x, '{link}', '"/werkzeuge/doku"') ELSE x END ORDER BY n)
    FROM jsonb_array_elements(steps) WITH ORDINALITY AS e(x, n))
 WHERE steps @> '[{"link":"/doku"}]';

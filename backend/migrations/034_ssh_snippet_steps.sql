-- Schnellbefehle übersichtlicher und verkettbar:
--  * category: Gruppe in der Seitenleiste; pinned: als Knopf über dem Terminal
--  * steps: Schritte [{cmd, confirm}], chain: 'and' (&&, bei Fehler stoppen) oder 'seq' (;, immer weiter)
--  * command bleibt als fertige Zeile erhalten (Mehrere Server, Suche)
SET search_path TO werkbank;
ALTER TABLE ssh_snippets ADD COLUMN IF NOT EXISTS category TEXT NOT NULL DEFAULT '' CHECK (char_length(category) <= 40);
ALTER TABLE ssh_snippets ADD COLUMN IF NOT EXISTS pinned BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE ssh_snippets ADD COLUMN IF NOT EXISTS chain TEXT NOT NULL DEFAULT 'and' CHECK (chain IN ('and', 'seq'));
ALTER TABLE ssh_snippets ADD COLUMN IF NOT EXISTS steps JSONB NOT NULL DEFAULT '[]'::jsonb
  CHECK (jsonb_typeof(steps) = 'array' AND jsonb_array_length(steps) <= 20);

-- Bestehende Befehle: jede Zeile ein Schritt, wie bisher nacheinander (;); bleiben als Knopf sichtbar
UPDATE ssh_snippets s SET
  steps = coalesce((SELECT jsonb_agg(jsonb_build_object('cmd', btrim(l), 'confirm', s.confirm) ORDER BY n)
                      FROM regexp_split_to_table(s.command, E'\n') WITH ORDINALITY AS t(l, n) WHERE btrim(l) <> ''),
                   jsonb_build_array(jsonb_build_object('cmd', s.command, 'confirm', s.confirm))),
  chain = 'seq',
  pinned = true,
  command = (SELECT string_agg(btrim(l), '; ' ORDER BY n) FROM regexp_split_to_table(s.command, E'\n') WITH ORDINALITY AS t(l, n) WHERE btrim(l) <> '')
WHERE jsonb_array_length(s.steps) = 0;

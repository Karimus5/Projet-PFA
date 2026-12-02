# Rend les dates de la DÉMONSTRATION réalistes (étape 10, décision utilisateur : script séparé).
#
#   powershell -ExecutionPolicy Bypass -File scripts\shift-demo-dates.ps1
#
# Pourquoi : seed-demo.ps1 crée tout en quelques secondes, donc les délais moyens (prise en charge,
# résolution) affichent 0,0 h. Ce script réécrit les dates PAR SQL, UNIQUEMENT dans les bases de
# démonstration :
#   - claim_db_demo : dates des réclamations des CLIENTS DE DÉMONSTRATION (e-mails du domaine de
#     scripts\demo\demo-data.json), de leur historique, commentaires, pièces jointes et prédictions IA ;
#   - notification_db_demo : dates des notifications de ces réclamations (même décalage) ;
#   - stats_db_demo : lignes claim_stats de ces réclamations SUPPRIMÉES puis reconstruites par la
#     resynchronisation (resolved_at / closed_at gardent le MAXIMUM : une resynchronisation seule
#     conserverait les dates récentes).
# Chaque réclamation reçoit un scénario déterministe : dernière étape il y a 1 à 25 jours, étapes
# humaines espacées de 1 à 23 h, réponses automatiques (IA, historique initial) à quelques secondes.
# Ordre des événements conservé. Une réclamation déjà décalée ne l'est plus jamais (table témoin
# demo_date_shift dans claim_db_demo, ignorée par Flyway et Hibernate).
#
# Refus : plateforme hors mode démo, base sans suffixe _demo (contrôle par Assert-DemoDatabase).
# Confirmation : taper OUI. Les bases de travail ne sont jamais ouvertes par ce script.

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'lib\Common.ps1')
Assert-DemoMode

$claimDb = 'claim_db_demo'; $authDb = 'auth_db_demo'; $notifDb = 'notification_db_demo'; $statsDb = 'stats_db_demo'
foreach ($db in $claimDb, $authDb, $notifDb, $statsDb) { Assert-DemoDatabase $db }
$cfg = Read-DotEnv
$data = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'demo\demo-data.json'), [Text.Encoding]::UTF8) | ConvertFrom-Json
$domain = [string]$data.domain
if ($domain -notmatch '^[a-z0-9.-]+$') { throw "Domaine de démonstration invalide : $domain" }

Write-Host ""
Write-Host "AVERTISSEMENT : ce script RÉÉCRIT des dates par SQL dans les bases de DÉMONSTRATION" -ForegroundColor Yellow
Write-Host "($claimDb, $notifDb, $statsDb) pour les réclamations des clients @$domain." -ForegroundColor Yellow
Write-Host "Les dates affichées ne seront plus les dates réelles de création. Les bases de travail" -ForegroundColor Yellow
Write-Host "(auth_db, claim_db, notification_db, stats_db) ne sont pas touchées." -ForegroundColor Yellow
$answer = Read-Host "Tapez OUI pour continuer"
if ($answer -cne 'OUI') { Write-Host "Annulé : rien n'a été modifié."; exit 1 }

function Invoke-Checked([string]$Db, [string]$Sql, [switch]$Csv) {
  $r = Invoke-Psql $Db $Sql -Csv:$Csv
  if ($r.ExitCode -ne 0) { throw "psql ($Db) : $($r.Error)" }
  $r.Output
}

# 1. Clients de démonstration (ids numériques uniquement).
$ids = @((Invoke-Checked $authDb "SELECT id FROM users WHERE role = 'CLIENT' AND email LIKE '%@$domain';" -Csv) -split "`n" |
  ForEach-Object { $_.Trim() } | Where-Object { $_ -match '^\d+$' })
Write-Check "$($ids.Count) client(s) de démonstration trouvé(s) dans $authDb" ($ids.Count -gt 0)
if (-not $ids.Count) { exit 1 }
$clientList = $ids -join ','

# 2. Décalage dans claim_db_demo (une transaction). La table map garde (réclamation, ancienne date,
# nouvelle date) pour reporter le décalage sur les notifications.
$sql = @"
BEGIN;
CREATE TABLE IF NOT EXISTS demo_date_shift (claim_id BIGINT PRIMARY KEY, shifted_at TIMESTAMPTZ NOT NULL);
CREATE TEMP TABLE target ON COMMIT DROP AS
  SELECT c.id FROM claims c
  WHERE c.client_id IN ($clientList) AND NOT EXISTS (SELECT 1 FROM demo_date_shift s WHERE s.claim_id = c.id);
CREATE TEMP TABLE ev ON COMMIT DROP AS
  SELECT claim_id, src, row_id, ts_old, fixed_gap,
         row_number() OVER (PARTITION BY claim_id ORDER BY ts_old, prio, row_id) AS rn
  FROM (
    SELECT id AS claim_id, 'claim' AS src, id AS row_id, created_at AS ts_old, 0 AS prio, interval '0' AS fixed_gap
      FROM claims WHERE id IN (SELECT id FROM target)
    UNION ALL
    SELECT claim_id, 'history', id, changed_at, 1,
           CASE WHEN old_status IS NULL THEN interval '0'
                WHEN author_role = 'SYSTEM' THEN interval '2 seconds' END
      FROM status_history WHERE claim_id IN (SELECT id FROM target)
    UNION ALL
    SELECT claim_id, 'comment', id, created_at, 2,
           CASE WHEN author_role = 'SYSTEM' THEN interval '3 seconds' END
      FROM claim_comments WHERE claim_id IN (SELECT id FROM target)
    UNION ALL
    SELECT claim_id, 'attachment', id, uploaded_at, 3, interval '3 minutes'
      FROM claim_attachments WHERE claim_id IN (SELECT id FROM target)
    UNION ALL
    SELECT claim_id, 'ai', id, created_at, 1, interval '1 second'
      FROM ai_predictions WHERE claim_id IN (SELECT id FROM target)
    UNION ALL
    SELECT claim_id, 'ai_decided', id, decided_at, 4, NULL
      FROM ai_predictions WHERE decided_at IS NOT NULL AND claim_id IN (SELECT id FROM target)
  ) e;
-- Écart de chaque événement avec le précédent : fixe (automatique) ou 1 à 23 h + minutes (humain).
CREATE TEMP TABLE gaps ON COMMIT DROP AS
  SELECT ev.*,
         CASE WHEN rn = 1 THEN interval '0'
              WHEN fixed_gap IS NOT NULL THEN fixed_gap
              ELSE make_interval(hours => 1 + ((claim_id * 37 + rn * 11) % 23)::int,
                                 mins => ((claim_id * 13 + rn * 7) % 60)::int) END AS gap
  FROM ev;
CREATE TEMP TABLE map ON COMMIT DROP AS
  SELECT g.claim_id, g.src, g.row_id, g.ts_old,
         date_trunc('second', now())
           - make_interval(days => 1 + ((g.claim_id * 7) % 25)::int, hours => ((g.claim_id * 5) % 9)::int)
           - (sum(g.gap) OVER (PARTITION BY g.claim_id) - sum(g.gap) OVER (PARTITION BY g.claim_id ORDER BY g.rn)) AS ts_new
  FROM gaps g;
UPDATE claims c SET created_at = m.ts_new FROM map m WHERE m.src = 'claim' AND m.row_id = c.id;
UPDATE claims c SET updated_at = x.last FROM (SELECT claim_id, max(ts_new) AS last FROM map GROUP BY claim_id) x WHERE x.claim_id = c.id;
UPDATE status_history h SET changed_at = m.ts_new FROM map m WHERE m.src = 'history' AND m.row_id = h.id;
UPDATE claim_comments k SET created_at = m.ts_new FROM map m WHERE m.src = 'comment' AND m.row_id = k.id;
UPDATE claim_attachments a SET uploaded_at = m.ts_new FROM map m WHERE m.src = 'attachment' AND m.row_id = a.id;
UPDATE ai_predictions p SET created_at = m.ts_new FROM map m WHERE m.src = 'ai' AND m.row_id = p.id;
UPDATE ai_predictions p SET decided_at = m.ts_new FROM map m WHERE m.src = 'ai_decided' AND m.row_id = p.id;
INSERT INTO demo_date_shift (claim_id, shifted_at) SELECT id, now() FROM target;
SELECT 'MAP|' || claim_id || '|' || to_char(ts_old AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US') || '|' || to_char(ts_new AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US') FROM map;
COMMIT;
"@
$out = Invoke-Checked $claimDb $sql -Csv
$rows = @($out -split "`n" | Where-Object { $_ -like 'MAP|*' } | ForEach-Object {
  $p = $_.Trim().Split('|'); [pscustomobject]@{ claim = [long]$p[1]; old = $p[2]; new = $p[3] }
})
$claims = @($rows | Select-Object -ExpandProperty claim -Unique)
Write-Check "$claimDb : $($claims.Count) réclamation(s) décalée(s) ($($rows.Count) dates réécrites ; déjà décalées ignorées)" $true
if (-not $claims.Count) { Write-Host "Rien de nouveau à décaler." -ForegroundColor Green; exit 0 }

# 3. Notifications : chaque notification suit l'événement de sa réclamation qui la précède.
$values = ($rows | ForEach-Object { "($($_.claim), TIMESTAMPTZ '$($_.old)Z', TIMESTAMPTZ '$($_.new)Z')" }) -join ",`n"
$sql = @"
BEGIN;
CREATE TEMP TABLE map (claim_id BIGINT, ts_old TIMESTAMPTZ, ts_new TIMESTAMPTZ) ON COMMIT DROP;
INSERT INTO map VALUES
$values;
CREATE TEMP TABLE delta ON COMMIT DROP AS
  SELECT n.id, (SELECT m.ts_new - m.ts_old FROM map m
                WHERE m.claim_id = n.claim_id AND m.ts_old <= n.created_at
                ORDER BY m.ts_old DESC LIMIT 1) AS d
  FROM notifications n WHERE n.claim_id IN (SELECT DISTINCT claim_id FROM map);
UPDATE notifications n SET created_at = n.created_at + x.d,
                           read_at = CASE WHEN n.read_at IS NULL THEN NULL ELSE n.read_at + x.d END
  FROM delta x WHERE x.id = n.id AND x.d IS NOT NULL;
SELECT 'COUNT|' || count(*) FROM delta WHERE d IS NOT NULL;
COMMIT;
"@
$out = Invoke-Checked $notifDb $sql -Csv
$n = ($out -split "`n" | Where-Object { $_ -like 'COUNT|*' } | ForEach-Object { $_.Trim().Split('|')[1] }) | Select-Object -First 1
Write-Check "$notifDb : $n notification(s) décalée(s)" $true

# 4. Statistiques : lignes supprimées puis reconstruites par la resynchronisation.
$out = Invoke-Checked $statsDb "DELETE FROM claim_stats WHERE claim_id IN ($($claims -join ','));"
Write-Check "$statsDb : lignes claim_stats de ces réclamations supprimées" $true
$admin = Get-ApiToken $cfg.ADMIN_EMAIL $cfg.ADMIN_PASSWORD
$r = Invoke-Api POST '/api/stats/admin/resync' $admin
$admin = $null
Write-Check "Resynchronisation de stats-service" ($r.Status -eq 200) "(HTTP $($r.Status) : relancer POST /api/stats/admin/resync depuis la page Statistiques)"
if ($r.Status -eq 200) { Write-Info "$($r.Body.claims) réclamations lues : $($r.Body.created) recréées, $($r.Body.updated) corrigées" }

Write-Host ""
if ($script:CheckKo -eq 0) { Write-Host "Dates de démonstration réalistes. Rechargez la page Statistiques." -ForegroundColor Green; exit 0 }
exit 1

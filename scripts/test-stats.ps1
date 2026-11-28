# Test de bout en bout des statistiques (étape 9a, BF24-BF26) via l'API Gateway (http://localhost:8080).
#
# Prérequis : docker compose up -d postgres rabbitmq (base stats_db créée, voir README), puis
# config-server, discovery-service, api-gateway, auth-service, claim-service et stats-service
# démarrés. notification-service et le service IA sont facultatifs.
#
# Lancement depuis la racine du dépôt :
#   powershell -ExecutionPolicy Bypass -File scripts\test-stats.ps1
#
# Déroulé : resynchronisation, comparaison des chiffres de /api/stats avec les listes de
# claim-service, trois réclamations de test traitées (clôture, réaffectation, rejet), mise à jour
# des statistiques par les événements, droits (403 / 401), validation de la période, export CSV,
# resynchronisation idempotente. Chaque vérification affiche OK ou ECHEC ; code de sortie 1 s'il y
# a au moins un ECHEC.
#
# Sécurité : ADMIN_EMAIL et ADMIN_PASSWORD sont lus dans .env et jamais affichés ; les jetons restent
# dans des variables, jamais affichés, et sont effacés à la fin.
# Nettoyage : les agents sont détachés du service Facturation et les comptes de test (@test.ma)
# sont DÉSACTIVÉS (pas d'endpoint de suppression) ; les réclamations de test restent en base (et
# donc dans les statistiques).
#
# Windows PowerShell 5.1 : HttpClient (code HTTP + corps UTF-8 lus directement). Fichier en UTF-8 avec BOM.

$ErrorActionPreference = 'Continue'
$root = Split-Path -Parent $PSScriptRoot
$envPath = Join-Path $root '.env'
if (-not (Test-Path $envPath)) { Write-Host "Fichier .env introuvable : $envPath"; exit 1 }
$cfg = @{}
Get-Content $envPath -Encoding UTF8 | ForEach-Object {
  if ($_ -match '^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$') { $cfg[$Matches[1]] = $Matches[2].Trim().Trim('"').Trim("'") }
}
if (-not $cfg.ADMIN_EMAIL -or -not $cfg.ADMIN_PASSWORD) { Write-Host "ADMIN_EMAIL ou ADMIN_PASSWORD absent de .env"; exit 1 }

$base = 'http://localhost:8080'
Add-Type -AssemblyName System.Net.Http
$http = New-Object System.Net.Http.HttpClient
$http.Timeout = [TimeSpan]::FromSeconds(60)

# Appel HTTP : renvoie { Status (0 = réseau), Body (JSON décodé ou $null), Text, ContentType }.
function Call([string]$Method, [string]$Path, [string]$Token, $Body) {
  $req = New-Object System.Net.Http.HttpRequestMessage((New-Object System.Net.Http.HttpMethod($Method)), "$base$Path")
  if ($Token) { $req.Headers.Authorization = New-Object System.Net.Http.Headers.AuthenticationHeaderValue('Bearer', $Token) }
  if ($null -ne $Body) {
    $json = ConvertTo-Json $Body -Depth 5 -Compress
    $req.Content = New-Object System.Net.Http.StringContent($json, [Text.Encoding]::UTF8, 'application/json')
  }
  try { $res = $http.SendAsync($req).GetAwaiter().GetResult() }
  catch { return [pscustomobject]@{ Status = 0; Body = $null; Text = ''; ContentType = '' } }
  $text = [Text.Encoding]::UTF8.GetString($res.Content.ReadAsByteArrayAsync().GetAwaiter().GetResult())
  $data = $null
  if ($text) { try { $data = ConvertFrom-Json $text } catch { } }
  $type = if ($res.Content.Headers.ContentType) { $res.Content.Headers.ContentType.MediaType } else { '' }
  [pscustomobject]@{ Status = [int]$res.StatusCode; Body = $data; Text = $text; ContentType = $type }
}

$script:ok = 0; $script:ko = 0
function Check([string]$Label, [bool]$Condition, [string]$Detail = '') {
  if ($Condition) { Write-Host "OK     $Label" -ForegroundColor Green; $script:ok++ }
  else { Write-Host "ECHEC  $Label $Detail" -ForegroundColor Red; $script:ko++ }
}
function Info([string]$Text) { Write-Host "       $Text" -ForegroundColor DarkGray }

function Login([string]$Email, [string]$Password) {
  $r = Call POST '/api/auth/login' $null @{ email = $Email; password = $Password }
  if ($r.Status -eq 200) { $r.Body.accessToken } else { $null }
}
# Nombre de réclamations dans claim-service (vu par l'admin), éventuellement pour un statut.
function ClaimCount([string]$Token, [string]$Status) {
  $path = '/api/claims?size=1'
  if ($Status) { $path += "&status=$Status" }
  $r = Call GET $path $Token
  if ($r.Status -eq 200) { [long]$r.Body.totalElements } else { -1 }
}
$statuses = @('NEW', 'CLASSIFIED', 'ASSIGNED', 'IN_PROGRESS', 'RESOLVED', 'CLOSED', 'REJECTED')
# Compare /api/stats (toutes périodes) aux listes de claim-service ; renvoie la liste des écarts.
function CompareWithClaims([string]$Token) {
  $gaps = @()
  $overview = (Call GET '/api/stats/overview' $Token).Body
  $breakdown = (Call GET '/api/stats/breakdown' $Token).Body
  $total = ClaimCount $Token $null
  if ($overview.total -ne $total) { $gaps += "total $($overview.total) / claim-service $total" }
  foreach ($s in $statuses) {
    $inStats = [long](@($breakdown.byStatus | Where-Object { $_.status -eq $s })[0].count)
    $inClaims = ClaimCount $Token $s
    if ($inStats -ne $inClaims) { $gaps += "$s $inStats / claim-service $inClaims" }
  }
  $sumCategories = ($breakdown.byCategory | Measure-Object -Property count -Sum).Sum
  if ($sumCategories -ne $overview.total) { $gaps += "somme des catégories $sumCategories / total $($overview.total)" }
  $sumServices = ($breakdown.byService | Measure-Object -Property count -Sum).Sum
  if ($sumServices -ne $overview.total) { $gaps += "somme des services $sumServices / total $($overview.total)" }
  ,$gaps
}

$client = $null; $agent1 = $null; $agent2 = $null; $svc = $null; $adminToken = $null
try {
  Write-Host "########## 0. Prérequis ##########"
  $adminToken = Login $cfg.ADMIN_EMAIL $cfg.ADMIN_PASSWORD
  Check "Connexion admin (identifiants du .env)" ([bool]$adminToken)
  if (-not $adminToken) { throw "Connexion admin impossible : vérifier que auth-service et la gateway sont démarrés." }
  # Juste après un démarrage, la gateway peut ne pas encore connaître un service (registre Eureka
  # relu toutes les 30 s) : 503 ; on attend jusqu'à 60 s.
  $deadline = (Get-Date).AddSeconds(60)
  do {
    $probeStats = Call GET '/api/stats/overview' $adminToken
    $probeClaims = Call GET '/api/claims/services' $adminToken
    $ready = $probeStats.Status -eq 200 -and $probeClaims.Status -eq 200
    if (-not $ready) { Start-Sleep -Seconds 2 }
  } while (-not $ready -and (Get-Date) -lt $deadline)
  Check "stats-service et claim-service joignables via la gateway" $ready "(stats HTTP $($probeStats.Status), claims HTTP $($probeClaims.Status) ; 503 = service absent d'Eureka)"
  if (-not $ready) { throw "Service indisponible." }

  Write-Host "########## 1. Resynchronisation et comparaison avec claim-service ##########"
  $r = Call POST '/api/stats/admin/resync' $adminToken
  Check "Resynchronisation (POST /api/stats/admin/resync, admin) : HTTP 200" ($r.Status -eq 200) "(HTTP $($r.Status) $($r.Body.message))"
  if ($r.Status -eq 200) { Info "$($r.Body.claims) réclamations lues : $($r.Body.created) créées, $($r.Body.updated) corrigées, $($r.Body.unchanged) à jour, $($r.Body.pages) page(s), $($r.Body.durationMs) ms" }
  $gaps = CompareWithClaims $adminToken
  Check "Après resynchronisation : total et chaque statut = listes de claim-service ; catégories et services sommés = total" ($gaps.Count -eq 0) "($($gaps -join ' ; '))"

  Write-Host "########## 2. Comptes de test ##########"
  $run = Get-Date -Format 'MMddHHmmss'
  $testPwd = 'Test12345!'
  $client = (Call POST '/api/auth/register' $null @{ name = 'Client Stats'; email = "stats.client.$run@test.ma"; password = $testPwd }).Body
  $agent1 = (Call POST '/api/auth/admin/users' $adminToken @{ name = 'Agent Stats Un'; email = "stats.agent1.$run@test.ma"; password = $testPwd; role = 'AGENT' }).Body
  $agent2 = (Call POST '/api/auth/admin/users' $adminToken @{ name = 'Agent Stats Deux'; email = "stats.agent2.$run@test.ma"; password = $testPwd; role = 'AGENT' }).Body
  $clientToken = Login "stats.client.$run@test.ma" $testPwd
  $agent1Token = Login "stats.agent1.$run@test.ma" $testPwd
  $agent2Token = Login "stats.agent2.$run@test.ma" $testPwd
  Check "Un client et deux agents créés et connectés" ($client.id -and $agent1.id -and $agent2.id -and $clientToken -and $agent1Token -and $agent2Token)
  $svc = @((Call GET '/api/claims/services' $adminToken).Body | Where-Object { $_.name -eq 'Facturation' })[0]
  $cat = @((Call GET '/api/claims/categories' $adminToken).Body | Where-Object { $_.name -eq 'Facturation' })[0]
  $a1 = Call POST "/api/claims/admin/services/$($svc.id)/agents" $adminToken @{ agentId = $agent1.id; agentName = 'Agent Stats Un' }
  $a2 = Call POST "/api/claims/admin/services/$($svc.id)/agents" $adminToken @{ agentId = $agent2.id; agentName = 'Agent Stats Deux' }
  Check "Deux agents rattachés au service Facturation" (($a1.Status -in 200, 201) -and ($a2.Status -in 200, 201))

  $today = (Get-Date).ToString('yyyy-MM-dd')
  $period = "from=$today&to=$today"
  $before = (Call GET "/api/stats/overview?$period" $adminToken).Body
  Info "aujourd'hui avant le scénario : $($before.total) créée(s), $($before.closed) clôturée(s), $($before.rejected) rejetée(s)"

  Write-Host "########## 3. Trois réclamations traitées ##########"
  function NewClaim([string]$Title) {
    $c = (Call POST '/api/claims' $clientToken @{ title = "$Title ($run)"; description = 'Le montant facturé ce mois-ci est le double du montant habituel, merci de vérifier.' }).Body
    $c
  }
  function Classify($Claim) {
    $current = (Call GET "/api/claims/$($Claim.id)" $adminToken).Body
    if ($current.status -eq 'NEW') { [void](Call PUT "/api/claims/$($Claim.id)/classification" $adminToken @{ categoryId = $cat.id; serviceId = $svc.id }) }
  }
  # C1 : affectée à l'agent 1, traitée, résolue, clôturée par le client.
  $c1 = NewClaim 'Statistiques : facture en double'
  Classify $c1
  $steps = @(
    (Call PUT "/api/claims/$($c1.id)/assignment" $adminToken @{ serviceId = $svc.id; agentId = $agent1.id }).Status,
    (Call PATCH "/api/claims/$($c1.id)/status" $agent1Token @{ status = 'IN_PROGRESS' }).Status,
    (Call PATCH "/api/claims/$($c1.id)/status" $agent1Token @{ status = 'RESOLVED' }).Status,
    (Call PATCH "/api/claims/$($c1.id)/status" $clientToken @{ status = 'CLOSED' }).Status)
  Check "R1 : affectée (agent 1), en cours, résolue, clôturée par le client" (@($steps | Where-Object { $_ -ne 200 }).Count -eq 0) "(HTTP $($steps -join ', '))"
  # C2 : affectée à l'agent 1, puis RÉAFFECTÉE à l'agent 2, qui la prend en charge.
  $c2 = NewClaim 'Statistiques : prélèvement inconnu'
  Classify $c2
  $steps = @(
    (Call PUT "/api/claims/$($c2.id)/assignment" $adminToken @{ serviceId = $svc.id; agentId = $agent1.id }).Status,
    (Call PUT "/api/claims/$($c2.id)/assignment" $adminToken @{ serviceId = $svc.id; agentId = $agent2.id }).Status,
    (Call PATCH "/api/claims/$($c2.id)/status" $agent2Token @{ status = 'IN_PROGRESS' }).Status)
  Check "R2 : affectée à l'agent 1, réaffectée à l'agent 2, en cours" (@($steps | Where-Object { $_ -ne 200 }).Count -eq 0) "(HTTP $($steps -join ', '))"
  # C3 : rejetée par l'admin si elle est restée NEW (si le service IA l'a classée, elle reste ouverte).
  $c3 = NewClaim 'Statistiques : demande hors sujet'
  $c3now = (Call GET "/api/claims/$($c3.id)" $adminToken).Body
  $rejected = $false
  if ($c3now.status -eq 'NEW') {
    $rj = Call PATCH "/api/claims/$($c3.id)/status" $adminToken @{ status = 'REJECTED'; note = 'Hors périmètre' }
    $rejected = $rj.Status -eq 200
    Check "R3 : rejetée par l'admin" $rejected "(HTTP $($rj.Status))"
  } else { Info "R3 classée automatiquement par le service IA ($($c3now.status)) : non rejetée, reste ouverte" }

  Write-Host "########## 4. Statistiques mises à jour par les événements ##########"
  $expectedTotal = $before.total + 3
  $expectedRejected = $before.rejected + $(if ($rejected) { 1 } else { 0 })
  $deadline = (Get-Date).AddSeconds(20)
  do {
    $after = (Call GET "/api/stats/overview?$period" $adminToken).Body
    $done = $after.total -eq $expectedTotal -and $after.closed -eq ($before.closed + 1) -and $after.rejected -eq $expectedRejected
    if (-not $done) { Start-Sleep -Milliseconds 500 }
  } while (-not $done -and (Get-Date) -lt $deadline)
  Check "Vue d'ensemble du jour : +3 créées, +1 clôturée$(if ($rejected) { ', +1 rejetée' })" $done "(total $($after.total), clôturées $($after.closed), rejetées $($after.rejected))"
  Check "Délai moyen de résolution et taux de résolution calculés" ($null -ne $after.averageResolutionHours -and $null -ne $after.resolutionRate -and $after.resolutionRate -ge 0 -and $after.resolutionRate -le 1)
  Info "aujourd'hui : prise en charge moyenne $($after.averageTakeChargeHours) h, résolution moyenne $($after.averageResolutionHours) h, taux de résolution $($after.resolutionRate)"

  $deadline = (Get-Date).AddSeconds(10)
  do {
    $agents = (Call GET "/api/stats/agents?$period" $adminToken).Body.agents
    $s1 = @($agents | Where-Object { $_.agentId -eq $agent1.id })[0]
    $s2 = @($agents | Where-Object { $_.agentId -eq $agent2.id })[0]
    $agentsOk = $s1 -and $s2 -and $s1.assigned -eq 1 -and $s1.byStatus.CLOSED -eq 1 -and $s1.openNow -eq 0 -and $s2.assigned -eq 1 -and $s2.byStatus.IN_PROGRESS -eq 1 -and $s2.openNow -eq 1
    if (-not $agentsOk) { Start-Sleep -Milliseconds 500 }
  } while (-not $agentsOk -and (Get-Date) -lt $deadline)
  Check "Par agent : R2 réaffectée comptée pour l'agent 2 (en cours, charge 1), l'agent 1 garde R1 (clôturée)" $agentsOk "(agent 1 : $($s1.assigned) / charge $($s1.openNow) ; agent 2 : $($s2.assigned) / charge $($s2.openNow))"
  Check "Agent 1 : délai moyen de résolution calculé" ($s1 -and $null -ne $s1.averageResolutionHours)

  $bd = (Call GET "/api/stats/breakdown?$period" $adminToken).Body
  $fact = @($bd.byCategory | Where-Object { $_.name -eq 'Facturation' })[0]
  Check "Répartition du jour : catégorie Facturation présente (R1, R2)" ($fact -and $fact.count -ge 2)
  $tl = (Call GET "/api/stats/timeline?$period" $adminToken).Body
  Check "Évolution du jour : un point, créées = total du jour" ($tl.points.Count -eq 1 -and $tl.points[0].created -eq $after.total) "($($tl.points.Count) point(s))"

  Write-Host "########## 5. Droits ##########"
  $rc = Call GET '/api/stats/overview' $clientToken
  $ra = Call GET '/api/stats/overview' $agent1Token
  $rn = Call GET '/api/stats/overview' $null
  $rr = Call POST '/api/stats/admin/resync' $agent1Token
  Check "Client : 403 ; agent : 403 ; sans jeton : 401 ; agent sur la resynchronisation : 403" ($rc.Status -eq 403 -and $ra.Status -eq 403 -and $rn.Status -eq 401 -and $rr.Status -eq 403) "(client $($rc.Status), agent $($ra.Status), anonyme $($rn.Status), resync agent $($rr.Status))"

  Write-Host "########## 6. Période et export CSV ##########"
  $bad1 = Call GET '/api/stats/overview?from=2026-13-01' $adminToken
  $bad2 = Call GET "/api/stats/overview?from=$today&to=2000-01-01" $adminToken
  Check "Période invalide : 400 (date mal formée, « from » après « to »)" ($bad1.Status -eq 400 -and $bad2.Status -eq 400) "($($bad1.Status), $($bad2.Status))"
  $csv = Call GET "/api/stats/export.csv?$period" $adminToken
  Check "Export CSV : HTTP 200, text/csv, en-tête de colonnes" ($csv.Status -eq 200 -and $csv.ContentType -eq 'text/csv' -and $csv.Text.StartsWith('"section","element","indicateur","valeur"')) "(HTTP $($csv.Status), $($csv.ContentType))"
  Check "Export CSV : aucun nom d'agent, aucun e-mail, agents par numéro" (-not $csv.Text.Contains('Agent Stats') -and -not $csv.Text.Contains('@') -and $csv.Text.Contains("Agent n° $($agent2.id)"))

  Write-Host "########## 7. Resynchronisation idempotente ##########"
  $r1 = Call POST '/api/stats/admin/resync' $adminToken
  Info "1re relance : $($r1.Body.created) créées, $($r1.Body.updated) corrigées (dates d'étape alignées sur l'historique), $($r1.Body.unchanged) à jour"
  $r2 = Call POST '/api/stats/admin/resync' $adminToken
  Check "2e relance : rien à créer ni à corriger" ($r2.Status -eq 200 -and $r2.Body.created -eq 0 -and $r2.Body.updated -eq 0) "(créées $($r2.Body.created), corrigées $($r2.Body.updated))"
  $gaps = CompareWithClaims $adminToken
  Check "Chiffres toujours égaux à ceux de claim-service" ($gaps.Count -eq 0) "($($gaps -join ' ; '))"
}
catch {
  Check "Déroulement du scénario" $false "($($_.Exception.Message))"
}
finally {
  Write-Host "########## Nettoyage ##########"
  if ($adminToken) {
    foreach ($a in @($agent1, $agent2)) {
      if ($svc -and $a.id) {
        $r = Call DELETE "/api/claims/admin/services/$($svc.id)/agents/$($a.id)" $adminToken
        Info "agent $($a.id) détaché du service Facturation (HTTP $($r.Status))"
      }
    }
    foreach ($u in @($client, $agent1, $agent2)) {
      if ($u.id) {
        $r = Call PATCH "/api/auth/admin/users/$($u.id)/status" $adminToken @{ active = $false }
        Info "compte de test $($u.id) désactivé (HTTP $($r.Status))"
      }
    }
  }
  Remove-Variable cfg, adminToken, clientToken, agent1Token, agent2Token, testPwd -ErrorAction SilentlyContinue
  $http.Dispose()
  Write-Host ""
  $color = if ($script:ko -eq 0) { 'Green' } else { 'Red' }
  Write-Host "Résultat : $($script:ok) OK, $($script:ko) ECHEC" -ForegroundColor $color
}
if ($script:ko -gt 0) { exit 1 }

# Test de bout en bout des notifications (étape 8a, BF10) via l'API Gateway (http://localhost:8080).
#
# Prérequis : docker compose up -d postgres rabbitmq, puis config-server, discovery-service,
# api-gateway, auth-service, claim-service et notification-service démarrés (voir README).
# Le service IA est facultatif (s'il classe la réclamation, l'étape de classement manuel est sautée).
#
# Lancement depuis la racine du dépôt :
#   powershell -ExecutionPolicy Bypass -File scripts\test-notifications.ps1
#   powershell -ExecutionPolicy Bypass -File scripts\test-notifications.ps1 -BrokerDown
# -BrokerDown ajoute le scénario « RabbitMQ arrêté » : arrête le conteneur reclamations-rabbitmq,
# vérifie que la création reste rapide, le relance et vérifie que les notifications reprennent.
#
# Chaque vérification affiche OK ou ECHEC ; code de sortie 1 s'il y a au moins un ECHEC.
#
# Sécurité : ADMIN_EMAIL et ADMIN_PASSWORD sont lus dans .env et jamais affichés ; les jetons restent
# dans des variables, jamais affichés, et sont effacés à la fin.
# Nettoyage : l'agent est détaché du service Facturation et les trois comptes de test (@test.ma)
# sont DÉSACTIVÉS (auth-service n'a pas d'endpoint de suppression). Les réclamations et
# notifications de test restent en base (aucun endpoint de suppression non plus).
#
# Windows PowerShell 5.1 : les requêtes passent par HttpClient (code HTTP + corps UTF-8 lus
# directement, sans les problèmes d'encodage d'Invoke-RestMethod). Fichier en UTF-8 avec BOM.

param([switch]$BrokerDown)

# Continue : sous PowerShell 5.1, la sortie d'erreur de docker deviendrait sinon une exception.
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
$http.Timeout = [TimeSpan]::FromSeconds(15)

# Appel HTTP : renvoie { Status (0 = réseau), Body (JSON décodé ou $null), Ms (durée) }.
function Call([string]$Method, [string]$Path, [string]$Token, $Body) {
  $req = New-Object System.Net.Http.HttpRequestMessage((New-Object System.Net.Http.HttpMethod($Method)), "$base$Path")
  if ($Token) { $req.Headers.Authorization = New-Object System.Net.Http.Headers.AuthenticationHeaderValue('Bearer', $Token) }
  if ($null -ne $Body) {
    $json = ConvertTo-Json $Body -Depth 5 -Compress
    $req.Content = New-Object System.Net.Http.StringContent($json, [Text.Encoding]::UTF8, 'application/json')
  }
  $watch = [Diagnostics.Stopwatch]::StartNew()
  try { $res = $http.SendAsync($req).GetAwaiter().GetResult() }
  catch { return [pscustomobject]@{ Status = 0; Body = $null; Ms = $watch.ElapsedMilliseconds } }
  $text = [Text.Encoding]::UTF8.GetString($res.Content.ReadAsByteArrayAsync().GetAwaiter().GetResult())
  $watch.Stop()
  $data = $null
  if ($text) { try { $data = ConvertFrom-Json $text } catch { } }
  [pscustomobject]@{ Status = [int]$res.StatusCode; Body = $data; Ms = $watch.ElapsedMilliseconds }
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
# Notifications de l'utilisateur pour une réclamation (les 50 plus récentes).
function ClaimNotifications([string]$Token, $ClaimId) {
  $r = Call GET '/api/notifications?size=50' $Token
  if ($r.Status -ne 200) { return @() }
  @($r.Body.content | Where-Object { $_.claimId -eq $ClaimId })
}
# Attend (consommation asynchrone) une notification d'un type donné pour une réclamation.
function WaitNotification([string]$Token, $ClaimId, [string]$Type, [int]$TimeoutSec = 15) {
  $deadline = (Get-Date).AddSeconds($TimeoutSec)
  do {
    $found = @(ClaimNotifications $Token $ClaimId | Where-Object { $_.type -eq $Type })
    if ($found.Count -gt 0) { return $found[0] }
    Start-Sleep -Milliseconds 500
  } while ((Get-Date) -lt $deadline)
  $null
}
function UnreadCount([string]$Token) {
  $r = Call GET '/api/notifications/unread-count' $Token
  if ($r.Status -eq 200) { [int]$r.Body.count } else { -1 }
}
function NewClaim([string]$Token, [string]$Title) {
  Call POST '/api/claims' $Token @{ title = $Title; description = 'Le montant de ma facture est le double du montant habituel, merci de corriger.' }
}

$c1 = $null; $c2 = $null; $agent = $null; $svc = $null; $adminToken = $null
try {
  Write-Host "########## 0. Prérequis ##########"
  $adminToken = Login $cfg.ADMIN_EMAIL $cfg.ADMIN_PASSWORD
  Check "Connexion admin (identifiants du .env)" ([bool]$adminToken)
  if (-not $adminToken) { throw "Connexion admin impossible : vérifier que auth-service et la gateway sont démarrés." }
  $probe = Call GET '/api/notifications/unread-count' $adminToken
  Check "notification-service joignable via la gateway (GET /api/notifications/unread-count)" ($probe.Status -eq 200) "(HTTP $($probe.Status) ; 503 = service absent d'Eureka)"
  if ($probe.Status -ne 200) { throw "notification-service indisponible." }

  Write-Host "########## 1. Comptes de test ##########"
  $run = Get-Date -Format 'MMddHHmmss'
  $testPwd = 'Test12345!'
  $c1 = (Call POST '/api/auth/register' $null @{ name = 'Client Notif Un'; email = "notif.client1.$run@test.ma"; password = $testPwd }).Body
  $c2 = (Call POST '/api/auth/register' $null @{ name = 'Client Notif Deux'; email = "notif.client2.$run@test.ma"; password = $testPwd }).Body
  $agent = (Call POST '/api/auth/admin/users' $adminToken @{ name = 'Agent Notif'; email = "notif.agent.$run@test.ma"; password = $testPwd; role = 'AGENT' }).Body
  $c1Token = Login "notif.client1.$run@test.ma" $testPwd
  $c2Token = Login "notif.client2.$run@test.ma" $testPwd
  $agentToken = Login "notif.agent.$run@test.ma" $testPwd
  Check "Deux clients et un agent créés et connectés" ($c1.id -and $c2.id -and $agent.id -and $c1Token -and $c2Token -and $agentToken)
  $svc = @((Call GET '/api/claims/services' $adminToken).Body | Where-Object { $_.name -eq 'Facturation' })[0]
  $cat = @((Call GET '/api/claims/categories' $adminToken).Body | Where-Object { $_.name -eq 'Facturation' })[0]
  $attach = Call POST "/api/claims/admin/services/$($svc.id)/agents" $adminToken @{ agentId = $agent.id; agentName = 'Agent Notif' }
  Check "Agent rattaché au service Facturation" ($attach.Status -eq 201 -or $attach.Status -eq 200) "(HTTP $($attach.Status))"
  Check "Compteurs de départ à 0 (client 1, client 2, agent)" ((UnreadCount $c1Token) -eq 0 -and (UnreadCount $c2Token) -eq 0 -and (UnreadCount $agentToken) -eq 0)

  Write-Host "########## 2. Création : le client est notifié ##########"
  $created = NewClaim $c1Token "Facture de novembre erronée ($run)"
  $claim = $created.Body
  Check "Réclamation créée par le client 1 (HTTP 201)" ($created.Status -eq 201) "(HTTP $($created.Status))"
  Info "réclamation $($claim.id), statut $($claim.status), créée en $($created.Ms) ms"
  $n = WaitNotification $c1Token $claim.id 'CLAIM_CREATED'
  Check "Client 1 : notification CLAIM_CREATED reçue" ($null -ne $n)
  if ($n) { Info "« $($n.message) »" }
  Check "Client 1 : compteur de non lues >= 1" ((UnreadCount $c1Token) -ge 1)

  Write-Host "########## 3. Classement : le client est notifié ##########"
  $current = (Call GET "/api/claims/$($claim.id)" $adminToken).Body
  if ($current.status -eq 'NEW') {
    $r = Call PUT "/api/claims/$($claim.id)/classification" $adminToken @{ categoryId = $cat.id }
    Check "Admin classe la réclamation (NEW -> CLASSIFIED)" ($r.Status -eq 200) "(HTTP $($r.Status))"
  } else { Info "déjà classée automatiquement par le service IA (statut $($current.status))" }
  Check "Client 1 : notification CLAIM_CLASSIFIED reçue" ($null -ne (WaitNotification $c1Token $claim.id 'CLAIM_CLASSIFIED'))

  Write-Host "########## 4. Affectation : l'agent ET le client sont notifiés ##########"
  $r = Call PUT "/api/claims/$($claim.id)/assignment" $adminToken @{ serviceId = $svc.id; agentId = $agent.id }
  Check "Admin affecte la réclamation à l'agent (ASSIGNED)" ($r.Status -eq 200 -and $r.Body.status -eq 'ASSIGNED') "(HTTP $($r.Status))"
  $na = WaitNotification $agentToken $claim.id 'CLAIM_ASSIGNED'
  Check "Agent : notification CLAIM_ASSIGNED reçue" ($null -ne $na)
  if ($na) { Info "« $($na.message) »" }
  Check "Client 1 : notification CLAIM_ASSIGNED reçue" ($null -ne (WaitNotification $c1Token $claim.id 'CLAIM_ASSIGNED'))

  Write-Host "########## 5. Commentaire interne : aucune notification ##########"
  $beforeClient = @(ClaimNotifications $c1Token $claim.id).Count
  $beforeAgent = @(ClaimNotifications $agentToken $claim.id).Count
  $r = Call POST "/api/claims/$($claim.id)/comments" $agentToken @{ content = 'Note interne : vérifier le lot de facturation.'; internal = $true }
  Check "Agent ajoute un commentaire interne" ($r.Status -eq 201) "(HTTP $($r.Status))"
  Start-Sleep -Seconds 3
  Check "Aucune notification créée par le commentaire interne (client et agent)" ((@(ClaimNotifications $c1Token $claim.id).Count -eq $beforeClient) -and (@(ClaimNotifications $agentToken $claim.id).Count -eq $beforeAgent))
  $r = Call POST "/api/claims/$($claim.id)/comments" $agentToken @{ content = 'Nous vérifions votre facture.'; internal = $false }
  Check "Commentaire PUBLIC de l'agent : le client reçoit NEW_COMMENT" ($r.Status -eq 201 -and $null -ne (WaitNotification $c1Token $claim.id 'NEW_COMMENT'))

  Write-Host "########## 6. Traitement par l'agent, clôture par le client ##########"
  $r = Call PATCH "/api/claims/$($claim.id)/status" $agentToken @{ status = 'IN_PROGRESS'; note = 'Prise en charge' }
  Check "Agent : ASSIGNED -> IN_PROGRESS ; client notifié (CLAIM_IN_PROGRESS)" ($r.Status -eq 200 -and $null -ne (WaitNotification $c1Token $claim.id 'CLAIM_IN_PROGRESS'))
  $r = Call PATCH "/api/claims/$($claim.id)/status" $agentToken @{ status = 'RESOLVED'; note = 'Avoir émis' }
  $resolved = WaitNotification $c1Token $claim.id 'CLAIM_RESOLVED'
  Check "Agent : IN_PROGRESS -> RESOLVED ; client notifié (CLAIM_RESOLVED)" ($r.Status -eq 200 -and $null -ne $resolved)
  $r = Call PATCH "/api/claims/$($claim.id)/status" $c1Token @{ status = 'CLOSED'; note = 'Merci' }
  $closed = WaitNotification $agentToken $claim.id 'CLAIM_CLOSED'
  Check "Client : RESOLVED -> CLOSED ; agent notifié (CLAIM_CLOSED)" ($r.Status -eq 200 -and $null -ne $closed)
  if ($closed) { Info "« $($closed.message) »" }
  Check "Le client n'est pas notifié de sa propre clôture" (@(ClaimNotifications $c1Token $claim.id | Where-Object { $_.type -eq 'CLAIM_CLOSED' }).Count -eq 0)

  Write-Host "########## 7. Isolation : un autre client ne voit rien ##########"
  Check "Client 2 : aucune notification sur la réclamation du client 1" (@(ClaimNotifications $c2Token $claim.id).Count -eq 0)
  Check "Client 2 : compteur de non lues = 0" ((UnreadCount $c2Token) -eq 0)
  $r = Call PATCH "/api/notifications/$($resolved.id)/read" $c2Token
  Check "Client 2 : marquer la notification du client 1 comme lue -> 404" ($resolved -and $r.Status -eq 404) "(HTTP $($r.Status))"
  Check "La notification du client 1 est toujours non lue" ($resolved -and (@(ClaimNotifications $c1Token $claim.id | Where-Object { $_.id -eq $resolved.id -and -not $_.read }).Count -eq 1))

  Write-Host "########## 8. Marquer comme lue, tout marquer comme lu ##########"
  $before = UnreadCount $c1Token
  $r = Call PATCH "/api/notifications/$($resolved.id)/read" $c1Token
  Check "Client 1 marque CLAIM_RESOLVED comme lue (read = true, réclamation $($claim.id))" ($r.Status -eq 200 -and $r.Body.read -eq $true -and $r.Body.claimId -eq $claim.id)
  Check "Compteur du client 1 diminué de 1" ((UnreadCount $c1Token) -eq ($before - 1))
  $r = Call PATCH '/api/notifications/read-all' $c1Token
  Check "Tout marquer comme lu : $($r.Body.updated) notification(s), compteur à 0" ($r.Status -eq 200 -and (UnreadCount $c1Token) -eq 0)
  $page = Call GET '/api/notifications?read=false' $c1Token
  Check "Filtre « non lues » vide après « tout marquer »" ($page.Status -eq 200 -and $page.Body.totalElements -eq 0)

  if ($BrokerDown) {
    Write-Host "########## 9. RabbitMQ arrêté puis relancé ##########"
    docker stop reclamations-rabbitmq | Out-Null
    Check "Conteneur reclamations-rabbitmq arrêté" ($LASTEXITCODE -eq 0)
    Start-Sleep -Seconds 2
    $down = NewClaim $c1Token "Pendant la panne du broker ($run)"
    Check "Création pendant l'arrêt du broker : HTTP 201 en moins de 2 s ($($down.Ms) ms)" ($down.Status -eq 201 -and $down.Ms -lt 2000)
    Info "l'événement de cette réclamation est perdu (publication journalisée en WARN par claim-service)"
    docker start reclamations-rabbitmq | Out-Null
    $deadline = (Get-Date).AddSeconds(60)
    # check_port_connectivity (et non ping) : réussit seulement quand le port AMQP accepte les
    # connexions ; ping répond dès que le nœud tourne, quelques dizaines de ms trop tôt.
    do { Start-Sleep -Seconds 2; docker exec reclamations-rabbitmq rabbitmq-diagnostics -q check_port_connectivity 2>$null | Out-Null }
    while ($LASTEXITCODE -ne 0 -and (Get-Date) -lt $deadline)
    Check "Broker relancé et prêt" ($LASTEXITCODE -eq 0)
    $after = NewClaim $c1Token "Après la reprise du broker ($run)"
    Check "Création après la reprise : HTTP 201" ($after.Status -eq 201)
    # notification-service retente la connexion toutes les 5 s : on laisse jusqu'à 45 s.
    Check "Les notifications reprennent : CLAIM_CREATED reçue pour la nouvelle réclamation" ($null -ne (WaitNotification $c1Token $after.Body.id 'CLAIM_CREATED' 45))
  }
}
catch {
  Write-Host "ECHEC  Arrêt du scénario : $($_.Exception.Message)" -ForegroundColor Red
  $script:ko++
}
finally {
  Write-Host "########## Nettoyage ##########"
  if ($adminToken) {
    if ($svc -and $agent.id) {
      $r = Call DELETE "/api/claims/admin/services/$($svc.id)/agents/$($agent.id)" $adminToken
      Info "agent détaché du service Facturation (HTTP $($r.Status))"
    }
    foreach ($u in @($c1, $c2, $agent)) {
      if ($u.id) {
        $r = Call PATCH "/api/auth/admin/users/$($u.id)/status" $adminToken @{ active = $false }
        Info "compte de test $($u.id) désactivé (HTTP $($r.Status))"
      }
    }
  }
  Remove-Variable cfg, adminToken, c1Token, c2Token, agentToken, testPwd -ErrorAction SilentlyContinue
  $http.Dispose()
  Write-Host ""
  $color = if ($script:ko -eq 0) { 'Green' } else { 'Red' }
  Write-Host "Résultat : $($script:ok) OK, $($script:ko) ECHEC" -ForegroundColor $color
}
if ($script:ko -gt 0) { exit 1 }

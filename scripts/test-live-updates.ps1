# Test côté serveur des mises à jour en direct (étape R) via l'API Gateway (http://localhost:8080) :
# ouverture du flux GET /api/claims/{id}/stream, réception des événements, refus d'accès,
# absence de fuite (contenu des commentaires, commentaires internes vers un client), signal de présence.
#
# Prérequis : docker compose up -d postgres rabbitmq, puis config-server, discovery-service,
# api-gateway, auth-service et claim-service démarrés (voir README). Service IA facultatif.
#
# Lancement depuis la racine du dépôt :
#   powershell -ExecutionPolicy Bypass -File scripts\test-live-updates.ps1
#   powershell -ExecutionPolicy Bypass -File scripts\test-live-updates.ps1 -SkipHeartbeat
# -SkipHeartbeat saute l'attente du signal de présence (jusqu'à 35 s).
#
# Chaque vérification affiche OK ou ECHEC ; code de sortie 1 s'il y a au moins un ECHEC.
#
# Sécurité : ADMIN_EMAIL et ADMIN_PASSWORD sont lus dans .env et jamais affichés ; les jetons restent
# dans des variables, jamais affichés (le flux les reçoit dans l'en-tête Authorization, pas dans
# l'URL), et sont effacés à la fin. Les données reçues des flux ne sont jamais affichées en entier.
# Nettoyage : les agents sont détachés du service Facturation et les comptes de test (@test.ma)
# sont DÉSACTIVÉS (pas d'endpoint de suppression) ; la réclamation de test reste en base.
#
# Windows PowerShell 5.1 : HttpClient (corps UTF-8 lus directement) ; le flux est lu ligne par ligne
# avec ReadLineAsync + délai d'attente. Fichier en UTF-8 avec BOM.

param([switch]$SkipHeartbeat)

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
# Client dédié aux flux : pas de délai global (un flux dure jusqu'à 15 min).
$sse = New-Object System.Net.Http.HttpClient
$sse.Timeout = [System.Threading.Timeout]::InfiniteTimeSpan

function Call([string]$Method, [string]$Path, [string]$Token, $Body) {
  $req = New-Object System.Net.Http.HttpRequestMessage((New-Object System.Net.Http.HttpMethod($Method)), "$base$Path")
  if ($Token) { $req.Headers.Authorization = New-Object System.Net.Http.Headers.AuthenticationHeaderValue('Bearer', $Token) }
  if ($null -ne $Body) {
    $json = ConvertTo-Json $Body -Depth 5 -Compress
    $req.Content = New-Object System.Net.Http.StringContent($json, [Text.Encoding]::UTF8, 'application/json')
  }
  try { $res = $http.SendAsync($req).GetAwaiter().GetResult() }
  catch { return [pscustomobject]@{ Status = 0; Body = $null; Text = '' } }
  $text = [Text.Encoding]::UTF8.GetString($res.Content.ReadAsByteArrayAsync().GetAwaiter().GetResult())
  $data = $null
  if ($text) { try { $data = ConvertFrom-Json $text } catch { } }
  [pscustomobject]@{ Status = [int]$res.StatusCode; Body = $data; Text = $text }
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

# --- Flux SSE ---------------------------------------------------------------------------------
# Ouvre un flux : objet { Status, ContentType, Reader, Pending, Raw (lignes reçues), Name, Data, Ended }.
function OpenStream($ClaimId, [string]$Token) {
  $req = New-Object System.Net.Http.HttpRequestMessage([System.Net.Http.HttpMethod]::Get, "$base/api/claims/$ClaimId/stream")
  if ($Token) { $req.Headers.Authorization = New-Object System.Net.Http.Headers.AuthenticationHeaderValue('Bearer', $Token) }
  $req.Headers.Accept.ParseAdd('text/event-stream')
  $req.Headers.Accept.ParseAdd('application/json')
  $s = [pscustomobject]@{ Status = 0; ContentType = ''; Reader = $null; Response = $null; Pending = $null
                          Raw = New-Object System.Collections.Generic.List[string]; Name = $null; Data = ''; Ended = $false; Body = '' }
  try { $res = $sse.SendAsync($req, [System.Net.Http.HttpCompletionOption]::ResponseHeadersRead).GetAwaiter().GetResult() }
  catch { return $s }
  $s.Status = [int]$res.StatusCode
  $s.Response = $res
  if ($res.Content.Headers.ContentType) { $s.ContentType = $res.Content.Headers.ContentType.MediaType }
  if ($res.IsSuccessStatusCode) {
    $stream = $res.Content.ReadAsStreamAsync().GetAwaiter().GetResult()
    $s.Reader = New-Object System.IO.StreamReader($stream, [Text.Encoding]::UTF8)
  } else {
    $s.Body = [Text.Encoding]::UTF8.GetString($res.Content.ReadAsByteArrayAsync().GetAwaiter().GetResult())
  }
  $s
}

# Prochain événement nommé (les « ping » sont comptés à part) : { Event, Data (JSON), Raw } ou $null.
function NextEvent($s, [int]$TimeoutMs = 5000, [switch]$Ping) {
  $deadline = [DateTime]::UtcNow.AddMilliseconds($TimeoutMs)
  while (-not $s.Ended -and $s.Reader) {
    if (-not $s.Pending) { $s.Pending = $s.Reader.ReadLineAsync() }
    $left = [int]([Math]::Max(0, ($deadline - [DateTime]::UtcNow).TotalMilliseconds))
    try { $done = $s.Pending.Wait($left) } catch { $s.Ended = $true; return $null }
    if (-not $done) { return $null }
    $line = $s.Pending.Result
    $s.Pending = $null
    if ($null -eq $line) { $s.Ended = $true; return $null }
    $s.Raw.Add($line)
    if ($line.StartsWith(':')) {
      if ($Ping) { return [pscustomobject]@{ Event = 'ping'; Data = $null; Raw = $line } }
      continue
    }
    if ($line.StartsWith('event:')) { $s.Name = $line.Substring(6).Trim(); continue }
    if ($line.StartsWith('data:')) { $s.Data += $line.Substring(5); continue }
    if ($line -eq '' -and ($s.Name -or $s.Data)) {
      $data = $null
      try { $data = ConvertFrom-Json $s.Data } catch { }
      $evt = [pscustomobject]@{ Event = $s.Name; Data = $data; Raw = $s.Data }
      $s.Name = $null; $s.Data = ''
      if (-not $Ping) { return $evt }
    }
  }
  $null
}
function CloseStream($s) {
  if ($s -and $s.Response) { try { $s.Response.Dispose() } catch { } }
}
# Champs autorisés dans un événement de données.
function IsLight($evt) {
  if (-not $evt -or -not $evt.Data) { return $false }
  $names = @($evt.Data.PSObject.Properties | ForEach-Object { $_.Name })
  @($names | Where-Object { $_ -notin @('type', 'claimId', 'itemId') }).Count -eq 0
}

$c1 = $null; $c2 = $null; $agent = $null; $agent2 = $null; $svc = $null; $adminToken = $null
$streams = @()
try {
  Write-Host "########## 0. Prérequis ##########"
  $adminToken = Login $cfg.ADMIN_EMAIL $cfg.ADMIN_PASSWORD
  Check "Connexion admin (identifiants du .env)" ([bool]$adminToken)
  if (-not $adminToken) { throw "Connexion admin impossible : vérifier que auth-service et la gateway sont démarrés." }
  # Juste après un démarrage, la gateway peut ne pas encore connaître claim-service (registre Eureka
  # relu toutes les 30 s) : 503 ; on attend jusqu'à 60 s.
  $deadline = (Get-Date).AddSeconds(60)
  do {
    $probe = Call GET '/api/claims/services' $adminToken
    if ($probe.Status -ne 200) { Start-Sleep -Seconds 2 }
  } while ($probe.Status -ne 200 -and (Get-Date) -lt $deadline)
  Check "claim-service joignable via la gateway (GET /api/claims/services)" ($probe.Status -eq 200) "(HTTP $($probe.Status) ; 503 = service absent d'Eureka)"
  if ($probe.Status -ne 200) { throw "claim-service indisponible." }

  Write-Host "########## 1. Comptes et réclamation de test ##########"
  $run = Get-Date -Format 'MMddHHmmss'
  $testPwd = 'Test12345!'
  $c1 = (Call POST '/api/auth/register' $null @{ name = 'Client Direct Un'; email = "live.client1.$run@test.ma"; password = $testPwd }).Body
  $c2 = (Call POST '/api/auth/register' $null @{ name = 'Client Direct Deux'; email = "live.client2.$run@test.ma"; password = $testPwd }).Body
  $agent = (Call POST '/api/auth/admin/users' $adminToken @{ name = 'Agent Direct'; email = "live.agent.$run@test.ma"; password = $testPwd; role = 'AGENT' }).Body
  $agent2 = (Call POST '/api/auth/admin/users' $adminToken @{ name = 'Agent Direct Autre'; email = "live.agent2.$run@test.ma"; password = $testPwd; role = 'AGENT' }).Body
  $c1Token = Login "live.client1.$run@test.ma" $testPwd
  $c2Token = Login "live.client2.$run@test.ma" $testPwd
  $agentToken = Login "live.agent.$run@test.ma" $testPwd
  $agent2Token = Login "live.agent2.$run@test.ma" $testPwd
  Check "Deux clients et deux agents créés et connectés" ($c1.id -and $c2.id -and $agent.id -and $agent2.id -and $c1Token -and $c2Token -and $agentToken -and $agent2Token)
  $svc = @((Call GET '/api/claims/services' $adminToken).Body | Where-Object { $_.name -eq 'Facturation' })[0]
  $cat = @((Call GET '/api/claims/categories' $adminToken).Body | Where-Object { $_.name -eq 'Facturation' })[0]
  $attach = Call POST "/api/claims/admin/services/$($svc.id)/agents" $adminToken @{ agentId = $agent.id; agentName = 'Agent Direct' }
  Check "Agent rattaché au service Facturation (le second agent ne l'est pas)" ($attach.Status -eq 201 -or $attach.Status -eq 200) "(HTTP $($attach.Status))"

  $created = Call POST '/api/claims' $c1Token @{ title = "Facture prélevée deux fois ($run)"; description = 'Le montant de ma facture a été prélevé deux fois sur mon compte.' }
  $claim = $created.Body
  Check "Réclamation créée par le client 1" ($created.Status -eq 201) "(HTTP $($created.Status))"
  $current = (Call GET "/api/claims/$($claim.id)" $adminToken).Body
  if ($current.status -eq 'NEW') { [void](Call PUT "/api/claims/$($claim.id)/classification" $adminToken @{ categoryId = $cat.id }) }
  $assign = Call PUT "/api/claims/$($claim.id)/assignment" $adminToken @{ serviceId = $svc.id; agentId = $agent.id }
  Check "Réclamation classée puis affectée à l'agent (ASSIGNED)" ($assign.Status -eq 200 -and $assign.Body.status -eq 'ASSIGNED') "(HTTP $($assign.Status))"
  Info "réclamation $($claim.id)"

  Write-Host "########## 2. Ouverture du flux ##########"
  $sClient = OpenStream $claim.id $c1Token; $streams += $sClient
  $sAgent = OpenStream $claim.id $agentToken; $streams += $sAgent
  $sAdmin = OpenStream $claim.id $adminToken; $streams += $sAdmin
  Check "Client propriétaire, agent affecté et admin : HTTP 200 en text/event-stream" (
    $sClient.Status -eq 200 -and $sAgent.Status -eq 200 -and $sAdmin.Status -eq 200 -and $sClient.ContentType -eq 'text/event-stream') "(HTTP $($sClient.Status) / $($sAgent.Status) / $($sAdmin.Status), $($sClient.ContentType))"
  $readyOk = $true
  foreach ($s in @($sClient, $sAgent, $sAdmin)) {
    $e = NextEvent $s 5000
    if (-not $e -or $e.Event -ne 'ready' -or $e.Data.claimId -ne $claim.id) { $readyOk = $false }
  }
  Check "Chaque flux reçoit « ready » (relayé sans attente par la gateway)" $readyOk

  Write-Host "########## 3. Refus d'accès (mêmes codes que le détail) ##########"
  $detail2 = Call GET "/api/claims/$($claim.id)" $c2Token
  $s2 = OpenStream $claim.id $c2Token; $streams += $s2
  Check "Autre client : flux refusé 404, comme le détail" ($s2.Status -eq 404 -and $detail2.Status -eq 404) "(flux $($s2.Status), détail $($detail2.Status))"
  $sOther = OpenStream $claim.id $agent2Token; $streams += $sOther
  Check "Agent sans lien avec la réclamation : flux refusé 404" ($sOther.Status -eq 404) "(HTTP $($sOther.Status))"
  $sAnon = OpenStream $claim.id $null; $streams += $sAnon
  Check "Sans jeton : 401 à la gateway" ($sAnon.Status -eq 401) "(HTTP $($sAnon.Status))"
  $sBad = OpenStream $claim.id 'jeton.invalide.xyz'; $streams += $sBad
  Check "Jeton invalide : 401 à la gateway" ($sBad.Status -eq 401) "(HTTP $($sBad.Status))"

  Write-Host "########## 4. Commentaire public de l'agent ##########"
  $publicText = "Nous vérifions le double prélèvement ($run-PUB)"
  $watch = [Diagnostics.Stopwatch]::StartNew()
  $pub = Call POST "/api/claims/$($claim.id)/comments" $agentToken @{ content = $publicText; internal = $false }
  $e = NextEvent $sClient 5000
  $watch.Stop()
  Check "Client : « comment-added » reçu en moins de 2 s" ($e -and $e.Event -eq 'comment-added' -and $watch.ElapsedMilliseconds -lt 2000) "($($watch.ElapsedMilliseconds) ms)"
  Info "reçu en $($watch.ElapsedMilliseconds) ms après l'envoi"
  Check "Événement léger : seulement type, claimId, itemId (= id du commentaire)" ((IsLight $e) -and $e.Data.itemId -eq $pub.Body.id)
  $eAdmin = NextEvent $sAdmin 5000
  Check "Admin : « comment-added » reçu" ($eAdmin -and $eAdmin.Event -eq 'comment-added')
  $eAgent = NextEvent $sAgent 5000
  Check "Agent (auteur) : « comment-added » reçu aussi (le frontend évite le doublon)" ($eAgent -and $eAgent.Event -eq 'comment-added')

  Write-Host "########## 5. Commentaire interne de l'agent ##########"
  $secret = "NOTE-INTERNE-$run-SECRET"
  [void](Call POST "/api/claims/$($claim.id)/comments" $agentToken @{ content = $secret; internal = $true })
  $eAdmin = NextEvent $sAdmin 5000
  Check "Admin : « comment-added » reçu pour le commentaire interne" ($eAdmin -and $eAdmin.Event -eq 'comment-added' -and (IsLight $eAdmin))
  $eAgent = NextEvent $sAgent 5000
  Check "Agent : « comment-added » reçu" ($eAgent -and $eAgent.Event -eq 'comment-added')
  $eClient = NextEvent $sClient 3000
  Check "Client : AUCUN événement pour le commentaire interne (3 s d'attente)" ($null -eq $eClient) "(reçu : $($eClient.Event))"
  $clientDetail = Call GET "/api/claims/$($claim.id)" $c1Token
  Check "Client : le détail relu ne contient pas le commentaire interne" ($clientDetail.Status -eq 200 -and -not $clientDetail.Text.Contains($secret))

  Write-Host "########## 6. Changement de statut et affectation ##########"
  [void](Call PATCH "/api/claims/$($claim.id)/status" $agentToken @{ status = 'IN_PROGRESS' })
  $e = NextEvent $sClient 5000
  Check "Client : « status-changed » reçu (ASSIGNED -> IN_PROGRESS)" ($e -and $e.Event -eq 'status-changed' -and (IsLight $e))
  [void](NextEvent $sAgent 2000); [void](NextEvent $sAdmin 2000)
  $re = Call PUT "/api/claims/$($claim.id)/assignment" $adminToken @{ serviceId = $svc.id; agentId = $agent.id }
  $e = NextEvent $sClient 5000
  Check "Client : « assignment-changed » reçu (réaffectation)" ($re.Status -eq 200 -and $e -and $e.Event -eq 'assignment-changed') "(HTTP $($re.Status), reçu : $($e.Event))"

  if (-not $SkipHeartbeat) {
    Write-Host "########## 7. Signal de présence ##########"
    Info "attente d'un « ping » (toutes les 25 s)…"
    $p = NextEvent $sClient 35000 -Ping
    Check "Client : signal de présence reçu (« : ping »)" ($p -and $p.Event -eq 'ping')
  }

  Write-Host "########## 8. Aucune fuite dans les flux ##########"
  foreach ($s in @($sClient, $sAgent, $sAdmin)) { [void](NextEvent $s 500) }
  $allRaw = ($sClient.Raw + $sAgent.Raw + $sAdmin.Raw) -join "`n"
  Check "Aucun texte de commentaire (public ou interne) dans les flux" (-not $allRaw.Contains($publicText) -and -not $allRaw.Contains($secret))
  Check "Le flux du client ne mentionne jamais le commentaire interne" (-not (($sClient.Raw -join "`n").Contains($secret)))
  Check "Aucun jeton ni e-mail dans les flux" (-not $allRaw.Contains('Bearer') -and -not $allRaw.Contains('@test.ma'))
}
catch {
  Check "Déroulement du scénario" $false "($($_.Exception.Message))"
}
finally {
  foreach ($s in $streams) { CloseStream $s }
  Write-Host "########## Nettoyage ##########"
  if ($adminToken) {
    if ($svc -and $agent.id) {
      $r = Call DELETE "/api/claims/admin/services/$($svc.id)/agents/$($agent.id)" $adminToken
      Info "agent détaché du service Facturation (HTTP $($r.Status))"
    }
    foreach ($u in @($c1, $c2, $agent, $agent2)) {
      if ($u.id) {
        $r = Call PATCH "/api/auth/admin/users/$($u.id)/status" $adminToken @{ active = $false }
        Info "compte de test $($u.id) désactivé (HTTP $($r.Status))"
      }
    }
  }
  Remove-Variable cfg, adminToken, c1Token, c2Token, agentToken, agent2Token, testPwd -ErrorAction SilentlyContinue
  $http.Dispose(); $sse.Dispose()
  Write-Host ""
  $color = if ($script:ko -eq 0) { 'Green' } else { 'Red' }
  Write-Host "Résultat : $($script:ok) OK, $($script:ko) ECHEC" -ForegroundColor $color
}
if ($script:ko -gt 0) { exit 1 }

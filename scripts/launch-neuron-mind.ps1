param(
  [string]$AppUrl = "https://ais-pre-3cysbecvm4thgw3c4bg56j-545566137884.europe-west2.run.app",
  [string]$DevAppUrl = "https://ais-dev-3cysbecvm4thgw3c4bg56j-545566137884.europe-west2.run.app",
  [string]$AppDir = (Join-Path (Split-Path -Parent $PSScriptRoot) "app"),
  [switch]$ForceLocal
)

$ErrorActionPreference = "SilentlyContinue"

try {
  [System.Net.ServicePointManager]::SecurityProtocol = [System.Net.SecurityProtocolType]::Tls12 -bor 12288
} catch {
  try { [System.Net.ServicePointManager]::SecurityProtocol = [System.Net.SecurityProtocolType]::Tls12 } catch {}
}
try {
  [System.Net.ServicePointManager]::DefaultConnectionLimit = 32
  [System.Net.ServicePointManager]::Expect100Continue = $false
} catch {}

Add-Type -AssemblyName System.Net.Http

function Find-DesktopAppBrowser {
  $pf = ${env:ProgramFiles}
  $pf86 = ${env:ProgramFiles(x86)}
  $la = ${env:LocalAppData}

  $edgePaths = New-Object System.Collections.Generic.List[string]
  $chromePaths = New-Object System.Collections.Generic.List[string]
  $otherPaths = New-Object System.Collections.Generic.List[string]

  foreach ($base in @($pf86, $pf, $la)) {
    if ([string]::IsNullOrWhiteSpace($base)) { continue }
    $edgePaths.Add((Join-Path $base "Microsoft\Edge\Application\msedge.exe"))
    $edgePaths.Add((Join-Path $base "Microsoft\Edge Beta\Application\msedge.exe"))
    $edgePaths.Add((Join-Path $base "Microsoft\Edge Dev\Application\msedge.exe"))
    $chromePaths.Add((Join-Path $base "Google\Chrome\Application\chrome.exe"))
    $chromePaths.Add((Join-Path $base "Google\Chrome Beta\Application\chrome.exe"))
    $otherPaths.Add((Join-Path $base "BraveSoftware\Brave-Browser\Application\brave.exe"))
    $otherPaths.Add((Join-Path $base "Vivaldi\Application\vivaldi.exe"))
    $otherPaths.Add((Join-Path $base "Chromium\Application\chrome.exe"))
  }

  $preferChrome = $false
  try {
    $progId = (Get-ItemProperty -Path "HKCU:\Software\Microsoft\Windows\Shell\Associations\UrlAssociations\https\UserChoice" -Name "ProgId" -ErrorAction SilentlyContinue).ProgId
    if ($progId -and ($progId -like "ChromeHTML*")) {
      $preferChrome = $true
    }
  } catch {}

  $orderedCandidates = New-Object System.Collections.Generic.List[string]
  if ($preferChrome) {
    foreach ($p in $chromePaths) { $orderedCandidates.Add($p) }
    foreach ($p in $edgePaths) { $orderedCandidates.Add($p) }
  } else {
    foreach ($p in $edgePaths) { $orderedCandidates.Add($p) }
    foreach ($p in $chromePaths) { $orderedCandidates.Add($p) }
  }
  foreach ($p in $otherPaths) { $orderedCandidates.Add($p) }

  foreach ($p in $orderedCandidates) {
    if ($p -and (Test-Path $p)) { return $p }
  }

  $exeOrder = if ($preferChrome) {
    @("chrome.exe", "msedge.exe", "brave.exe", "vivaldi.exe")
  } else {
    @("msedge.exe", "chrome.exe", "brave.exe", "vivaldi.exe")
  }

  foreach ($regBase in @(
    "HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths",
    "HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\App Paths",
    "HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths"
  )) {
    foreach ($exeName in $exeOrder) {
      $keyPath = Join-Path $regBase $exeName
      if (Test-Path $keyPath) {
        $val = (Get-ItemProperty -Path $keyPath -ErrorAction SilentlyContinue).'(default)'
        if ($val -and (Test-Path $val)) { return $val }
      }
    }
  }

  foreach ($clientsBase in @(
    "HKLM:\SOFTWARE\Clients\StartMenuInternet",
    "HKCU:\SOFTWARE\Clients\StartMenuInternet"
  )) {
    if (Test-Path $clientsBase) {
      $clientOrder = if ($preferChrome) {
        @("Google Chrome", "Microsoft Edge", "Brave", "Vivaldi")
      } else {
        @("Microsoft Edge", "Google Chrome", "Brave", "Vivaldi")
      }
      foreach ($clientName in $clientOrder) {
        $cmdKey = Join-Path $clientsBase "$clientName\shell\open\command"
        if (Test-Path $cmdKey) {
          $rawCmd = [string](Get-ItemProperty -Path $cmdKey -ErrorAction SilentlyContinue).'(default)'
          if ($rawCmd -match '^"?([^"]+?\.exe)"?') {
            $exeCandidate = $Matches[1].Trim()
            if ($exeCandidate -and (Test-Path $exeCandidate)) { return $exeCandidate }
          }
        }
      }
    }
  }

  foreach ($cmdName in $exeOrder) {
    $cmd = Get-Command $cmdName -ErrorAction SilentlyContinue
    if ($cmd -and $cmd.Source -and (Test-Path $cmd.Source)) { return $cmd.Source }
  }

  return $null
}

function Test-LocalPortOpen([int]$Port) {
  $client = New-Object System.Net.Sockets.TcpClient
  try {
    $iar = $client.BeginConnect("127.0.0.1", $Port, $null, $null)
    if ($iar.AsyncWaitHandle.WaitOne(35, $false)) {
      $client.EndConnect($iar)
      return $true
    }
    return $false
  } catch {
    return $false
  } finally {
    try { $client.Close() } catch {}
    try { $client.Dispose() } catch {}
  }
}

function Test-RemoteEndpoint([string]$Url) {
  if ([string]::IsNullOrWhiteSpace($Url)) {
    return @{ Reachable = $false; Status = 0; HasApi = $false }
  }
  try {
    $req = [System.Net.HttpWebRequest]::Create($Url)
    $req.Method = "GET"
    $req.Timeout = 2500
    $req.AllowAutoRedirect = $false
    try {
      $resp = [System.Net.HttpWebResponse]$req.GetResponse()
      $code = [int]$resp.StatusCode
      $hasApi = ($resp.Headers["X-Neuron-Api"] -eq "1")
      $resp.Close()
      return @{ Reachable = $true; Status = $code; HasApi = $hasApi }
    } catch [System.Net.WebException] {
      $webEx = $_.Exception
      if ($webEx.Response) {
        $errResp = [System.Net.HttpWebResponse]$webEx.Response
        $code = [int]$errResp.StatusCode
        $errResp.Close()
        return @{ Reachable = $true; Status = $code; HasApi = $false }
      }
      return @{ Reachable = $false; Status = 0; HasApi = $false }
    }
  } catch {
    return @{ Reachable = $false; Status = 0; HasApi = $false }
  }
}

function Open-NeuronWindow([string]$TargetUrl, [string]$BrowserExe, [string]$ProfileDir, [bool]$UseIsolatedProfile = $true) {
  if ($BrowserExe) {
    if ($UseIsolatedProfile -and (-not [string]::IsNullOrWhiteSpace($ProfileDir))) {
      $argLine = "--app=`"$TargetUrl`" --user-data-dir=`"$ProfileDir`" --no-first-run --no-default-browser-check"
    } else {
      $argLine = "--app=`"$TargetUrl`" --no-first-run --no-default-browser-check"
    }
    Start-Process -FilePath $BrowserExe -ArgumentList $argLine
  } else {
    Start-Process $TargetUrl
  }
}

$InstallRoot = Split-Path -Parent $PSScriptRoot
$StateMarkerFile = Join-Path $InstallRoot "last-launch-mode.txt"
$browserExe = Find-DesktopAppBrowser
$ProfileDir = Join-Path $env:LocalAppData "NeuronMind\browser-profile"
New-Item -ItemType Directory -Force -Path $ProfileDir | Out-Null

$CleanBaseUrl = $AppUrl.TrimEnd('/')
$CleanDevUrl = $DevAppUrl.TrimEnd('/')
$OverrideUrlFile = Join-Path $InstallRoot "server-url.txt"
if (Test-Path $OverrideUrlFile -PathType Leaf) {
  $overrideUrl = ([IO.File]::ReadAllText($OverrideUrlFile, [System.Text.Encoding]::UTF8)).Trim().TrimEnd('/')
  if (-not [string]::IsNullOrWhiteSpace($overrideUrl) -and ($overrideUrl -like "http://*/*" -or $overrideUrl -like "https://*")) {
    $CleanBaseUrl = $overrideUrl
  }
}

# If Shared App URL returns 404 (not published yet) while the live Development App URL is reachable,
# open the standalone desktop app window directly against Development App URL using the user's signed-in browser profile.
if (-not $ForceLocal) {
  $preProbe = Test-RemoteEndpoint "${CleanBaseUrl}/api/health"
  if (-not ($preProbe.Status -eq 200 -and $preProbe.HasApi)) {
    if (-not [string]::IsNullOrWhiteSpace($CleanDevUrl)) {
      $devProbe = Test-RemoteEndpoint "${CleanDevUrl}/api/health"
      if ($devProbe.Reachable -and $devProbe.Status -ne 404) {
        try { [IO.File]::WriteAllText($StateMarkerFile, "dev-app") } catch {}
        Open-NeuronWindow -TargetUrl "${CleanDevUrl}/" -BrowserExe $browserExe -ProfileDir $null -UseIsolatedProfile $false
        exit 0
      }
    }
  }
}

# Ensure bundled app/ exists; only fall back to remote URL directly if no local bundle is present
$HasLocalBundle = Test-Path (Join-Path $AppDir "index.html")
if (-not $HasLocalBundle) {
  try { [IO.File]::WriteAllText($StateMarkerFile, "remote-fallback") } catch {}
  Open-NeuronWindow -TargetUrl $CleanBaseUrl -BrowserExe $browserExe -ProfileDir $ProfileDir -UseIsolatedProfile $true
  exit 0
}

# Check if a healthy Neuron Mind desktop bridge is already running on port 41735..41745
$TargetPrefix = $null
$listener = $null
$BoundPort = 41735

for ($p = 41735; $p -le 41745; $p++) {
  if (-not (Test-LocalPortOpen -Port $p)) { continue }
  $testUrl = "http://localhost:${p}/api/desktop-bridge-ping"
  try {
    $ping = Invoke-WebRequest -Uri $testUrl -TimeoutSec 1 -UseBasicParsing
    if ($ping.StatusCode -eq 200 -and $ping.Content -like "*desktop-bridge*") {
      try { [IO.File]::WriteAllText($StateMarkerFile, "local-bridge") } catch {}
      Open-NeuronWindow -TargetUrl "http://localhost:${p}/" -BrowserExe $browserExe -ProfileDir $ProfileDir -UseIsolatedProfile $true
      exit 0
    }
  } catch {}
}

for ($attempt = 0; $attempt -lt 4 -and (-not $listener); $attempt++) {
  for ($p = 41735; $p -le 41745; $p++) {
    foreach ($hostCandidate in @("localhost", "127.0.0.1")) {
      $candidatePrefix = "http://${hostCandidate}:${p}/"
      $tryListener = New-Object System.Net.HttpListener
      try {
        $tryListener.Prefixes.Add($candidatePrefix)
        $tryListener.IgnoreWriteExceptions = $true
        $tryListener.Start()
        $listener = $tryListener
        $TargetPrefix = $candidatePrefix
        $BoundPort = $p
        break
      } catch {
        try { $tryListener.Close() } catch {}
      }
    }
    if ($listener) { break }
  }
  if (-not $listener) {
    Start-Sleep -Milliseconds 250
  }
}

if (-not $listener) {
  try { [IO.File]::WriteAllText($StateMarkerFile, "remote-fallback") } catch {}
  Open-NeuronWindow -TargetUrl $CleanBaseUrl -BrowserExe $browserExe -ProfileDir $ProfileDir -UseIsolatedProfile $true
  exit 0
}

# Build VPN/System-Proxy-aware HttpClient for concurrent /api/* forwarding
$httpHandler = New-Object System.Net.Http.HttpClientHandler
$httpHandler.UseProxy = $true
$httpHandler.UseCookies = $false
$httpHandler.AllowAutoRedirect = $true
try { $httpHandler.MaxConnectionsPerServer = 24 } catch {}
try {
  $sysProxy = [System.Net.WebRequest]::GetSystemWebProxy()
  $sysProxy.Credentials = [System.Net.CredentialCache]::DefaultCredentials
  $httpHandler.Proxy = $sysProxy
} catch {}

$httpClient = New-Object System.Net.Http.HttpClient($httpHandler)
$httpClient.Timeout = [TimeSpan]::FromSeconds(95)

# Open the desktop window immediately against the guaranteed-fast local server
try { [IO.File]::WriteAllText($StateMarkerFile, "local-bridge") } catch {}
Open-NeuronWindow -TargetUrl $TargetPrefix -BrowserExe $browserExe -ProfileDir $ProfileDir -UseIsolatedProfile $true

$mimeMap = @{
  ".html" = "text/html; charset=utf-8"
  ".js" = "application/javascript; charset=utf-8"
  ".mjs" = "application/javascript; charset=utf-8"
  ".css" = "text/css; charset=utf-8"
  ".json" = "application/json; charset=utf-8"
  ".webmanifest" = "application/manifest+json; charset=utf-8"
  ".svg" = "image/svg+xml"
  ".png" = "image/png"
  ".jpg" = "image/jpeg"
  ".jpeg" = "image/jpeg"
  ".jfif" = "image/jpeg"
  ".webp" = "image/webp"
  ".gif" = "image/gif"
  ".ico" = "image/x-icon"
  ".woff2" = "font/woff2"
  ".woff" = "font/woff"
  ".wasm" = "application/wasm"
  ".txt" = "text/plain; charset=utf-8"
}

$idleDeadline = (Get-Date).AddHours(16)

$workerScriptText = @'
param($context, $AppDir, $CleanBaseUrl, $ForceLocal, $httpClient, $mimeMap, $BoundPort, $bridgeState)

$ErrorActionPreference = "SilentlyContinue"

function Write-BridgeJson([System.Net.HttpListenerResponse]$Response, [int]$StatusCode, [string]$JsonBody, [bool]$MarkOffline = $false) {
  try {
    $bytes = [System.Text.Encoding]::UTF8.GetBytes($JsonBody)
    $Response.StatusCode = $StatusCode
    $Response.ContentType = "application/json; charset=utf-8"
    $Response.AddHeader("Cache-Control", "no-store, no-cache, must-revalidate")
    $Response.AddHeader("X-Neuron-Bridge", "1")
    if ($MarkOffline) {
      $Response.AddHeader("X-Neuron-Bridge-Offline", "1")
    }
    $Response.ContentLength64 = $bytes.Length
    $Response.OutputStream.Write($bytes, 0, $bytes.Length)
    $Response.OutputStream.Close()
  } catch {}
}

try {
  $req = $context.Request
  $res = $context.Response
  $rawPath = $req.Url.AbsolutePath
  $reqPath = $rawPath.TrimStart('/')

  if ($reqPath -eq "api/desktop-bridge-ping") {
    $pong = "{`"ok`":true,`"mode`":`"desktop-bridge`",`"port`":$BoundPort}"
    Write-BridgeJson -Response $res -StatusCode 200 -JsonBody $pong -MarkOffline $false
    return
  }

  if ($reqPath -eq "api/desktop-bridge-shutdown") {
    Write-BridgeJson -Response $res -StatusCode 200 -JsonBody '{"ok":true,"shuttingDown":true}' -MarkOffline $false
    if ($bridgeState) {
      $bridgeState.Stop = $true
      try { Start-Sleep -Milliseconds 60 } catch {}
      try { if ($bridgeState.Listener) { $bridgeState.Listener.Stop() } } catch {}
    }
    return
  }

  if ($reqPath -like "api/*" -or $reqPath -eq "api") {
    if ($req.HttpMethod -eq "OPTIONS") {
      $res.StatusCode = 204
      $res.AddHeader("X-Neuron-Bridge", "1")
      $res.OutputStream.Close()
      return
    }

    if ($ForceLocal -or [string]::IsNullOrWhiteSpace($CleanBaseUrl)) {
      Write-BridgeJson -Response $res -StatusCode 503 -JsonBody '{"error":{"code":"OFFLINE_LOCAL_MODE","message":"Neuron Mind is running in offline local desktop mode."}}' -MarkOffline $true
      return
    }

    $targetUri = "${CleanBaseUrl}${rawPath}$($req.Url.Query)"
    $proxyReq = New-Object System.Net.Http.HttpRequestMessage((New-Object System.Net.Http.HttpMethod($req.HttpMethod)), $targetUri)

    if ($req.HasEntityBody) {
      $ms = New-Object System.IO.MemoryStream
      $req.InputStream.CopyTo($ms)
      $bodyBytes = $ms.ToArray()
      $ms.Dispose()
      $proxyReq.Content = New-Object System.Net.Http.ByteArrayContent(,$bodyBytes)
      if ($req.ContentType) {
        try { $proxyReq.Content.Headers.TryAddWithoutValidation("Content-Type", $req.ContentType) | Out-Null } catch {}
      }
    }

    foreach ($hName in @("Authorization", "Accept", "X-Requested-With", "Cache-Control", "Pragma")) {
      $hVal = $req.Headers[$hName]
      if ($hVal) {
        try { $proxyReq.Headers.TryAddWithoutValidation($hName, $hVal) | Out-Null } catch {}
      }
    }

    $timeoutMs = if ($reqPath -eq "api/tools/download-stream" -or $reqPath -eq "api/agent/transcribe") {
      90000
    } elseif ($reqPath -like "api/agent/*") {
      55000
    } else {
      32000
    }
    $cts = New-Object System.Threading.CancellationTokenSource($timeoutMs)

    try {
      $upstreamRes = $httpClient.SendAsync($proxyReq, [System.Net.Http.HttpCompletionOption]::ResponseHeadersRead, $cts.Token).GetAwaiter().GetResult()
      $finalHost = if ($upstreamRes.RequestMessage -and $upstreamRes.RequestMessage.RequestUri) { $upstreamRes.RequestMessage.RequestUri.Host } else { "" }
      $ctVal = if ($upstreamRes.Content.Headers.ContentType) { $upstreamRes.Content.Headers.ContentType.ToString() } else { "" }

      $hasApiHeader = $false
      $apiHeaderVals = $null
      if ($upstreamRes.Headers.TryGetValues("X-Neuron-Api", [ref]$apiHeaderVals)) {
        foreach ($v in $apiHeaderVals) {
          if ($v -eq "1") { $hasApiHeader = $true }
        }
      }

      if ([int]$upstreamRes.StatusCode -eq 404 -and (-not $hasApiHeader)) {
        try { $upstreamRes.Dispose() } catch {}
        Write-BridgeJson -Response $res -StatusCode 404 -JsonBody '{"error":{"code":"BACKEND_NOT_FOUND","message":"The assistant backend endpoint returned 404 at this server URL. Open AI Studio and click Share / Deploy so the Shared App URL is live, then try again."}}' -MarkOffline $false
        return
      }

      if (($finalHost -like "*accounts.google.com*") -or ((-not $hasApiHeader) -and ($ctVal -like "*text/html*"))) {
        try { $upstreamRes.Dispose() } catch {}
        Write-BridgeJson -Response $res -StatusCode 503 -JsonBody '{"error":{"code":"BRIDGE_UPSTREAM_HTML","message":"Remote server returned an HTML login/gateway page to the desktop proxy. Check your network/VPN or ensure the Shared App URL is published in AI Studio."}}' -MarkOffline $true
        return
      }

      $res.StatusCode = [int]$upstreamRes.StatusCode
      $res.ContentType = if ($ctVal) { $ctVal } else { "application/json; charset=utf-8" }
      $res.AddHeader("X-Neuron-Bridge", "1")

      foreach ($hdrName in @("X-Neuron-Api", "X-Download-Filename", "X-Download-Mime", "X-Download-Size", "X-Source-Url", "Content-Disposition", "Cache-Control")) {
        $vals = $null
        if ($upstreamRes.Headers.TryGetValues($hdrName, [ref]$vals)) {
          foreach ($v in $vals) {
            try { $res.AddHeader($hdrName, $v) } catch {}
          }
        } elseif ($upstreamRes.Content.Headers.TryGetValues($hdrName, [ref]$vals)) {
          foreach ($v in $vals) {
            try { $res.AddHeader($hdrName, $v) } catch {}
          }
        }
      }

      $stream = $upstreamRes.Content.ReadAsStreamAsync().GetAwaiter().GetResult()
      $buffer = New-Object byte[] 16384
      while (($read = $stream.Read($buffer, 0, $buffer.Length)) -gt 0) {
        $res.OutputStream.Write($buffer, 0, $read)
        $res.OutputStream.Flush()
      }
      $stream.Dispose()
      $upstreamRes.Dispose()
      $res.OutputStream.Close()
    } catch {
      Write-BridgeJson -Response $res -StatusCode 503 -JsonBody '{"error":{"code":"OFFLINE_LOCAL_MODE","message":"Remote Neuron Mind server is unreachable right now (offline or blocked by network/VPN). Local assistant mode remains active."}}' -MarkOffline $true
    } finally {
      try { $cts.Dispose() } catch {}
      try { $proxyReq.Dispose() } catch {}
    }
    return
  }

  if ([string]::IsNullOrWhiteSpace($reqPath)) { $reqPath = "index.html" }

  $safeRel = $reqPath.Replace('/', [IO.Path]::DirectorySeparatorChar)
  $filePath = Join-Path $AppDir $safeRel
  if (-not (Test-Path $filePath -PathType Leaf)) {
    $filePath = Join-Path $AppDir "index.html"
  }

  $ext = [IO.Path]::GetExtension($filePath).ToLowerInvariant()
  $contentType = if ($mimeMap.ContainsKey($ext)) { $mimeMap[$ext] } else { "application/octet-stream" }

  if ($ext -eq ".html") {
    $htmlText = [IO.File]::ReadAllText($filePath, [System.Text.Encoding]::UTF8)
    $escapedRemote = $CleanBaseUrl.Replace('\', '\\').Replace('"', '\"').Replace('<', '\u003c')
    $bridgeScript = "<script>window.__NEURON_DESKTOP_BRIDGE__=true;window.__NEURON_REMOTE_APP_URL__=`"$escapedRemote`";</script>"
    if ($htmlText.Contains("</head>")) {
      $htmlText = $htmlText.Replace("</head>", "${bridgeScript}</head>")
    } else {
      $htmlText = "${bridgeScript}${htmlText}"
    }
    $bytes = [System.Text.Encoding]::UTF8.GetBytes($htmlText)
    $res.AddHeader("Cache-Control", "no-store, no-cache, must-revalidate")
  } else {
    $bytes = [IO.File]::ReadAllBytes($filePath)
    if ($reqPath -eq "sw.js" -or $reqPath -eq "registerSW.js" -or $reqPath -eq "manifest.webmanifest") {
      $res.AddHeader("Cache-Control", "no-store, no-cache, must-revalidate")
    }
  }

  $res.StatusCode = 200
  $res.ContentType = $contentType
  $res.ContentLength64 = $bytes.Length
  $res.OutputStream.Write($bytes, 0, $bytes.Length)
  $res.OutputStream.Close()
} catch {
  try { if ($context -and $context.Response) { $context.Response.Abort() } } catch {}
}
'@

$pool = [System.Management.Automation.Runspaces.RunspaceFactory]::CreateRunspacePool(1, 16)
$pool.Open()
$activeJobs = New-Object System.Collections.ArrayList

$bridgeState = [hashtable]::Synchronized(@{
  Stop = $false
  Listener = $listener
})

try {
  while ($listener.IsListening -and (-not $bridgeState.Stop) -and (Get-Date) -lt $idleDeadline) {
    # Reap finished background request workers before accepting the next request
    for ($j = $activeJobs.Count - 1; $j -ge 0; $j--) {
      $job = $activeJobs[$j]
      if ($job.Handle.IsCompleted) {
        try { $job.PowerShell.EndInvoke($job.Handle) } catch {}
        try { $job.PowerShell.Dispose() } catch {}
        $activeJobs.RemoveAt($j)
      }
    }

    $context = $null
    try {
      $context = $listener.GetContext()
    } catch {
      break
    }

    if ($null -eq $context -or $bridgeState.Stop) { continue }

    $ps = [PowerShell]::Create()
    $ps.RunspacePool = $pool
    [void]$ps.AddScript($workerScriptText)
    [void]$ps.AddArgument($context)
    [void]$ps.AddArgument($AppDir)
    [void]$ps.AddArgument($CleanBaseUrl)
    [void]$ps.AddArgument([bool]$ForceLocal)
    [void]$ps.AddArgument($httpClient)
    [void]$ps.AddArgument($mimeMap)
    [void]$ps.AddArgument($BoundPort)
    [void]$ps.AddArgument($bridgeState)

    $handle = $ps.BeginInvoke()
    [void]$activeJobs.Add([PSCustomObject]@{ PowerShell = $ps; Handle = $handle })
  }
} finally {
  foreach ($job in $activeJobs) {
    try { $job.PowerShell.Stop() } catch {}
    try { $job.PowerShell.Dispose() } catch {}
  }
  try { $pool.Close() } catch {}
  try { $pool.Dispose() } catch {}
  try { $httpClient.Dispose() } catch {}
  try { $listener.Stop() } catch {}
}

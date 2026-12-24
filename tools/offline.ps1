<#
.SYNOPSIS
  Runs SoundAlike on this computer, with every model file kept in a folder of your own.

.DESCRIPTION
  Round twenty-five (Deovandski, Dec 24, 2026): the AI runs in the local server, not the browser. The AI model runs
  in Ollama (https://ollama.com), which uses an NVIDIA graphics card, and the matching models run in Node. The page
  then asks for no download and needs no WebGPU. Ollama has to be installed and running first.

  The first run needs the internet: it installs the site's packages (npm ci), builds the site (npm run build), copies
  the matching models into -ModelsDir (node tools/offline.ts download --only match) and pulls the AI models into
  Ollama (ollama pull qwen3.5:4b and qwen3.5:9b). After that, run it with -SkipDownload and it needs no internet.

  -InBrowser runs it the round twenty-three way instead: every model is copied into -ModelsDir and runs in the
  browser with WebGPU (desktop Chrome or Edge).

  Files already in -ModelsDir at the right size are skipped, so a stopped download picks up where it was.
  Nothing is written outside this repository and -ModelsDir.

.EXAMPLE
  .\tools\offline.ps1
  First run: install, build, download the models to the default folder, then serve.

.EXAMPLE
  .\tools\offline.ps1 -SkipDownload
  Later runs, with no internet: serve the site with the models already copied.

.EXAMPLE
  .\tools\offline.ps1 -InBrowser -ModelsDir 'D:\SoundAlike-models' -AlsoF32
  The AI in the browser instead, another folder, and the 32-bit builds too (for a graphics card without 16-bit maths).
#>
[CmdletBinding()]
param(
  # Where the model files go (several GB). A network share works: the files are read from it while the site runs.
  [string]$ModelsDir = '\\DARKWATCH\Deep Storage\SoundAlike-models',
  # The port the site is served on.
  [int]$Port = 4322,
  # Don't download: serve with the models already in -ModelsDir.
  [switch]$SkipDownload,
  # Also copy the 32-bit builds of the AI models, for graphics cards without 16-bit maths.
  [switch]$AlsoF32,
  # Only one model size: 'large' or 'xl'. Both by default.
  [ValidateSet('', 'large', 'xl')][string]$Only = '',
  # Install the packages and build the site again, even if they are already there (the first time, and after pulling
  # new changes).
  [switch]$Rebuild,
  # Don't open the browser.
  [switch]$NoBrowser,
  # Run the AI in the browser with WebGPU (round twenty-three) instead of in the local server with Ollama.
  [switch]$InBrowser
)

$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
Push-Location $repo
try {
  # Node 22 or newer runs the tools (they are TypeScript that Node reads directly).
  $node = Get-Command node -ErrorAction SilentlyContinue
  if (-not $node) { throw 'Node.js is not installed. Get Node 22 or newer from https://nodejs.org and run this again.' }
  $major = [int]((& node --version).TrimStart('v').Split('.')[0])
  if ($major -lt 22) { throw "Node $(& node --version) is too old: SoundAlike needs Node 22 or newer." }

  if ($Rebuild -or -not (Test-Path (Join-Path $repo 'node_modules'))) {
    Write-Host 'Installing the site''s packages (npm ci)...'
    & npm ci
    if ($LASTEXITCODE -ne 0) { throw 'npm ci failed.' }
  }

  if ($Rebuild -or -not (Test-Path (Join-Path $repo '_site'))) {
    Write-Host 'Building the site (npm run build)...'
    & npm run build
    if ($LASTEXITCODE -ne 0) { throw 'npm run build failed.' }
  }

  # The Ollama model for each size, as in tools/local-ai.ts (OLLAMA_MODELS).
  $ollamaModels = @{ large = 'qwen3.5:4b'; xl = 'qwen3.5:9b' }
  if (-not $InBrowser) {
    if (-not (Get-Command ollama -ErrorAction SilentlyContinue)) {
      throw 'Ollama is not installed. Get it from https://ollama.com (it runs the AI on your graphics card), start it, and run this again. Or add -InBrowser to run the AI in the browser instead.'
    }
  }

  if (-not $SkipDownload) {
    if ($InBrowser) {
      Write-Host "Copying the model files to $ModelsDir (several GB the first time)..."
      $dl = @('tools/offline.ts', 'download', '--to', $ModelsDir)
      if ($AlsoF32) { $dl += '--f32' }
      if ($Only) { $dl += @('--only', $Only) }
    } else {
      Write-Host "Copying the matching models to $ModelsDir (about 150 MB the first time)..."
      $dl = @('tools/offline.ts', 'download', '--to', $ModelsDir, '--only', 'match')
    }
    & node @dl
    if ($LASTEXITCODE -ne 0) { throw 'The model download stopped. Run this again to pick up where it was.' }
    if (-not $InBrowser) {
      foreach ($size in @('large', 'xl')) {
        if ($Only -and $Only -ne $size) { continue }
        Write-Host "Pulling $($ollamaModels[$size]) into Ollama (once; Ollama keeps it)..."
        & ollama pull $ollamaModels[$size]
        if ($LASTEXITCODE -ne 0) { throw "ollama pull $($ollamaModels[$size]) failed. Is Ollama running? Run this again to pick up where it was." }
      }
    }
  }
  if (-not (Test-Path (Join-Path $ModelsDir 'local.json'))) { throw "No local.json in $ModelsDir yet: run this once without -SkipDownload." }

  $base = ((Get-Content (Join-Path $repo 'site.config.json') -Raw | ConvertFrom-Json).base).TrimEnd('/')
  $address = "http://localhost:$Port$base/"
  if (-not $NoBrowser) {
    # Opens the page a moment after the server starts.
    Start-Job -ScriptBlock { param($u) Start-Sleep -Seconds 2; Start-Process $u } -ArgumentList $address | Out-Null
  }
  Write-Host "SoundAlike is at $address (press Ctrl+C to stop)."
  $serve = @('tools/i18n.ts', 'serve', '--port', $Port, '--models', $ModelsDir)
  if (-not $InBrowser) { $serve += '--ai' }
  & node @serve
}
finally {
  Pop-Location
}

param(
  [Parameter(Mandatory)][ValidateSet('schedule','forms','motivation','sites','inventory','email','money','errands','notes','school','focus','countdowns','flashcards','diagrams','citations')][string]$Site,
  [ValidateSet('github-preview','main')][string]$Branch = 'github-preview'
)
$ErrorActionPreference = 'Stop'
$stage = New-Item -ItemType Directory -Path (Join-Path ([IO.Path]::GetTempPath()) ([guid]::NewGuid().ToString()))
try {
  Get-ChildItem "$PSScriptRoot/../$Site-pages" -File |
    Where-Object Extension -in '.html','.css','.js' |
    Copy-Item -Destination $stage.FullName
  foreach ($file in 'index.html','config.js','session.js') {
    if (!(Test-Path "$stage/$file")) { throw "Missing $file for $Site" }
  }
  (Get-Content "$PSScriptRoot/pages-router.js" -Raw).Replace('__SITE__',$Site) |
    Set-Content "$stage/_worker.js" -Encoding utf8NoBOM
  pnpm dlx wrangler@4.173.1 pages deploy $stage.FullName --project-name "cm-$Site" --branch $Branch --commit-dirty=true
  if ($LASTEXITCODE) { throw "Deployment failed for $Site" }
} finally {
  if ($stage.Parent.FullName -eq [IO.Path]::TrimEndingDirectorySeparator([IO.Path]::GetTempPath()) -and $stage.Name -match '^[0-9a-f-]{36}$') {
    Remove-Item -LiteralPath $stage.FullName -Recurse -Force
  }
}

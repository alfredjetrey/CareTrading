<#
.SYNOPSIS
  Exports the CA certificates this Windows machine trusts into certs/extra-ca.pem,
  so Docker builds work behind a TLS-inspecting corporate proxy (e.g. Zscaler).

.DESCRIPTION
  Corporate proxies re-sign HTTPS traffic with an internal CA. Windows trusts it,
  but Linux containers do not, so `apk` and `npm ci` fail with
  "server certificate not trusted". The right fix is to TRUST the corporate CA,
  never to disable certificate verification.

  The file is passed to `docker compose build` as a BuildKit SECRET: it is only
  mounted while a RUN step executes and never stored in an image layer.
  certs/*.pem is git- and docker-ignored. CA certificates are public, not secret.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File scripts/export-corporate-ca.ps1
#>
$ErrorActionPreference = 'Stop'
$out = Join-Path $PSScriptRoot '..\certs\extra-ca.pem'
New-Item -ItemType Directory -Force -Path (Split-Path $out) | Out-Null

# Trusted roots plus intermediates (the proxy chain may need both).
$certs = Get-ChildItem Cert:\LocalMachine\Root, Cert:\LocalMachine\CA |
  Where-Object { $_.NotAfter -gt (Get-Date) } |
  Sort-Object Thumbprint -Unique

$sb = [System.Text.StringBuilder]::new()
foreach ($c in $certs) {
  [void]$sb.AppendLine("# $($c.Subject)")
  [void]$sb.AppendLine('-----BEGIN CERTIFICATE-----')
  [void]$sb.AppendLine([Convert]::ToBase64String($c.RawData, 'InsertLineBreaks'))
  [void]$sb.AppendLine('-----END CERTIFICATE-----')
}
# LF line endings and no BOM, as OpenSSL in the container expects.
[System.IO.File]::WriteAllText($out, ($sb.ToString() -replace "`r`n", "`n"), [System.Text.UTF8Encoding]::new($false))
Write-Host "Wrote $($certs.Count) CA certificates to $out"

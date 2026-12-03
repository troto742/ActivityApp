[CmdletBinding()]
param(
    [Parameter(Mandatory)]
    [string]$BackupPath,
    [string]$ComposeService = "postgres",
    [string]$DatabaseUser = "homemanager"
)

$ErrorActionPreference = "Stop"
$suffix = [Guid]::NewGuid().ToString("N").Substring(0, 12)
$targetDatabase = "homemanager_verify_$suffix"
$temporaryDirectory = Join-Path ([IO.Path]::GetTempPath()) "homemanager-restore-$suffix"

try {
    & (Join-Path $PSScriptRoot "Restore-HomeManager.ps1") `
        -BackupPath $BackupPath `
        -TargetDatabase $targetDatabase `
        -ComposeService $ComposeService `
        -DatabaseUser $DatabaseUser `
        -PrivateDataDestination $temporaryDirectory `
        -DropAfterVerification
    Write-Host "Prueba de recuperación completada y entorno temporal eliminado."
}
finally {
    $temporaryRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath())
    $resolvedTemporaryDirectory = [IO.Path]::GetFullPath($temporaryDirectory)
    if ($resolvedTemporaryDirectory.StartsWith($temporaryRoot, [StringComparison]::OrdinalIgnoreCase) -and
        [IO.Path]::GetFileName($resolvedTemporaryDirectory).StartsWith("homemanager-restore-", [StringComparison]::Ordinal)) {
        Remove-Item -LiteralPath $resolvedTemporaryDirectory -Recurse -Force -ErrorAction SilentlyContinue
    }
}

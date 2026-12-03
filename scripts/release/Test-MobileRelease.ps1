[CmdletBinding()]
param(
    [Parameter(Mandatory)]
    [string]$ApiUrl
)

$ErrorActionPreference = "Stop"
$uri = $null
if (![Uri]::TryCreate($ApiUrl, [UriKind]::Absolute, [ref]$uri) -or $uri.Scheme -ne "https") {
    throw "La API de preview/producción debe ser una URL HTTPS absoluta."
}

function Assert-LastExitCode([string]$operation) {
    if ($LASTEXITCODE -ne 0) { throw "Ha fallado: $operation (código $LASTEXITCODE)." }
}

$mobileRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot "..\..\apps\mobile"))
$previousApiUrl = $env:EXPO_PUBLIC_API_URL

Push-Location $mobileRoot
try {
    $env:EXPO_PUBLIC_API_URL = $ApiUrl
    $configJson = (npx expo config --type public --json) -join "`n"
    Assert-LastExitCode "resolver la configuración Expo"
    $config = $configJson | ConvertFrom-Json

    if ($config.name -ne "Home Manager") { throw "El nombre público de la app no es válido." }
    if ($config.ios.bundleIdentifier -ne "com.oscar.homemanager") { throw "Falta el bundle identifier de iOS." }
    if ($config.android.package -ne "com.oscar.homemanager") { throw "Falta el application ID de Android." }
    if (!(Test-Path -LiteralPath "eas.json")) { throw "No existe eas.json." }

    npx expo-doctor
    Assert-LastExitCode "Expo Doctor"
    npx tsc --noEmit
    Assert-LastExitCode "TypeScript"
    npx expo lint
    Assert-LastExitCode "lint"
    npm test -- --runInBand
    Assert-LastExitCode "pruebas móviles"

    Write-Host "Preflight móvil correcto para $ApiUrl"
}
finally {
    $env:EXPO_PUBLIC_API_URL = $previousApiUrl
    Pop-Location
}

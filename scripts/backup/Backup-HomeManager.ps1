[CmdletBinding()]
param(
    [string]$OutputRoot = (Join-Path $PSScriptRoot "..\..\backups"),
    [string]$ComposeService = "postgres",
    [string]$Database = "homemanager",
    [string]$DatabaseUser = "homemanager",
    [string]$PrivateDataRoot = (Join-Path $PSScriptRoot "..\..\src\backend\HomeManager.Api\App_Data")
)

$ErrorActionPreference = "Stop"

foreach ($value in @($ComposeService, $Database, $DatabaseUser)) {
    if ($value -notmatch '^[A-Za-z0-9_-]+$') {
        throw "Los nombres de servicio, base de datos y usuario solo pueden contener letras, números, guiones y guiones bajos."
    }
}

function Assert-LastExitCode([string]$operation) {
    if ($LASTEXITCODE -ne 0) { throw "Ha fallado: $operation (código $LASTEXITCODE)." }
}

$repositoryRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot "..\.."))
$resolvedOutputRoot = [IO.Path]::GetFullPath($OutputRoot)
$timestamp = (Get-Date).ToUniversalTime().ToString("yyyyMMddTHHmmssZ")
$backupDirectory = Join-Path $resolvedOutputRoot $timestamp
$databaseArchive = Join-Path $backupDirectory "database.dump"
$privateArchive = Join-Path $backupDirectory "private-files.zip"
$manifestPath = Join-Path $backupDirectory "manifest.json"
$containerArchive = "/tmp/homemanager-$([Guid]::NewGuid().ToString('N')).dump"
$stagingDirectory = Join-Path ([IO.Path]::GetTempPath()) "homemanager-backup-$([Guid]::NewGuid().ToString('N'))"

New-Item -ItemType Directory -Path $backupDirectory -Force | Out-Null
New-Item -ItemType Directory -Path $stagingDirectory | Out-Null

try {
    Push-Location $repositoryRoot
    try {
        docker compose exec -T $ComposeService pg_dump -U $DatabaseUser -d $Database --format=custom --no-owner --no-privileges --file=$containerArchive
        Assert-LastExitCode "crear el volcado de PostgreSQL"

        docker compose exec -T $ComposeService pg_restore --list $containerArchive | Out-Null
        Assert-LastExitCode "validar el catálogo del volcado"

        docker compose cp "${ComposeService}:${containerArchive}" $databaseArchive
        Assert-LastExitCode "copiar el volcado fuera del contenedor"

        $postgresVersion = (docker compose exec -T $ComposeService pg_dump --version).Trim()
        Assert-LastExitCode "consultar la versión de pg_dump"
    }
    finally {
        docker compose exec -T $ComposeService rm -f -- $containerArchive 2>$null
        Pop-Location
    }

    $resolvedPrivateDataRoot = [IO.Path]::GetFullPath($PrivateDataRoot)
    if (Test-Path -LiteralPath $resolvedPrivateDataRoot -PathType Container) {
        Get-ChildItem -LiteralPath $resolvedPrivateDataRoot -Force | Copy-Item -Destination $stagingDirectory -Recurse -Force
    }
    [IO.Compression.ZipFile]::CreateFromDirectory($stagingDirectory, $privateArchive, [IO.Compression.CompressionLevel]::Optimal, $false)

    $files = @($databaseArchive, $privateArchive) | ForEach-Object {
        $item = Get-Item -LiteralPath $_
        [ordered]@{
            path = $item.Name
            length = $item.Length
            sha256 = (Get-FileHash -LiteralPath $item.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
        }
    }

    $manifest = [ordered]@{
        formatVersion = 1
        createdAtUtc = (Get-Date).ToUniversalTime().ToString("o")
        database = $Database
        postgresTool = $postgresVersion
        privateDataSource = $resolvedPrivateDataRoot
        files = $files
    }
    $manifest | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath $manifestPath -Encoding utf8

    Write-Host "Copia creada y validada: $backupDirectory"
    Write-Output $backupDirectory
}
catch {
    $resolvedBackupDirectory = [IO.Path]::GetFullPath($backupDirectory)
    $outputPrefix = $resolvedOutputRoot.TrimEnd([IO.Path]::DirectorySeparatorChar) + [IO.Path]::DirectorySeparatorChar
    if ($resolvedBackupDirectory.StartsWith($outputPrefix, [StringComparison]::OrdinalIgnoreCase) -and
        [IO.Path]::GetFileName($resolvedBackupDirectory) -match '^\d{8}T\d{6}Z$' -and
        (Test-Path -LiteralPath $resolvedBackupDirectory)) {
        Remove-Item -LiteralPath $backupDirectory -Recurse -Force
    }
    throw
}
finally {
    $temporaryRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath())
    $resolvedStaging = [IO.Path]::GetFullPath($stagingDirectory)
    if ($resolvedStaging.StartsWith($temporaryRoot, [StringComparison]::OrdinalIgnoreCase) -and
        [IO.Path]::GetFileName($resolvedStaging).StartsWith("homemanager-backup-", [StringComparison]::Ordinal)) {
        Remove-Item -LiteralPath $resolvedStaging -Recurse -Force -ErrorAction SilentlyContinue
    }
}

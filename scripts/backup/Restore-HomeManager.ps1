[CmdletBinding()]
param(
    [Parameter(Mandatory)]
    [string]$BackupPath,
    [string]$TargetDatabase = "homemanager_restored",
    [string]$ComposeService = "postgres",
    [string]$DatabaseUser = "homemanager",
    [string]$PrivateDataDestination = (Join-Path (Get-Location) "restored-private-data"),
    [switch]$ReplaceTarget,
    [switch]$DropAfterVerification
)

$ErrorActionPreference = "Stop"

foreach ($value in @($ComposeService, $TargetDatabase, $DatabaseUser)) {
    if ($value -notmatch '^[A-Za-z0-9_-]+$') {
        throw "Los nombres de servicio, base de datos y usuario solo pueden contener letras, números, guiones y guiones bajos."
    }
}
if ($DropAfterVerification -and !$TargetDatabase.StartsWith("homemanager_verify_", [StringComparison]::Ordinal)) {
    throw "La eliminación automática solo está permitida para bases con el prefijo homemanager_verify_."
}

function Assert-LastExitCode([string]$operation) {
    if ($LASTEXITCODE -ne 0) { throw "Ha fallado: $operation (código $LASTEXITCODE)." }
}

$repositoryRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot "..\.."))
$resolvedBackupPath = [IO.Path]::GetFullPath($BackupPath)
$manifestPath = Join-Path $resolvedBackupPath "manifest.json"
if (!(Test-Path -LiteralPath $manifestPath -PathType Leaf)) { throw "No existe manifest.json en $resolvedBackupPath." }

$manifest = Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json
if ($manifest.formatVersion -ne 1) { throw "La versión del formato de copia no es compatible." }

foreach ($file in $manifest.files) {
    $path = Join-Path $resolvedBackupPath $file.path
    if (!(Test-Path -LiteralPath $path -PathType Leaf)) { throw "Falta el archivo $($file.path)." }
    $item = Get-Item -LiteralPath $path
    if ($item.Length -ne $file.length) { throw "El tamaño de $($file.path) no coincide con el manifiesto." }
    $hash = (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($hash -ne $file.sha256) { throw "El hash SHA-256 de $($file.path) no coincide con el manifiesto." }
}

$databaseArchive = Join-Path $resolvedBackupPath "database.dump"
$privateArchive = Join-Path $resolvedBackupPath "private-files.zip"
$resolvedPrivateDestination = [IO.Path]::GetFullPath($PrivateDataDestination)
if (Test-Path -LiteralPath $resolvedPrivateDestination) {
    if ((Get-ChildItem -LiteralPath $resolvedPrivateDestination -Force | Select-Object -First 1)) {
        throw "La carpeta de destino de archivos privados debe estar vacía o no existir: $resolvedPrivateDestination"
    }
} else {
    New-Item -ItemType Directory -Path $resolvedPrivateDestination -Force | Out-Null
}

$containerArchive = "/tmp/homemanager-restore-$([Guid]::NewGuid().ToString('N')).dump"
$databaseCreated = $false

Push-Location $repositoryRoot
try {
    $databaseExists = ((docker compose exec -T $ComposeService psql -U $DatabaseUser -d postgres -tAc "SELECT 1 FROM pg_database WHERE datname='$TargetDatabase'") -join "").Trim()
    Assert-LastExitCode "comprobar la base de destino"
    if ($databaseExists -eq "1" -and !$ReplaceTarget) {
        throw "La base $TargetDatabase ya existe. Usa -ReplaceTarget únicamente si deseas reemplazarla."
    }
    if ($databaseExists -eq "1") {
        docker compose exec -T $ComposeService psql -U $DatabaseUser -d postgres -v ON_ERROR_STOP=1 -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname='$TargetDatabase' AND pid <> pg_backend_pid();"
        Assert-LastExitCode "cerrar conexiones de la base de destino"
        docker compose exec -T $ComposeService dropdb -U $DatabaseUser $TargetDatabase
        Assert-LastExitCode "eliminar la base de destino existente"
    }

    docker compose exec -T $ComposeService createdb -U $DatabaseUser $TargetDatabase
    Assert-LastExitCode "crear la base de destino"
    $databaseCreated = $true

    docker compose cp $databaseArchive "${ComposeService}:${containerArchive}"
    Assert-LastExitCode "copiar el volcado al contenedor"
    docker compose exec -T $ComposeService pg_restore -U $DatabaseUser -d $TargetDatabase --no-owner --no-privileges --exit-on-error $containerArchive
    Assert-LastExitCode "restaurar PostgreSQL"

    $tableCount = [int](docker compose exec -T $ComposeService psql -U $DatabaseUser -d $TargetDatabase -tAc "SELECT count(*) FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE'")
    Assert-LastExitCode "contar las tablas restauradas"
    $migrationCount = [int](docker compose exec -T $ComposeService psql -U $DatabaseUser -d $TargetDatabase -tAc 'SELECT count(*) FROM "__EFMigrationsHistory"')
    Assert-LastExitCode "comprobar las migraciones restauradas"
    if ($tableCount -lt 1 -or $migrationCount -lt 1) { throw "La restauración no contiene tablas o migraciones." }

    Expand-Archive -LiteralPath $privateArchive -DestinationPath $resolvedPrivateDestination -Force

    Write-Host "Restauración verificada: $tableCount tablas, $migrationCount migraciones."
    Write-Host "Archivos privados restaurados en: $resolvedPrivateDestination"
}
finally {
    docker compose exec -T $ComposeService rm -f -- $containerArchive 2>$null
    if ($DropAfterVerification -and $databaseCreated) {
        docker compose exec -T $ComposeService dropdb -U $DatabaseUser --if-exists --force $TargetDatabase 2>$null
    }
    Pop-Location
}

[CmdletBinding()]
param(
    [switch]$InstallBrowser
)

$ErrorActionPreference = "Stop"
$repositoryRoot = [IO.Path]::GetFullPath([IO.Path]::Combine($PSScriptRoot, "..", ".."))
$mobileRoot = [IO.Path]::Combine($repositoryRoot, "apps", "mobile")
$databaseContainer = "homemanager-e2e-postgres"
$connectionString = "Host=127.0.0.1;Port=55433;Database=homemanager_e2e;Username=homemanager;Password=homemanager_e2e"
$apiUrl = "http://127.0.0.1:15081"
$webUrl = "http://127.0.0.1:18081"
$apiProcess = $null
$webProcess = $null
$previousConnectionString = $env:ConnectionStrings__Postgres
$previousApiUrl = $env:EXPO_PUBLIC_API_URL
$previousE2EWebUrl = $env:E2E_WEB_URL
$previousAspNetEnvironment = $env:ASPNETCORE_ENVIRONMENT
$previousDotNetEnvironment = $env:DOTNET_ENVIRONMENT

function Assert-LastExitCode([string]$operation) {
    if ($LASTEXITCODE -ne 0) {
        throw "Ha fallado: $operation (código $LASTEXITCODE)."
    }
}

function Wait-ForHttp([string]$url, [string]$description) {
    for ($attempt = 0; $attempt -lt 60; $attempt++) {
        try {
            $response = Invoke-WebRequest -Uri $url -TimeoutSec 2 -SkipHttpErrorCheck
            if ($response.StatusCode -ge 200 -and $response.StatusCode -lt 500) { return }
        }
        catch {}
        Start-Sleep -Seconds 1
    }
    throw "$description no quedó disponible en $url."
}

try {
    $existingContainer = docker ps -a --format "{{.Names}}" | Where-Object { $_ -eq $databaseContainer }
    if ($existingContainer) {
        throw "Ya existe el contenedor reservado $databaseContainer. Elimínalo o espera a que termine otra prueba E2E."
    }

    docker run -d --name $databaseContainer -p "127.0.0.1:55433:5432" `
        -e POSTGRES_DB=homemanager_e2e `
        -e POSTGRES_USER=homemanager `
        -e POSTGRES_PASSWORD=homemanager_e2e `
        postgres:17-alpine | Out-Null
    Assert-LastExitCode "iniciar PostgreSQL E2E"

    $databaseReady = $false
    for ($attempt = 0; $attempt -lt 60; $attempt++) {
        docker exec $databaseContainer pg_isready -U homemanager -d homemanager_e2e 2>$null | Out-Null
        if ($LASTEXITCODE -eq 0) {
            $databaseReady = $true
            break
        }
        Start-Sleep -Seconds 1
    }
    if (!$databaseReady) { throw "PostgreSQL E2E no quedó disponible." }

    Push-Location $repositoryRoot
    try {
        $env:ConnectionStrings__Postgres = $connectionString
        $env:ASPNETCORE_ENVIRONMENT = "Development"
        $env:DOTNET_ENVIRONMENT = "Development"
        dotnet tool restore
        Assert-LastExitCode "restaurar herramientas .NET"
        dotnet build src/backend/HomeManager.Api/HomeManager.Api.csproj --configuration Release
        Assert-LastExitCode "compilar la API E2E"
        dotnet tool run dotnet-ef database update --project src/backend/HomeManager.Api --configuration Release --no-build
        Assert-LastExitCode "aplicar migraciones E2E"
        $apiProcess = Start-Process -FilePath "dotnet" -PassThru -NoNewWindow -WorkingDirectory $repositoryRoot -ArgumentList @(
            "run", "--no-build", "--no-launch-profile", "--configuration", "Release",
            "--project", "src/backend/HomeManager.Api", "--urls", $apiUrl
        )
    }
    finally {
        Pop-Location
    }
    Wait-ForHttp "$apiUrl/health/ready" "La API E2E"

    Push-Location $mobileRoot
    try {
        if ($InstallBrowser) {
            npx playwright install chromium
            Assert-LastExitCode "instalar Chromium"
        }
        $env:EXPO_PUBLIC_API_URL = $apiUrl
        npm run export:e2e
        Assert-LastExitCode "exportar Expo web para E2E"
        $webProcess = Start-Process -FilePath "node" -PassThru -NoNewWindow -WorkingDirectory $mobileRoot -ArgumentList @("e2e/serve-web.cjs")
        Wait-ForHttp $webUrl "La web E2E"
        $env:E2E_WEB_URL = $webUrl
        npm run test:e2e
        Assert-LastExitCode "pruebas E2E"
    }
    finally {
        Pop-Location
    }
}
finally {
    $env:ConnectionStrings__Postgres = $previousConnectionString
    $env:EXPO_PUBLIC_API_URL = $previousApiUrl
    $env:E2E_WEB_URL = $previousE2EWebUrl
    $env:ASPNETCORE_ENVIRONMENT = $previousAspNetEnvironment
    $env:DOTNET_ENVIRONMENT = $previousDotNetEnvironment
    if ($webProcess -and !$webProcess.HasExited) { Stop-Process -Id $webProcess.Id -Force }
    if ($apiProcess -and !$apiProcess.HasExited) { Stop-Process -Id $apiProcess.Id -Force }
    if (docker ps -a --format "{{.Names}}" | Where-Object { $_ -eq $databaseContainer }) {
        docker rm -f $databaseContainer | Out-Null
    }
}

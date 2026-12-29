$ErrorActionPreference = 'Stop'

$port = 55441
$runId = [Guid]::NewGuid().ToString('N').Substring(0, 12)
$containerName = "gymnasium-portal-it-$runId"
$databaseName = "gymnasium_portal_it_$runId"
$backendDirectory = Split-Path -Parent $PSScriptRoot
$containerCreated = $false
$exitCode = 0
$stage = 'preflight'

function New-RandomHex {
  param([int]$ByteCount)

  $bytes = New-Object byte[] $ByteCount
  $generator = [System.Security.Cryptography.RandomNumberGenerator]::Create()
  try {
    $generator.GetBytes($bytes)
    return [System.BitConverter]::ToString($bytes).Replace('-', '').ToLowerInvariant()
  } finally {
    $generator.Dispose()
  }
}

function New-RandomBase64 {
  param([int]$ByteCount)

  $bytes = New-Object byte[] $ByteCount
  $generator = [System.Security.Cryptography.RandomNumberGenerator]::Create()
  try {
    $generator.GetBytes($bytes)
    return [Convert]::ToBase64String($bytes)
  } finally {
    $generator.Dispose()
  }
}

$fixtures = @{
  issuerSpvId = '00000000-0000-4000-8000-000000000001'
  staffId = '00000000-0000-4000-8000-000000000002'
  outsideSpvId = '00000000-0000-4000-8000-000000000003'
  postWindowCustomerId = '00000000-0000-4000-8000-000000000004'
  locationBId = '00000000-0000-4000-8000-000000000005'
  expiredCustomerId = '00000000-0000-4000-8000-000000000006'
  expiredCode = '900000000000'
}

$environment = @{
  NODE_ENV = 'test'
  PORTAL_INTEGRATION_TESTS = '1'
  PORTAL_TEST_DISPOSABLE_DATABASE_CONFIRMED = 'YES'
  PORTAL_TEST_CLEANUP_CONFIRMED = 'YES'
  PORTAL_TEST_HOST = '127.0.0.1'
  PORTAL_TEST_PORT = [string]$port
  PORTAL_TEST_DATABASE = $databaseName
  PORTAL_TEST_FIXTURES_JSON = ConvertTo-Json -InputObject $fixtures -Compress
  PORTAL_TEST_HMAC_KEYS_JSON = ConvertTo-Json -InputObject @{
    '1' = New-RandomBase64 32
    '2' = New-RandomBase64 32
  } -Compress
  PORTAL_TEST_ADMIN_PASSWORD = New-RandomHex 32
  PORTAL_TEST_APP_PASSWORD = New-RandomHex 32
  PORTAL_TEST_SCHEDULER_PASSWORD = New-RandomHex 32
  PORTAL_TEST_USER_ADMIN_PASSWORD = New-RandomHex 32
  PORTAL_TEST_INSPECTOR_PASSWORD = New-RandomHex 32
  PORTAL_TEST_MIGRATOR_PASSWORD = New-RandomHex 32
  PORTAL_TEST_JWT_SECRET = New-RandomHex 48
  PORTAL_TEST_JWT_REFRESH_SECRET = New-RandomHex 48
  GENAI_PROVIDER = ''
  GENAI_API_KEY = ''
  GENAI_MODEL = ''
  GENAI_API_URL = ''
}

$previousEnvironment = @{}
foreach ($name in $environment.Keys) {
  $previousEnvironment[$name] = [Environment]::GetEnvironmentVariable(
    $name,
    'Process'
  )
}
$previousPostgresPassword = [Environment]::GetEnvironmentVariable(
  'POSTGRES_PASSWORD',
  'Process'
)

try {
  $integrationTestPath = Join-Path $backendDirectory `
    'src\services\customers\services\customer-portal.integration.test.js'
  if (-not (Test-Path -LiteralPath $integrationTestPath -PathType Leaf)) {
    throw 'Customer Portal integration test source is unavailable; refusing to provision disposable resources.'
  }

  $listener = Get-NetTCPConnection -LocalPort $port -State Listen `
    -ErrorAction SilentlyContinue
  if ($listener) {
    throw "Disposable PostgreSQL port $port is already in use."
  }

  & docker image inspect postgres:18.6 *> $null
  if ($LASTEXITCODE -ne 0) {
    throw 'The local postgres:18.6 image is required; the runner will not pull images.'
  }

  $existingContainer = & docker ps -a `
    --filter "name=^/$containerName$" `
    --format '{{.Names}}'
  if ($existingContainer -contains $containerName) {
    throw 'The generated disposable container name is already in use.'
  }

  foreach ($name in $environment.Keys) {
    [Environment]::SetEnvironmentVariable(
      $name,
      [string]$environment[$name],
      'Process'
    )
  }
  [Environment]::SetEnvironmentVariable(
    'POSTGRES_PASSWORD',
    $environment.PORTAL_TEST_ADMIN_PASSWORD,
    'Process'
  )

  $stage = 'container-start'
  $containerCreated = $true
  & docker run --pull=never --detach --rm `
    --name $containerName `
    --publish "127.0.0.1:${port}:5432" `
    --env POSTGRES_USER=postgres `
    --env POSTGRES_PASSWORD `
    postgres:18.6 *> $null
  if ($LASTEXITCODE -ne 0) {
    throw 'Could not start the disposable PostgreSQL container.'
  }
  $stage = 'database-readiness'
  $ready = $false
  for ($attempt = 0; $attempt -lt 60; $attempt += 1) {
    & docker exec $containerName pg_isready -U postgres -d postgres *> $null
    if ($LASTEXITCODE -eq 0) {
      $ready = $true
      break
    }
    Start-Sleep -Seconds 1
  }
  if (-not $ready) {
    throw 'Disposable PostgreSQL did not become ready within 60 seconds.'
  }

  Push-Location $backendDirectory
  try {
    $stage = 'official-provisioning'
    & npm.cmd run test:portal:bootstrap
    if ($LASTEXITCODE -ne 0) {
      throw 'Official disposable provisioning or fixture bootstrap failed.'
    }

    $stage = 'customer-portal-integration'
    & node --test $integrationTestPath
    if ($LASTEXITCODE -ne 0) {
      throw 'Customer Portal integration tests failed.'
    }
  } finally {
    Pop-Location
  }
} catch {
  $safeMessage = $_.Exception.Message
  foreach ($name in $environment.Keys) {
    if ($name -match 'PASSWORD|SECRET|HMAC') {
      $secret = [string]$environment[$name]
      if ($secret) {
        $safeMessage = $safeMessage.Replace($secret, '[REDACTED]')
      }
    }
  }
  [Console]::Error.WriteLine("Customer Portal disposable QA failed during ${stage}: $safeMessage")
  $exitCode = 1
} finally {
  if ($containerCreated) {
    $remainingContainer = & docker ps -a `
      --filter "name=^/$containerName$" `
      --format '{{.Names}}'
    if ($remainingContainer -contains $containerName) {
      & docker rm --force --volumes $containerName *> $null
      if ($LASTEXITCODE -ne 0) {
        [Console]::Error.WriteLine(
          'Could not remove the disposable PostgreSQL container.'
        )
        $exitCode = 1
      }
    }

    $remainingContainer = & docker ps -a `
      --filter "name=^/$containerName$" `
      --format '{{.Names}}'
    if ($remainingContainer -contains $containerName) {
      [Console]::Error.WriteLine(
        'Disposable PostgreSQL container still exists after cleanup.'
      )
      $exitCode = 1
    }
  }

  $listener = Get-NetTCPConnection -LocalPort $port -State Listen `
    -ErrorAction SilentlyContinue
  if ($listener) {
    [Console]::Error.WriteLine(
      "Disposable PostgreSQL port $port remains in use after cleanup."
    )
    $exitCode = 1
  }

  foreach ($name in $environment.Keys) {
    [Environment]::SetEnvironmentVariable(
      $name,
      $previousEnvironment[$name],
      'Process'
    )
  }
  [Environment]::SetEnvironmentVariable(
    'POSTGRES_PASSWORD',
    $previousPostgresPassword,
    'Process'
  )
}

if ($exitCode -eq 0) {
  Write-Output 'CUSTOMER_PORTAL_QA=PASS database cleanup is owned by the integration suite; disposable container removed.'
}
exit $exitCode

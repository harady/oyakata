# A local Codex stand-in for windows-installed.mjs, installed-upgrade.mjs and installed-kept.mjs. Windows PowerShell is enough on Windows.
$ErrorActionPreference = 'Stop'
if ($args -contains '--version') { 'codex-cli 0.179.0'; exit }
if ($args -contains 'login') { 'Logged in using ChatGPT'; exit }
if ($args -notcontains 'app-server') { exit }
# An app the installer started has none of the check's environment: it uses the everyday folder, with any PATH.
if ($env:CODEX_HOME -and $env:OS -eq 'Windows_NT' -and (Get-Command node.exe,git.exe -ErrorAction SilentlyContinue)) { throw 'Unexpected developer tools' }
function Write-Frame($frame) {
    [Console]::WriteLine(($frame | ConvertTo-Json -Depth 12 -Compress))
}
$thread = [guid]::NewGuid().ToString()
$codexHome = if ($env:CODEX_HOME) { $env:CODEX_HOME } else { Join-Path $env:USERPROFILE '.codex' }
$day = Join-Path $codexHome 'sessions/2026/01/02'
[void][IO.Directory]::CreateDirectory($day)
$record = Join-Path $day "rollout-2026-01-02T03-04-05-$thread.jsonl"
function Add-Record($type, $payload) {
    $row = @{ timestamp = [DateTime]::UtcNow.ToString('o'); type = $type; payload = $payload }
    [IO.File]::AppendAllText($record, ($row | ConvertTo-Json -Depth 12 -Compress) + [Environment]::NewLine)
}
# The reply under way, when one was asked for slowly: written to its end at $finishAt.
$pending = $null
$finishAt = [DateTime]::MaxValue
function Complete-Reply($turn, $answer, $rest) {
    Add-Record 'response_item' @{ type = 'message'; role = 'assistant'; id = "a-$($turn.id)"; content = @(@{ type = 'output_text'; text = $answer }) }
    Add-Record 'event_msg' @{ type = 'task_complete'; turn_id = $turn.id }
    Write-Frame @{ method = 'item/agentMessage/delta'; params = @{ threadId = $thread; turnId = $turn.id; itemId = "a-$($turn.id)"; delta = $rest } }
    Write-Frame @{ method = 'item/completed'; params = @{ threadId = $thread; turnId = $turn.id; item = @{ id = "a-$($turn.id)"; type = 'agentMessage'; text = $answer } } }
    $turn.status = 'completed'
    Write-Frame @{ method = 'turn/completed'; params = @{ threadId = $thread; turn = $turn } }
}
# Read without blocking, so that a slow reply goes on to its end while questions are still answered.
$lines = [IO.StreamReader]::new([Console]::OpenStandardInput(), [Text.UTF8Encoding]::new($false))
$reading = $null
while ($true) {
    if ($null -eq $reading) { $reading = $lines.ReadLineAsync() }
    if (-not $reading.Wait(200)) {
        if ($pending -and [DateTime]::UtcNow -ge $finishAt) {
            Complete-Reply $pending 'The first half. The second half.' 'The second half.'
            $pending = $null
        }
        continue
    }
    $line = $reading.Result
    $reading = $null
    if ($null -eq $line) { break }
    $request = $line | ConvertFrom-Json
    if ($null -eq $request.id) { continue }
    $result = @{}
    switch ($request.method) {
        'initialize' { $result = @{ userAgent = 'test/0.179.0' } }
        'account/read' { $result = @{ account = @{ type = 'chatgpt' } } }
        'thread/start' {
            $result = @{
                thread = @{ id = $thread; cwd = $PWD.Path; turns = @() }
                model = 'sample'
                approvalPolicy = 'on-request'
                sandbox = @{ type = 'workspaceWrite' }
            }
        }
        'thread/resume' {
            $thread = $request.params.threadId
            # The same conversation goes on in the record it was written to.
            $earlier = Get-ChildItem -LiteralPath (Join-Path $codexHome 'sessions') -Recurse -Filter "*$thread.jsonl" | Select-Object -First 1
            if ($earlier) { $record = $earlier.FullName }
            $result = @{
                thread = @{ id = $thread; cwd = $PWD.Path; turns = @() }
                model = 'sample'
                approvalPolicy = 'on-request'
                sandbox = @{ type = 'workspaceWrite' }
            }
        }
        'thread/read' { $result = @{ thread = @{ id = $thread; cwd = $PWD.Path; turns = @(); status = @{ type = $(if ($pending) { 'active' } else { 'idle' }) } } } }
        'thread/loaded/list' { $result = @{ data = @($thread) } }
        'thread/backgroundTerminals/list' { $result = @{ data = @() } }
        'turn/start' {
            $slow = $request.params.input[0].text -eq 'Say hello slowly'
            if (-not $slow -and $request.params.input[0].text -ne 'Say hello') { throw "Expected the first message, not: $($request.params.input[0].text)" }
            $turn = @{ id = [guid]::NewGuid().ToString(); status = 'inProgress'; items = @() }
            $result = @{ turn = $turn }
        }
    }
    Write-Frame @{ id = $request.id; result = $result }
    if ($request.method -ne 'turn/start') { continue }
    Write-Frame @{ method = 'turn/started'; params = @{ threadId = $thread; turn = $turn } }
    $answer = 'Hello from the sample chat!'
    Add-Record 'event_msg' @{ type = 'task_started'; turn_id = $turn.id }
    Add-Record 'response_item' @{ type = 'message'; role = 'user'; id = "u-$($turn.id)"; content = @(@{ type = 'input_text'; text = $request.params.input[0].text }) }
    if ($slow) {
        Write-Frame @{ method = 'item/agentMessage/delta'; params = @{ threadId = $thread; turnId = $turn.id; itemId = "a-$($turn.id)"; delta = 'The first half. ' } }
        # Long enough for the app to be updated and started again meanwhile.
        $pending = $turn
        $finishAt = [DateTime]::UtcNow.AddSeconds(150)
        continue
    }
    Complete-Reply $turn $answer $answer
}

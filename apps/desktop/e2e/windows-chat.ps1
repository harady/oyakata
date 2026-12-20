# A local Codex stand-in for windows-installed.mjs. Only Windows PowerShell is needed.
$ErrorActionPreference = 'Stop'
if ($args -contains '--version') { 'codex-cli 0.179.0'; exit }
if ($args -contains 'login') { 'Logged in using ChatGPT'; exit }
if ($args -notcontains 'app-server') { exit }
if ((Get-Command node.exe,git.exe -ErrorAction SilentlyContinue)) { throw 'Unexpected developer tools' }
function Write-Frame($frame) {
    [Console]::WriteLine(($frame | ConvertTo-Json -Depth 12 -Compress))
}
$thread = [guid]::NewGuid().ToString()
while ($null -ne ($line = [Console]::ReadLine())) {
    $request = $line | ConvertFrom-Json
    if ($null -eq $request.id) { continue }
    $result = @{}
    switch ($request.method) {
        'initialize' { $result = @{ userAgent = 'test' } }
        'thread/start' {
            $result = @{
                thread = @{ id = $thread; cwd = $PWD.Path; turns = @() }
                model = 'sample'
                approvalPolicy = 'on-request'
                sandbox = @{ type = 'workspaceWrite' }
            }
        }
        'thread/read' { $result = @{ thread = @{ id = $thread; cwd = $PWD.Path; turns = @(); status = @{ type = 'idle' } } } }
        'turn/start' {
            if ($request.params.input[0].text -ne 'Say hello') { throw 'Expected the first message' }
            $turn = @{ id = [guid]::NewGuid().ToString(); status = 'inProgress'; items = @() }
            $result = @{ turn = $turn }
        }
    }
    Write-Frame @{ id = $request.id; result = $result }
    if ($request.method -ne 'turn/start') { continue }
    Write-Frame @{ method = 'turn/started'; params = @{ threadId = $thread; turn = $turn } }
    $answer = 'Hello from the sample chat!'
    Write-Frame @{ method = 'item/agentMessage/delta'; params = @{ threadId = $thread; turnId = $turn.id; itemId = 'a'; delta = $answer } }
    Write-Frame @{ method = 'item/completed'; params = @{ threadId = $thread; turnId = $turn.id; item = @{ id = 'a'; type = 'agentMessage'; text = $answer } } }
    $turn.status = 'completed'
    Write-Frame @{ method = 'turn/completed'; params = @{ threadId = $thread; turn = $turn } }
}

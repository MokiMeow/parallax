# Make 16 kHz mono 16-bit WAV clips with Windows text-to-speech, for local voice tests without a microphone.
# Usage: powershell -File scripts/make-voice.ps1 <outDir>
param([string]$OutDir = "$PSScriptRoot\..\.voice")
Add-Type -AssemblyName System.Speech
New-Item -ItemType Directory -Force $OutDir | Out-Null
$lines = @{
  'field-correction' = 'I am at pump B twenty one. Sorry, wait. It is B twelve, not B twenty one.'
  'field-spare'      = 'Both of us confirmed B twelve. Please request the seal kit S K twelve.'
  'stores-wrong'     = 'Reading back the kit. S K twenty one.'
}
foreach ($k in $lines.Keys) {
  $s = New-Object System.Speech.Synthesis.SpeechSynthesizer
  $s.Rate = 0
  $fmt = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(16000, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono)
  $s.SetOutputToWaveFile((Join-Path $OutDir "$k.wav"), $fmt)
  $s.Speak($lines[$k])
  $s.Dispose()
}
Get-ChildItem $OutDir | Select-Object Name, Length

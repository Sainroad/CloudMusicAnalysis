# Streams Windows media sessions as UTF-8 JSON lines (one snapshot per ~650 ms).
# Primary source: Windows SMTC. Fallback for NetEase Cloud Music (which does not
# always publish an SMTC session): window title + WASAPI audio session state.
$ErrorActionPreference = 'SilentlyContinue'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$nativeSource = @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

public static class SoundLensNative
{
    public class WindowInfo
    {
        public uint Pid;
        public string Title;
        public bool Visible;
    }

    public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

    [DllImport("user32.dll")]
    private static extern bool EnumWindows(EnumWindowsProc callback, IntPtr lParam);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetWindowTextW(IntPtr hWnd, StringBuilder text, int maxCount);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetWindowTextLengthW(IntPtr hWnd);

    [DllImport("user32.dll")]
    private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);

    [DllImport("user32.dll")]
    private static extern bool IsWindowVisible(IntPtr hWnd);

    public static WindowInfo[] GetWindows(uint[] pids)
    {
        HashSet<uint> wanted = new HashSet<uint>(pids ?? new uint[0]);
        List<WindowInfo> result = new List<WindowInfo>();
        if (wanted.Count == 0) return result.ToArray();
        EnumWindows(delegate(IntPtr hWnd, IntPtr lParam)
        {
            uint pid;
            GetWindowThreadProcessId(hWnd, out pid);
            if (!wanted.Contains(pid)) return true;
            int length = GetWindowTextLengthW(hWnd);
            if (length <= 0) return true;
            StringBuilder sb = new StringBuilder(length + 2);
            GetWindowTextW(hWnd, sb, sb.Capacity);
            string title = sb.ToString().Trim();
            if (title.Length == 0) return true;
            WindowInfo info = new WindowInfo();
            info.Pid = pid;
            info.Title = title;
            info.Visible = IsWindowVisible(hWnd);
            result.Add(info);
            return true;
        }, IntPtr.Zero);
        return result.ToArray();
    }

    [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
    public class MMDeviceEnumerator
    {
    }

    [ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    public interface IMMDeviceEnumerator
    {
        [PreserveSig] int EnumAudioEndpoints(int dataFlow, int stateMask, out IntPtr devices);
        [PreserveSig] int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice device);
        [PreserveSig] int GetDevice([MarshalAs(UnmanagedType.LPWStr)] string id, out IMMDevice device);
        [PreserveSig] int RegisterEndpointNotificationCallback(IntPtr client);
        [PreserveSig] int UnregisterEndpointNotificationCallback(IntPtr client);
    }

    [ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    public interface IMMDevice
    {
        [PreserveSig] int Activate(ref Guid iid, uint clsCtx, IntPtr activationParams, [MarshalAs(UnmanagedType.IUnknown)] out object iface);
        [PreserveSig] int OpenPropertyStore(uint access, out IntPtr properties);
        [PreserveSig] int GetId([MarshalAs(UnmanagedType.LPWStr)] out string id);
        [PreserveSig] int GetState(out uint state);
    }

    [ComImport, Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    public interface IAudioSessionManager2
    {
        [PreserveSig] int GetAudioSessionControl(IntPtr audioSessionGuid, uint streamFlags, out IntPtr sessionControl);
        [PreserveSig] int GetSimpleAudioVolume(IntPtr audioSessionGuid, uint streamFlags, out IntPtr simpleVolume);
        [PreserveSig] int GetSessionEnumerator(out IAudioSessionEnumerator sessionEnum);
        [PreserveSig] int RegisterSessionNotification(IntPtr notification);
        [PreserveSig] int UnregisterSessionNotification(IntPtr notification);
        [PreserveSig] int RegisterDuckNotification([MarshalAs(UnmanagedType.LPWStr)] string sessionId, IntPtr duckNotification);
        [PreserveSig] int UnregisterDuckNotification(IntPtr duckNotification);
    }

    [ComImport, Guid("E2F5BB11-0570-40CA-ACDD-3AA01277DEE8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    public interface IAudioSessionEnumerator
    {
        [PreserveSig] int GetCount(out int count);
        [PreserveSig] int GetSession(int index, out IAudioSessionControl2 session);
    }

    [ComImport, Guid("BFB7FF88-7239-4FC9-8FA2-07C950BE9C6D"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    public interface IAudioSessionControl2
    {
        [PreserveSig] int GetState(out int state);
        [PreserveSig] int GetDisplayName([MarshalAs(UnmanagedType.LPWStr)] out string name);
        [PreserveSig] int SetDisplayName([MarshalAs(UnmanagedType.LPWStr)] string value, ref Guid eventContext);
        [PreserveSig] int GetIconPath([MarshalAs(UnmanagedType.LPWStr)] out string path);
        [PreserveSig] int SetIconPath([MarshalAs(UnmanagedType.LPWStr)] string value, ref Guid eventContext);
        [PreserveSig] int GetGroupingParam(out Guid groupingId);
        [PreserveSig] int SetGroupingParam(ref Guid groupingId, ref Guid eventContext);
        [PreserveSig] int RegisterAudioSessionNotification(IntPtr client);
        [PreserveSig] int UnregisterAudioSessionNotification(IntPtr client);
        [PreserveSig] int GetSessionIdentifier([MarshalAs(UnmanagedType.LPWStr)] out string id);
        [PreserveSig] int GetSessionInstanceIdentifier([MarshalAs(UnmanagedType.LPWStr)] out string id);
        [PreserveSig] int GetProcessId(out uint processId);
        [PreserveSig] int IsSystemSoundsSession();
        [PreserveSig] int SetDuckingPreference(bool optOut);
    }

    // 1 = a matching process has an active audio stream (playing),
    // 2 = sessions exist for the process but none are active (paused / idle),
    // 0 = not found or WASAPI unavailable.
    public static int GetAudioState(uint[] pids)
    {
        if (pids == null || pids.Length == 0) return 0;
        HashSet<uint> wanted = new HashSet<uint>(pids);
        IMMDeviceEnumerator enumerator = null;
        IMMDevice device = null;
        object managerObj = null;
        IAudioSessionEnumerator sessionEnum = null;
        try
        {
            enumerator = (IMMDeviceEnumerator)(new MMDeviceEnumerator());
            int hr = enumerator.GetDefaultAudioEndpoint(0, 0, out device);
            if (hr != 0 || device == null) return 0;
            Guid iid = typeof(IAudioSessionManager2).GUID;
            hr = device.Activate(ref iid, 23, IntPtr.Zero, out managerObj);
            if (hr != 0 || managerObj == null) return 0;
            IAudioSessionManager2 manager = (IAudioSessionManager2)managerObj;
            hr = manager.GetSessionEnumerator(out sessionEnum);
            if (hr != 0 || sessionEnum == null) return 0;
            int count = 0;
            sessionEnum.GetCount(out count);
            bool sawAny = false;
            for (int i = 0; i < count; i++)
            {
                IAudioSessionControl2 session = null;
                try
                {
                    if (sessionEnum.GetSession(i, out session) != 0 || session == null) continue;
                    uint pid;
                    if (session.GetProcessId(out pid) != 0) continue;
                    if (!wanted.Contains(pid)) continue;
                    sawAny = true;
                    int state = 0;
                    if (session.GetState(out state) == 0 && state == 1) return 1;
                }
                catch
                {
                }
                finally
                {
                    if (session != null)
                    {
                        try { Marshal.ReleaseComObject(session); } catch { }
                    }
                }
            }
            return sawAny ? 2 : 0;
        }
        catch
        {
            return 0;
        }
        finally
        {
            if (sessionEnum != null) { try { Marshal.ReleaseComObject(sessionEnum); } catch { } }
            if (managerObj != null) { try { Marshal.ReleaseComObject(managerObj); } catch { } }
            if (device != null) { try { Marshal.ReleaseComObject(device); } catch { } }
            if (enumerator != null) { try { Marshal.ReleaseComObject(enumerator); } catch { } }
        }
    }
}
'@

try {
  Add-Type -TypeDefinition $nativeSource -Language CSharp -ErrorAction Stop | Out-Null
  $script:hasNative = $true
} catch {
  $script:hasNative = $false
}

function Get-NetEaseFallbackSession {
  if (-not $script:hasNative) { return $null }
  try {
    $procs = @(Get-Process -Name cloudmusic -ErrorAction SilentlyContinue)
    if ($procs.Count -eq 0) { return $null }
    [uint32[]]$pids = @($procs | ForEach-Object { [uint32]$_.Id })
    $windows = [SoundLensNative]::GetWindows($pids)
    $candidate = $null
    foreach ($w in $windows) {
      $title = [string]$w.Title
      if ([string]::IsNullOrWhiteSpace($title)) { continue }
      if ($title.EndsWith(' - 网易云音乐')) { $title = $title.Substring(0, $title.Length - 7).Trim() }
      if ($title -eq '网易云音乐' -or $title -eq 'NetEase Cloud Music') { continue }
      $idx = $title.IndexOf(' - ', [System.StringComparison]::Ordinal)
      if ($idx -le 0) { continue }
      $song = $title.Substring(0, $idx).Trim()
      $artist = $title.Substring($idx + 3).Trim()
      if ([string]::IsNullOrWhiteSpace($song) -or [string]::IsNullOrWhiteSpace($artist)) { continue }
      $score = 0
      if ($w.Visible) { $score += 2 }
      if ($null -eq $candidate -or $score -gt $candidate.Score) {
        $candidate = [pscustomobject]@{ Score = $score; WindowTitle = $title; Song = $song; Artist = $artist }
      }
    }
    if ($null -eq $candidate) { return $null }
    $audioState = 0
    try { $audioState = [SoundLensNative]::GetAudioState($pids) } catch { $audioState = 0 }
    $status = 'paused'
    if ($audioState -eq 1) { $status = 'playing' }
    return [ordered]@{
      sessionId   = 'cloudmusic.exe|window|' + $candidate.WindowTitle
      sourceAppId = 'cloudmusic.exe'
      title       = $candidate.Song
      artist      = $candidate.Artist
      album       = ''
      status      = $status
      positionMs  = 0
      durationMs  = 0
      hasTimeline = $false
      via         = 'window'
      audioState  = $audioState
    }
  } catch {
    return $null
  }
}

try {
  Add-Type -AssemblyName System.Runtime.WindowsRuntime | Out-Null

  $script:asTaskOp = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
  } | Select-Object -First 1)

  function Await-Op {
    param($Operation, [Type]$ResultType)
    $asTask = $script:asTaskOp.MakeGenericMethod($ResultType)
    $task = $asTask.Invoke($null, @($Operation))
    if (-not $task.Wait(5000)) { throw 'WinRT operation timed out' }
    return $task.Result
  }

  [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType=WindowsRuntime] | Out-Null
  [Windows.Media.Control.GlobalSystemMediaTransportControlsSession, Windows.Media.Control, ContentType=WindowsRuntime] | Out-Null
  [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties, Windows.Media.Control, ContentType=WindowsRuntime] | Out-Null
  $managerType = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]
  $propsType = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties]

  function Get-SessionManager {
    return Await-Op ($managerType::RequestAsync()) $managerType
  }

  $manager = Get-SessionManager

  while ($true) {
    $tick = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
    $list = New-Object System.Collections.ArrayList
    $sessions = @()

    try {
      if ($null -eq $manager) { $manager = Get-SessionManager }
      $sessions = $manager.GetSessions()
    } catch {
      try {
        $manager = Get-SessionManager
        $sessions = $manager.GetSessions()
      } catch {
        $sessions = @()
      }
    }

    foreach ($s in $sessions) {
      try {
        $sourceAppId = ''
        try { $sourceAppId = [string]$s.SourceAppUserModelId } catch { }

        $status = 'unknown'
        try {
          $info = $s.GetPlaybackInfo()
          if ($null -ne $info) { $status = ([string]$info.PlaybackStatus).ToLowerInvariant() }
        } catch { }

        $title = ''
        $artist = ''
        $album = ''
        try {
          $props = Await-Op ($s.TryGetMediaPropertiesAsync()) $propsType
          if ($null -ne $props) {
            $title = [string]$props.Title
            if ($null -eq $title) { $title = '' }
            $artist = [string]$props.Artist
            if ($null -eq $artist) { $artist = '' }
            $album = [string]$props.AlbumTitle
            if ($null -eq $album) { $album = '' }
          }
        } catch { }

        if ([string]::IsNullOrWhiteSpace($title)) { continue }

        $positionMs = [double]0
        $durationMs = [double]0
        $hasTimeline = $false
        try {
          $tl = $s.GetTimelineProperties()
          if ($null -ne $tl) {
            $startMs = [double]$tl.StartTime.TotalMilliseconds
            $endMs = [double]$tl.EndTime.TotalMilliseconds
            $rawPos = [double]$tl.Position.TotalMilliseconds
            $span = $endMs - $startMs
            if ($span -gt 1000) {
              $durationMs = $span
              $positionMs = [math]::Max(0, $rawPos - $startMs)
              $hasTimeline = $true
            } elseif ($endMs -gt 1000) {
              $durationMs = $endMs
              $positionMs = [math]::Max(0, $rawPos)
              $hasTimeline = $true
            }
            if ($durationMs -gt 0 -and $positionMs -gt $durationMs) { $positionMs = $durationMs }
          }
        } catch { }

        $item = [ordered]@{
          sessionId    = ($sourceAppId + '|' + $title)
          sourceAppId  = $sourceAppId
          title        = $title
          artist       = $artist
          album        = $album
          status       = $status
          positionMs   = [math]::Round($positionMs)
          durationMs   = [math]::Round($durationMs)
          hasTimeline  = $hasTimeline
        }
        [void]$list.Add($item)
      } catch { }
    }

    # NetEase desktop often does not publish an SMTC session. If none exists,
    # synthesize one from its window title + WASAPI audio session state.
    $hasNetEaseSmtc = $false
    foreach ($entry in $list) {
      if ([string]$entry.sourceAppId -match 'cloudmusic|netease|orpheus') { $hasNetEaseSmtc = $true; break }
    }
    if (-not $hasNetEaseSmtc) {
      $fallback = Get-NetEaseFallbackSession
      if ($null -ne $fallback) { [void]$list.Add($fallback) }
    }

    $payload = [ordered]@{
      ok        = $true
      timestamp = $tick
      sessions  = @($list.ToArray())
    }
    $json = $payload | ConvertTo-Json -Depth 4 -Compress
    [Console]::Out.WriteLine($json)
    [Console]::Out.Flush()
    Start-Sleep -Milliseconds 420
  }
} catch {
  $errPayload = [ordered]@{
    ok        = $false
    timestamp = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
    error     = [string]$_.Exception.Message
    sessions  = @()
  }
  [Console]::Out.WriteLine(($errPayload | ConvertTo-Json -Depth 3 -Compress))
  [Console]::Out.Flush()
  exit 1
}

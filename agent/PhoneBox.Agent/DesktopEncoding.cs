using System.Globalization;
using System.Diagnostics;
namespace PhoneBox.Agent;

/// <summary>Fixed encoder plans; no shell, listening socket, user-supplied arguments or audio capture.</summary>
internal static class DesktopEncoding
{
    public static string? Ffmpeg => File.Exists(Path.Combine(AppPaths.LocalDir, "tools", "bin", "ffmpeg"))
        ? Path.Combine(AppPaths.LocalDir, "tools", "bin", "ffmpeg") : ToolProcess.Find("ffmpeg");
    private static readonly Lazy<Task<bool>> NvencProbe = new(async () => {
        if (!OperatingSystem.IsLinux() || Ffmpeg is not { } tool) return false;
        try {
            var start = new ProcessStartInfo(tool) { UseShellExecute = false, WorkingDirectory = AppPaths.NeutralCwd };
            foreach (var arg in new[] { "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "color=size=320x180:rate=1", "-frames:v", "1", "-an", "-c:v", "h264_nvenc", "-preset", "p1", "-tune", "ull", "-f", "null", "-" }) start.ArgumentList.Add(arg);
            return (await ToolProcess.RunAsync(start, TimeSpan.FromSeconds(3), CancellationToken.None)).ExitCode == 0;
        } catch (Exception ex) when (ex is IOException or TimeoutException or OperationCanceledException or System.ComponentModel.Win32Exception) { return false; }
    });
    public static Task<bool> NvencAvailable() => NvencProbe.Value;
    public static bool Valid(string codec, string encoder) => codec is "vp8" or "h264" && encoder is "auto" or "x264" or "nvenc";
    public static string[] H264Arguments(MonitorRectangle rect, int width, int height, int fps, int bitrate, string encoder, string display)
    {
        string N(int n) => n.ToString(CultureInfo.InvariantCulture);
        // DISPLAY is the local host environment, never provided by a phone.
        if (!System.Text.RegularExpressions.Regex.IsMatch(display, @"^:\d+(\.\d+)?$")) throw new IOException("A local X11 display is required");
        var args = new List<string> { "-hide_banner", "-loglevel", "error", "-nostdin", "-f", "x11grab", "-draw_mouse", "1",
            "-framerate", N(fps), "-video_size", $"{N(rect.Width)}x{N(rect.Height)}", "-i", $"{display}+{N(rect.X)},{N(rect.Y)}",
            "-an", "-vf", $"scale={N(width)}:{N(height)}", "-pix_fmt", "yuv420p", "-c:v", encoder == "nvenc" ? "h264_nvenc" : "libx264" };
        args.AddRange(encoder == "nvenc" ? ["-preset", "p1", "-tune", "ull", "-rc-lookahead", "0"] : ["-preset", "ultrafast", "-tune", "zerolatency"]);
        args.AddRange(["-profile:v", "baseline", "-level:v", "4.0", "-bf", "0", "-g", N(fps), "-b:v", N(bitrate), "-maxrate", N(bitrate),
            "-bufsize", N(bitrate / 4), "-movflags", "+empty_moov+default_base_moof+frag_keyframe", "-frag_duration", "100000", "-flush_packets", "1", "-f", "mp4", "pipe:1"]);
        return args.ToArray();
    }
}

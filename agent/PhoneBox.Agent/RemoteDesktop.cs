using System.Diagnostics;
using System.Globalization;
using System.Text.Json;

namespace PhoneBox.Agent;

/// <summary>On-demand desktop snapshots and bounded input through the existing paired TLS API.</summary>
public sealed class RemoteDesktop(ConfigStore config, VirtualMonitorSessions sessions) : IAsyncDisposable
{
    public const string WidgetType = "remote-desktop";
    private readonly SemaphoreSlim capture = new(1, 1), input = new(1, 1);
    private readonly SemaphoreSlim encoders = new(2, 2);
    private readonly DesktopSnapshotWorker snapshotWorker = new();
    private byte[]? picture;
    private string pictureMime = "image/jpeg", pictureQuality = "";
    private string? pictureScreen;
    private long pictureAt;
    private long? pictureGeneration;
    private static readonly Lazy<string> Script = new(() =>
    {
        using var stream = AppPaths.Resource("desktop-bridge.py") ?? throw new IOException("Missing desktop helper");
        using var reader = new StreamReader(stream);
        return reader.ReadToEnd();
    });
    private static readonly Dictionary<string, string> Keys = new(StringComparer.Ordinal)
    {
        ["Enter"] = "Return", ["Backspace"] = "BackSpace", ["Tab"] = "Tab", ["Escape"] = "Escape",
        ["Left"] = "Left", ["Right"] = "Right", ["Up"] = "Up", ["Down"] = "Down",
        ["Copy"] = "ctrl+c", ["Paste"] = "ctrl+v", ["SelectAll"] = "ctrl+a", ["Undo"] = "ctrl+z",
        ["SwitchApp"] = "alt+Tab", ["Super"] = "Super_L",
        ["MoveRight"] = "super+shift+Right", ["MoveLeft"] = "super+shift+Left",
    };

    internal static bool Allowed(AgentConfig cfg, string page, string widget, bool control = false)
    {
        var selected = cfg.Pages.FirstOrDefault(p => p.Enabled && p.Id == page);
        if (selected is null) return false;
        return new AgentConfig { Pages = [selected] }.Widgets(enabledPagesOnly: true)
            .Any(w => w.Type == WidgetType && w.Id == widget && w.Bool("share") == true && (!control || w.Bool("control") == true));
    }

    internal static bool ValidInput(DesktopInput value) => value.Action switch
    {
        "move" or "click" or "rightclick" or "doubleclick" => Point(value.X, value.Y),
        "drag" => Point(value.X, value.Y) && Point(value.EndX, value.EndY),
        "scroll" => value.Delta is >= -5 and <= 5 && value.Delta != 0,
        "key" => value.Key is not null && Keys.ContainsKey(value.Key),
        "text" => value.Text is { Length: > 0 and <= 500 } text && !text.Any(c => char.IsControl(c) && c != '\n' && c != '\t'),
        "display-settings" or "extend" or "stop-extension" => true,
        _ => false,
    };
    private static bool Point(double? x, double? y) => x is { } xx && double.IsFinite(xx) && xx is >= 0 and <= 1
        && y is { } yy && double.IsFinite(yy) && yy is >= 0 and <= 1;

    private static string? Xdo => ToolProcess.Find("xdotool") is { } found ? found
        : File.Exists(Path.Combine(AppPaths.LocalDir, "tools", "bin", "xdotool")) ? Path.Combine(AppPaths.LocalDir, "tools", "bin", "xdotool") : null;
    private static bool Supported => OperatingSystem.IsLinux() && string.IsNullOrEmpty(Environment.GetEnvironmentVariable("WAYLAND_DISPLAY"));
    private static IResult Denied() => Results.Json(new { error = "Enable desktop sharing in this widget's settings on the laptop." }, statusCode: 403);

    private static async Task<JsonElement> Helper(object request, CancellationToken ct)
    {
        var python = ToolProcess.Find("python3") ?? throw new IOException("Python is unavailable");
        var start = new ProcessStartInfo(python);
        start.ArgumentList.Add("-c"); start.ArgumentList.Add(Script.Value);
        var result = await ToolProcess.RunAsync(start, TimeSpan.FromSeconds(8), ct, JsonSerializer.Serialize(request));
        if (result.ExitCode != 0) throw new IOException("Desktop capture is unavailable");
        using var doc = JsonDocument.Parse(result.Output);
        return doc.RootElement.Clone();
    }

    private async Task<IResult> Status(string page, string widget, CancellationToken ct)
    {
        if (!Allowed(config.Get(), page, widget)) return Denied();
        if (!Supported) return Results.Json(new { supported = false, error = "Remote desktop currently requires Linux X11." });
        try
        {
            var state = await Helper(new { action = "status" }, ct);
            return Results.Json(new { supported = true, screens = state.GetProperty("screens"),
                extensionAvailable = state.GetProperty("extensionAvailable").GetBoolean(),
                virtualAvailable = state.GetProperty("virtualAvailable").GetBoolean(), virtualActive = state.GetProperty("virtualActive").GetBoolean(),
                sessions = new { version = 1, maxSessions = 2, extendEnabled = config.Get().Pages.Any(p => p.Id == page && new AgentConfig { Pages = [p] }.Widgets(true).Any(w => w.Id == widget && w.Bool("allowVirtualMonitor") == true)), evdiPrepared = Directory.Exists("/sys/module/evdi") },
                videoAvailable = ToolProcess.Find("gst-launch-1.0") is not null, h264Available = DesktopEncoding.Ffmpeg is not null, nvencAvailable = await DesktopEncoding.NvencAvailable(),
                canControl = Xdo is not null && Allowed(config.Get(), page, widget, control: true) });
        }
        catch (Exception ex) when (ex is IOException or TimeoutException or JsonException)
        { return Results.Json(new { supported = false, error = "Desktop capture is unavailable. Check X11 and Python Pillow." }); }
    }

    private async Task<IResult> Frame(string page, string widget, string screen, string? quality, string? session, long? generation, HttpContext ctx)
    {
        quality ??= "balanced";
        ctx.Response.Headers.CacheControl = "no-store";
        if (!ValidQuality(quality)) return Results.BadRequest();
        if (!Allowed(config.Get(), page, widget) || !sessions.Authorize(session, generation, ctx.Request.Headers[VirtualMonitorSessions.Header], page, widget, screen)) return Denied();
        if (!Supported || screen.Length > 100) return Results.BadRequest();
        if (!await capture.WaitAsync(0, ctx.RequestAborted)) return Results.StatusCode(429);
        try
        {
            var now = Environment.TickCount64;
            if (session is null || picture is null || pictureScreen != screen || pictureQuality != quality || pictureGeneration != generation || now - pictureAt > 80)
            {
                var frame = await snapshotWorker.Frame(Script.Value, new { action = "frame", screen, quality }, ctx.RequestAborted);
                picture = Convert.FromBase64String(frame.GetProperty("jpeg").GetString()!);
                pictureScreen = screen; pictureAt = now; pictureQuality = quality; pictureGeneration = generation;
                pictureMime = frame.TryGetProperty("mime", out var mime) && mime.GetString() == "image/png" ? "image/png" : "image/jpeg";
            }
            // A local settings change while capture ran revokes access to the resulting picture as well.
            if (!Allowed(config.Get(), page, widget) || !sessions.Authorize(session, generation, ctx.Request.Headers[VirtualMonitorSessions.Header], page, widget, screen)) { picture = null; return Denied(); }
            return Results.Bytes(picture, pictureMime);
        }
        catch (Exception ex) when (ex is IOException or TimeoutException or JsonException or FormatException)
        { picture = null; return Results.Json(new { error = "Desktop capture failed. Try refreshing the screen list." }, statusCode: 503); }
        finally { capture.Release(); }
    }

    private async Task<IResult> Input(string page, string widget, DesktopInput value, HttpContext ctx, CancellationToken ct)
    {
        if (!Allowed(config.Get(), page, widget, control: true) || !sessions.Authorize(value.Session, value.Generation, ctx.Request.Headers[VirtualMonitorSessions.Header], page, widget, value.Screen ?? "")) return Denied();
        if (value.Session is not null && value.Action is "extend" or "stop-extension" or "display-settings") return Results.BadRequest();
        if (!Supported || !ValidInput(value)) return Results.BadRequest(new { error = "Unsupported input" });
        if (!await input.WaitAsync(0, ct)) return Results.StatusCode(429);
        try
        {
            using var topology = await sessions.EnterTopology(ct);
            var args = new List<string>();
            if (value.Action is "extend" or "stop-extension")
            {
                if (!Allowed(config.Get(), page, widget, control: true) || !sessions.Authorize(value.Session, value.Generation, ctx.Request.Headers[VirtualMonitorSessions.Header], page, widget, value.Screen ?? "")) return Denied();
                await Helper(new { action = value.Action }, ct);
                return Results.Ok(new { ok = true });
            }
            if (value.Action == "display-settings")
            {
                var settings = ToolProcess.Find("cinnamon-settings");
                if (settings is null) return Results.BadRequest(new { error = "Open Display Settings on the laptop." });
                var start = new ProcessStartInfo(settings) { UseShellExecute = false };
                start.ArgumentList.Add("display");
                using var process = Process.Start(start);
                return Results.Ok(new { ok = true });
            }
            var tool = Xdo;
            if (tool is null) return Results.BadRequest(new { error = "Install xdotool on the laptop to enable input." });
            switch (value.Action)
            {
                case "move": case "click": case "rightclick": case "doubleclick": case "drag":
                    JsonElement monitor;
                    if (value.Session is not null && sessions.Rectangle(value.Session) is { } rect)
                        monitor = JsonSerializer.SerializeToElement(rect, new JsonSerializerOptions(JsonSerializerDefaults.Web));
                    else {
                        var state = await Helper(new { action = "status" }, ct);
                        monitor = state.GetProperty("screens").EnumerateArray().FirstOrDefault(s => s.GetProperty("id").GetString() == value.Screen);
                    }
                    if (monitor.ValueKind != JsonValueKind.Object) return Results.BadRequest(new { error = "Unknown display" });
                    var x = monitor.GetProperty("x").GetInt32() + (int)Math.Round(value.X!.Value * (monitor.GetProperty("width").GetInt32() - 1));
                    var y = monitor.GetProperty("y").GetInt32() + (int)Math.Round(value.Y!.Value * (monitor.GetProperty("height").GetInt32() - 1));
                    args.AddRange(["mousemove", "--sync", x.ToString(CultureInfo.InvariantCulture), y.ToString(CultureInfo.InvariantCulture)]);
                    if (value.Action == "drag")
                    {
                        var endX = monitor.GetProperty("x").GetInt32() + (int)Math.Round(value.EndX!.Value * (monitor.GetProperty("width").GetInt32() - 1));
                        var endY = monitor.GetProperty("y").GetInt32() + (int)Math.Round(value.EndY!.Value * (monitor.GetProperty("height").GetInt32() - 1));
                        args.AddRange(["mousedown", "1", "sleep", "0.06", "mousemove", "--sync", endX.ToString(CultureInfo.InvariantCulture), endY.ToString(CultureInfo.InvariantCulture), "mouseup", "1"]);
                        break;
                    }
                    if (value.Action == "move") break;
                    args.Add("click");
                    if (value.Action == "doubleclick") args.AddRange(["--repeat", "2", "--delay", "100"]);
                    args.Add(value.Action == "rightclick" ? "3" : "1");
                    break;
                case "scroll":
                    args.AddRange(["click", "--repeat", Math.Abs(value.Delta!.Value).ToString(CultureInfo.InvariantCulture), value.Delta > 0 ? "5" : "4"]);
                    break;
                case "key": args.AddRange(["key", "--clearmodifiers", Keys[value.Key!]]); break;
                case "text": args.AddRange(["type", "--clearmodifiers", "--delay", "1", "--file", "-"]); break;
            }
            if (!Allowed(config.Get(), page, widget, control: true) || !sessions.Authorize(value.Session, value.Generation, ctx.Request.Headers[VirtualMonitorSessions.Header], page, widget, value.Screen ?? "")) return Denied();
            if (!sessions.AcceptInput(value.Session, value.Seq)) return Results.Json(new { error = "stale_input" }, statusCode: 409);
            var command = new ProcessStartInfo(tool);
            foreach (var arg in args) command.ArgumentList.Add(arg);
            ToolProcess.Result result;
            try { result = await ToolProcess.RunAsync(command, TimeSpan.FromSeconds(5), ct, value.Action == "text" ? value.Text : null); }
            finally
            {
                if (value.Action == "drag")
                {
                    var release = new ProcessStartInfo(tool);
                    release.ArgumentList.Add("mouseup"); release.ArgumentList.Add("1");
                    try { await ToolProcess.RunAsync(release, TimeSpan.FromSeconds(2), CancellationToken.None); } catch (Exception) { }
                }
            }
            return result.ExitCode == 0 ? Results.Ok(new { ok = true })
                : Results.Json(new { error = "The desktop refused this input." }, statusCode: 503);
        }
        catch (Exception ex) when (ex is IOException or TimeoutException or JsonException or InvalidOperationException)
        { return Results.Json(new { error = "Desktop input is unavailable." }, statusCode: 503); }
        finally { input.Release(); }
    }

    internal static bool ValidQuality(string quality) => quality is "eco" or "balanced" or "sharp";
    internal static (int Width, int Height, int Bitrate) VideoSize(int width, int height, string quality)
    {
        var maxWidth = quality == "eco" ? 960 : quality == "balanced" ? 1280 : 1920;
        var maxHeight = quality == "eco" ? 540 : quality == "balanced" ? 720 : 1080;
        var scale = Math.Min(1d, Math.Min((double)maxWidth / width, (double)maxHeight / height));
        return (Math.Max(2, (int)(width * scale) / 2 * 2), Math.Max(2, (int)(height * scale) / 2 * 2), quality == "sharp" ? 6000000 : quality == "balanced" ? 3000000 : 1500000);
    }

    private async Task Video(string page, string widget, string screen, string? quality, int? fps, string? codec, string? encoder, string? session, long? generation, HttpContext ctx)
    {
        quality ??= "sharp"; fps ??= 30; codec ??= "vp8"; encoder ??= "auto";
        if (!DesktopEncoding.Valid(codec, encoder)) { ctx.Response.StatusCode = 400; return; }
        ctx.Response.Headers.CacheControl = "no-store";
        if (!Allowed(config.Get(), page, widget) || !sessions.Authorize(session, generation, ctx.Request.Headers[VirtualMonitorSessions.Header], page, widget, screen)) { await Denied().ExecuteAsync(ctx); return; }
        var tool = codec == "h264" ? DesktopEncoding.Ffmpeg : ToolProcess.Find("gst-launch-1.0");
        if (!Supported || tool is null) { ctx.Response.StatusCode = 503; return; }
        if (!ValidQuality(quality) || fps is not (15 or 30) || screen.Length > 100) { ctx.Response.StatusCode = 400; return; }
        if (!await encoders.WaitAsync(0, ctx.RequestAborted)) { ctx.Response.StatusCode = 429; return; }
        Process? process = null;
        using var lifetime = CancellationTokenSource.CreateLinkedTokenSource(ctx.RequestAborted);
        Task? watch = null, diagnostic = null;
        try
        {
            var state = await Helper(new { action = "status" }, lifetime.Token);
            var monitor = state.GetProperty("screens").EnumerateArray().FirstOrDefault(s => s.GetProperty("id").GetString() == screen);
            if (monitor.ValueKind != JsonValueKind.Object) { ctx.Response.StatusCode = 400; return; }
            var x = monitor.GetProperty("x").GetInt32(); var y = monitor.GetProperty("y").GetInt32();
            var width = monitor.GetProperty("width").GetInt32(); var height = monitor.GetProperty("height").GetInt32();
            if (x < 0 || y < 0 || width <= 0 || height <= 0 || (long)width * height > 40000000) { ctx.Response.StatusCode = 400; return; }
            var size = VideoSize(width, height, quality);
            var start = new ProcessStartInfo(tool) { UseShellExecute = false, RedirectStandardOutput = true, RedirectStandardError = true, CreateNoWindow = true, WorkingDirectory = AppPaths.NeutralCwd };
            string N(int n) => n.ToString(CultureInfo.InvariantCulture);
            var args = new[] { "-q", "ximagesrc", "use-damage=false", "show-pointer=true", "do-timestamp=true",
                "startx=" + N(x), "starty=" + N(y), "endx=" + N(x + width - 1), "endy=" + N(y + height - 1),
                "!", "video/x-raw,framerate=" + N(fps.Value) + "/1", "!", "queue", "leaky=downstream", "max-size-buffers=2", "max-size-bytes=0", "max-size-time=0",
                "!", "videoconvert", "!", "videoscale", "!", "video/x-raw,width=" + N(size.Width) + ",height=" + N(size.Height),
                "!", "vp8enc", "deadline=1", "cpu-used=8", "lag-in-frames=0", "end-usage=cbr", "buffer-size=500", "buffer-initial-size=100", "buffer-optimal-size=200", "threads=4", "target-bitrate=" + N(size.Bitrate), "keyframe-max-dist=" + N(fps.Value / 2),
                "!", "webmmux", "streamable=true", "min-cluster-duration=100000000", "max-cluster-duration=200000000", "!", "fdsink", "fd=1", "sync=false" };
            if (codec == "h264") args = DesktopEncoding.H264Arguments(new(screen, width, height, x, y), size.Width, size.Height, fps.Value, size.Bitrate, encoder, Environment.GetEnvironmentVariable("DISPLAY") ?? "");
            foreach (var arg in args) start.ArgumentList.Add(arg);
            process = Process.Start(start) ?? throw new IOException("Video encoder unavailable");
            // Drain diagnostics without retaining or logging desktop data or environment.
            diagnostic = process.StandardError.BaseStream.CopyToAsync(Stream.Null, lifetime.Token);
            watch = Task.Run(async () => {
                var tick = 0;
                try {
                    while (!lifetime.IsCancellationRequested) {
                        await Task.Delay(250, lifetime.Token);
                        if (!Allowed(config.Get(), page, widget) || !sessions.Authorize(session, generation, ctx.Request.Headers[VirtualMonitorSessions.Header], page, widget, screen)) { lifetime.Cancel(); break; }
                        if (++tick % 8 == 0) {
                            var current = await Helper(new { action = "status" }, lifetime.Token);
                            var same = current.GetProperty("screens").EnumerateArray().Any(s => s.GetRawText() == monitor.GetRawText());
                            if (!same) { lifetime.Cancel(); break; }
                        }
                    }
                } catch (Exception ex) when (ex is IOException or TimeoutException or JsonException or OperationCanceledException) { lifetime.Cancel(); }
            }, lifetime.Token);
            ctx.Response.ContentType = codec == "h264" ? "video/mp4" : "video/webm";
            var buffer = new byte[65536];
            while (!lifetime.IsCancellationRequested)
            {
                var count = await process.StandardOutput.BaseStream.ReadAsync(buffer, lifetime.Token).AsTask().WaitAsync(TimeSpan.FromSeconds(10), lifetime.Token);
                if (count == 0) { if (!ctx.Response.HasStarted) ctx.Response.StatusCode = 503; break; }
                if (!Allowed(config.Get(), page, widget) || !sessions.Authorize(session, generation, ctx.Request.Headers[VirtualMonitorSessions.Header], page, widget, screen)) break;
                await ctx.Response.Body.WriteAsync(buffer.AsMemory(0, count), lifetime.Token);
                await ctx.Response.Body.FlushAsync(lifetime.Token);
            }
            lifetime.Cancel();

        }
        catch (Exception ex) when (ex is IOException or OperationCanceledException or TimeoutException or JsonException or System.ComponentModel.Win32Exception)
        { if (!ctx.Response.HasStarted && !ctx.RequestAborted.IsCancellationRequested) ctx.Response.StatusCode = 503; }
        finally
        {
            lifetime.Cancel();
            if (process is not null) {
                try { if (!process.HasExited) process.Kill(entireProcessTree: true); await process.WaitForExitAsync().WaitAsync(TimeSpan.FromSeconds(3)); } catch (Exception ex) when (ex is InvalidOperationException or TimeoutException or System.ComponentModel.Win32Exception) { }
                process.Dispose();
            }
            if (diagnostic is not null) { try { await diagnostic.WaitAsync(TimeSpan.FromSeconds(3)); } catch (Exception ex) when (ex is OperationCanceledException or IOException or TimeoutException or ObjectDisposedException) { } }
            if (watch is not null) { try { await watch; } catch (OperationCanceledException) { } }
            encoders.Release();
        }
    }

    public async ValueTask DisposeAsync()
    {
        await capture.WaitAsync();
        try { await snapshotWorker.DisposeAsync(); picture = null; }
        finally { capture.Release(); }
    }

    public static void Map(WebApplication app)
    {
        app.MapGet("/api/desktop/status", (string page, string widget, RemoteDesktop service, CancellationToken ct) => service.Status(page, widget, ct));
        app.MapGet("/api/desktop/frame", (string page, string widget, string screen, string? quality, string? session, long? generation, RemoteDesktop service, HttpContext ctx) => service.Frame(page, widget, screen, quality, session, generation, ctx));
        app.MapGet("/api/desktop/stream", (string page, string widget, string screen, string? quality, int? fps, string? codec, string? encoder, string? session, long? generation, RemoteDesktop service, HttpContext ctx) => service.Video(page, widget, screen, quality, fps, codec, encoder, session, generation, ctx));
        app.MapPost("/api/desktop/session", (string page, string widget, MonitorRequest request, VirtualMonitorSessions service, HttpContext ctx) => service.Control(page, widget, request, ctx));
        app.MapPost("/api/desktop/input", (string page, string widget, DesktopInput value, RemoteDesktop service, HttpContext ctx, CancellationToken ct) => service.Input(page, widget, value, ctx, ct));
    }
}

public sealed record DesktopInput(string Action, string? Screen = null, double? X = null, double? Y = null,
    int? Delta = null, string? Key = null, string? Text = null, double? EndX = null, double? EndY = null, string? Session = null, long? Generation = null, long? Seq = null);

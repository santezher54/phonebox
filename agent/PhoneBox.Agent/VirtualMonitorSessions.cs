using System.Collections.Concurrent;
using System.Diagnostics;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace PhoneBox.Agent;

/// <summary>Leased monitor ownership over PhoneBox's existing authenticated transport.</summary>
public sealed class VirtualMonitorSessions : BackgroundService
{
    private readonly ConfigStore config;
    private readonly Func<IMonitorWorker> createWorker;
    public VirtualMonitorSessions(ConfigStore config) : this(config, () => new Worker()) { }
    internal VirtualMonitorSessions(ConfigStore config, Func<IMonitorWorker> createWorker) { this.config = config; this.createWorker = createWorker; }
    internal interface IMonitorWorker : IAsyncDisposable { Task<JsonElement> Request(object request, CancellationToken ct); }
    public const string Header = "X-PhoneBox-Session";
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    private readonly ConcurrentDictionary<string, Lease> leases = new();
    private readonly SemaphoreSlim operations = new(1, 1);
    private sealed class Lease(string id, byte[] token, string page, string widget, string mode, IMonitorWorker worker, MonitorRectangle rectangle, bool owned)
    {
        public readonly string Id = id, Page = page, Widget = widget, Mode = mode;
        public readonly byte[] Token = token;
        public readonly IMonitorWorker Worker = worker;
        public MonitorRectangle Rectangle = rectangle;
        public volatile bool Reconfiguring;
        public long LastInputSequence;
        public long Generation = 1, Expires = Environment.TickCount64 + 15000;
        public readonly bool Owned = owned;
    }
    internal sealed class Worker : IMonitorWorker
    {
        private readonly Process process;
        private readonly Task diagnostics;
        public Worker()
        {
            var python = ToolProcess.Find("python3") ?? throw new IOException("Python unavailable");
            using var resource = AppPaths.Resource("monitor-worker.py") ?? throw new IOException("Monitor worker unavailable");
            using var reader = new StreamReader(resource);
            var start = new ProcessStartInfo(python) { UseShellExecute = false, RedirectStandardInput = true,
                RedirectStandardOutput = true, RedirectStandardError = true, CreateNoWindow = true, WorkingDirectory = AppPaths.NeutralCwd };
            start.ArgumentList.Add("-u"); start.ArgumentList.Add("-c"); start.ArgumentList.Add(reader.ReadToEnd());
            start.ArgumentList.Add(Path.Combine(AppPaths.LocalDir, "monitor", "phonebox-monitor"));
            process = Process.Start(start) ?? throw new IOException("Monitor worker could not start");
            diagnostics = process.StandardError.BaseStream.CopyToAsync(Stream.Null);
        }
        public async Task<JsonElement> Request(object request, CancellationToken ct)
        {
            using var deadline = CancellationTokenSource.CreateLinkedTokenSource(ct); deadline.CancelAfter(TimeSpan.FromSeconds(20));
            await process.StandardInput.WriteLineAsync(JsonSerializer.Serialize(request, Json).AsMemory(), deadline.Token);
            await process.StandardInput.FlushAsync(deadline.Token);
            var line = await process.StandardOutput.ReadLineAsync(deadline.Token);
            if (line is null || line.Length > 8192) throw new IOException("Monitor worker stopped");
            using var result = JsonDocument.Parse(line);
            if (!result.RootElement.GetProperty("ok").GetBoolean()) throw new IOException("Monitor backend unavailable or operation rejected");
            return result.RootElement.Clone();
        }
        public async ValueTask DisposeAsync()
        {
            try { process.StandardInput.Close(); await process.WaitForExitAsync().WaitAsync(TimeSpan.FromSeconds(12)); }
            catch (Exception ex) when (ex is IOException or TimeoutException or InvalidOperationException) {
                try { if (!process.HasExited) process.Kill(entireProcessTree: true); } catch (InvalidOperationException) { }
            }
            try { await diagnostics.WaitAsync(TimeSpan.FromSeconds(3)); } catch (Exception ex) when (ex is IOException or TimeoutException or ObjectDisposedException) { }
            process.Dispose();
        }
    }

    internal static bool ValidSettings(MonitorRequest value) => value.Mode is "mirror" or "extend"
        && (value.Width, value.Height) is (1280, 720) or (1920, 1080) or (2560, 1440) or (3840, 2160)
        && value.RefreshHz is 30 or 60 && value.Position is "left" or "right" or "above" or "below" or "mirror"
        && value.Rotation is "normal" or "left" or "right" or "inverted";
    internal static bool TokenMatches(string? supplied, byte[] digest) => supplied is { Length: 64 }
        && CryptographicOperations.FixedTimeEquals(SHA256.HashData(Encoding.UTF8.GetBytes(supplied)), digest);
    internal static (int X, int Y) MapPoint(MonitorRectangle rect, double x, double y) =>
        (rect.X + (int)Math.Round(x * (rect.Width - 1)), rect.Y + (int)Math.Round(y * (rect.Height - 1)));

    private WidgetConfig? Selected(string page, string widget)
    {
        var selected = config.Get().Pages.FirstOrDefault(p => p.Enabled && p.Id == page);
        return selected is null ? null : new AgentConfig { Pages = [selected] }.Widgets(true).FirstOrDefault(w => w.Id == widget && w.Type == RemoteDesktop.WidgetType);
    }
    private bool Permitted(Lease lease) => RemoteDesktop.Allowed(config.Get(), lease.Page, lease.Widget, lease.Mode == "extend")
        && (lease.Mode != "extend" || Selected(lease.Page, lease.Widget)?.Bool("allowVirtualMonitor") == true);

    public bool Authorize(string? id, long? generation, string? token, string page, string widget, string screen)
    {
        if (id is null) return generation is null && !leases.Values.Any(l => l.Owned && l.Rectangle.Id == screen); // compatibility for the existing mirror-only viewer
        return leases.TryGetValue(id, out var lease) && lease.Expires > Environment.TickCount64
            && !lease.Reconfiguring && lease.Generation == generation && lease.Page == page && lease.Widget == widget
            && lease.Rectangle.Id == screen && Permitted(lease) && TokenMatches(token, lease.Token);
    }
    internal async Task<IDisposable> EnterTopology(CancellationToken ct) { await operations.WaitAsync(ct); return new Release(operations); }
    private sealed class Release(SemaphoreSlim gate) : IDisposable { public void Dispose() => gate.Release(); }
    internal bool AcceptInput(string? id, long? sequence)
    {
        if (id is null) return true;
        if (!leases.TryGetValue(id, out var lease) || sequence is null || sequence <= lease.LastInputSequence) return false;
        lease.LastInputSequence = sequence.Value; return true; // called only inside EnterTopology
    }
    public MonitorRectangle? Rectangle(string? id) => id is not null && leases.TryGetValue(id, out var lease) ? lease.Rectangle : null;
    private static MonitorRectangle Parse(JsonElement response)
    {
        var rect = response.GetProperty("rectangle").Deserialize<MonitorRectangle>(Json) ?? throw new IOException("Invalid monitor rectangle");
        if (rect.Id.Length > 100 || rect.Width is < 1 or > 8192 || rect.Height is < 1 or > 8192 || rect.X is < 0 or > 32768 || rect.Y is < 0 or > 32768 || (long)rect.Width * rect.Height > 40000000)
            throw new IOException("Invalid monitor geometry");
        return rect;
    }
    private object Public(Lease lease) => new { version = 1, session = lease.Id, generation = lease.Generation, leaseMs = 15000,
        mode = lease.Mode, rectangle = lease.Rectangle, owned = lease.Owned, codec = "vp8", transport = "webm-http", control = RemoteDesktop.Allowed(config.Get(), lease.Page, lease.Widget, true) };

    public async Task<IResult> Control(string page, string widget, MonitorRequest request, HttpContext ctx)
    {
        if (!OperatingSystem.IsLinux() || !string.IsNullOrEmpty(Environment.GetEnvironmentVariable("WAYLAND_DISPLAY")))
            return Results.Json(new { error = "x11_required" }, statusCode: 409);
        await operations.WaitAsync(ctx.RequestAborted);
        try
        {
            if (request.Operation == "open")
            {
                if (!RemoteDesktop.Allowed(config.Get(), page, widget, request.Mode == "extend")) return Results.StatusCode(403);
                if (!ValidSettings(request)) return Results.BadRequest(new { error = "unsupported_settings" });
                if (leases.Count >= 2 || request.Mode == "extend" && leases.Values.Any(l => l.Owned)) return Results.StatusCode(429);
                var selected = Selected(page, widget);
                if (request.Mode == "extend" && selected?.Bool("allowVirtualMonitor") != true)
                    return Results.Json(new { error = "Enable virtual monitor management on the laptop first." }, statusCode: 403);
                var backend = selected?.Str("monitorBackend") ?? "evdi";
                if (backend is not ("evdi" or "randr" or "existing")) return Results.BadRequest();
                var worker = createWorker();
                try
                {
                    var result = await worker.Request(new { operation = "open", request.Mode, backend, screen = backend == "randr" ? selected?.Str("monitorConnector") : request.Screen,
                        request.Width, request.Height, request.RefreshHz, request.Position, request.Rotation }, ctx.RequestAborted);
                    if (!RemoteDesktop.Allowed(config.Get(), page, widget, request.Mode == "extend") || request.Mode == "extend" && Selected(page, widget)?.Bool("allowVirtualMonitor") != true) { await worker.DisposeAsync(); return Results.StatusCode(403); }
                    var id = Guid.NewGuid().ToString("N"); var token = Convert.ToHexString(RandomNumberGenerator.GetBytes(32)).ToLowerInvariant();
                    var lease = new Lease(id, SHA256.HashData(Encoding.UTF8.GetBytes(token)), page, widget, request.Mode, worker, Parse(result), result.GetProperty("owned").GetBoolean());
                    leases[id] = lease;
                    return Results.Json(new { status = Public(lease), leaseToken = token });
                }
                catch { await worker.DisposeAsync(); throw; }
            }
            if (request.Session is null || !leases.TryGetValue(request.Session, out var current)
                || current.Page != page || current.Widget != widget || !TokenMatches(ctx.Request.Headers[Header], current.Token)) return Results.StatusCode(403);
            if (request.Operation == "close") { await Close(current.Id); return Results.Ok(new { closed = true }); }
            if (!Permitted(current) || current.Expires <= Environment.TickCount64) { await Close(current.Id); return Results.StatusCode(410); }
            if (request.Generation != current.Generation) return Results.Json(new { error = "stale_generation" }, statusCode: 409);
            if (request.Operation is not ("configure" or "renew")) return Results.BadRequest();
            if (request.Operation == "configure" && (!ValidSettings(request) || !current.Owned || !RemoteDesktop.Allowed(config.Get(), page, widget, true))) return Results.StatusCode(403);
            if (request.Operation == "configure") { current.Reconfiguring = true; Interlocked.Increment(ref current.Generation); }
            var reply = await current.Worker.Request(new { request.Operation, request.Width, request.Height, request.RefreshHz, request.Position, request.Rotation }, ctx.RequestAborted);
            var rectangle = Parse(reply);
            if (request.Operation != "configure" && rectangle != current.Rectangle) Interlocked.Increment(ref current.Generation);
            current.Rectangle = rectangle; current.Reconfiguring = false; Interlocked.Exchange(ref current.Expires, Environment.TickCount64 + 15000);
            return Results.Json(new { status = Public(current) });
        }
        catch (Exception ex) when (ex is IOException or JsonException or OperationCanceledException or System.ComponentModel.Win32Exception)
        {
            if (request.Session is not null) await Close(request.Session);
            return Results.Json(new { error = "monitor_backend_unavailable", detail = "Prepare a supported backend locally; no driver was loaded." }, statusCode: 409);
        }
        finally { operations.Release(); }
    }
    private async Task Close(string id) { if (leases.TryRemove(id, out var lease)) await lease.Worker.DisposeAsync(); }
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        try {
            while (!stoppingToken.IsCancellationRequested) {
                await Task.Delay(1000, stoppingToken); await operations.WaitAsync(stoppingToken);
                try { foreach (var lease in leases.Values)
                    if (lease.Expires <= Environment.TickCount64 || !Permitted(lease)) await Close(lease.Id);
                } finally { operations.Release(); }
            }
        } catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested) { }
        finally { await operations.WaitAsync(); try { await Task.WhenAll(leases.Keys.Select(Close)); } finally { operations.Release(); } }
    }
}
public sealed record MonitorRectangle(string Id, int Width, int Height, int X, int Y);
public sealed record MonitorRequest(string Operation, string Mode = "mirror", string? Session = null, long? Generation = null,
    string? Screen = null, int Width = 1280, int Height = 720, int RefreshHz = 60, string Position = "right", string Rotation = "normal");

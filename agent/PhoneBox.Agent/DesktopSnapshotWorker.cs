using System.Diagnostics;
using System.Text.Json;

namespace PhoneBox.Agent;

/// <summary>One private capture process, serialized by RemoteDesktop's capture gate. No listening port.</summary>
internal sealed class DesktopSnapshotWorker : IAsyncDisposable
{
    private Process? process;
    private Task? diagnostics;
    public async Task<JsonElement> Frame(string script, object request, CancellationToken ct)
    {
        using var deadline = CancellationTokenSource.CreateLinkedTokenSource(ct);
        deadline.CancelAfter(TimeSpan.FromSeconds(5));
        try
        {
            if (process is null || process.HasExited)
            {
                await DisposeAsync();
                var python = ToolProcess.Find("python3") ?? throw new IOException("Python unavailable");
                var start = new ProcessStartInfo(python) { UseShellExecute = false, RedirectStandardInput = true,
                    RedirectStandardOutput = true, RedirectStandardError = true, CreateNoWindow = true, WorkingDirectory = AppPaths.NeutralCwd };
                start.ArgumentList.Add("-u"); start.ArgumentList.Add("-c"); start.ArgumentList.Add(script); start.ArgumentList.Add("--serve");
                process = Process.Start(start) ?? throw new IOException("Capture worker unavailable");
                diagnostics = process.StandardError.BaseStream.CopyToAsync(Stream.Null);
            }
            await process.StandardInput.WriteLineAsync(JsonSerializer.Serialize(request).AsMemory(), deadline.Token);
            await process.StandardInput.FlushAsync(deadline.Token);
            var line = await process.StandardOutput.ReadLineAsync(deadline.Token);
            if (line is null || line.Length > 67108864) throw new IOException("Capture worker stopped");
            using var result = JsonDocument.Parse(line);
            if (result.RootElement.TryGetProperty("error", out _)) throw new IOException("Capture request failed");
            return result.RootElement.Clone();
        }
        catch { await DisposeAsync(); throw; }
    }
    public async ValueTask DisposeAsync()
    {
        var old = process; var drain = diagnostics; process = null; diagnostics = null;
        if (old is null) return;
        try { if (!old.HasExited) old.Kill(entireProcessTree: true); await old.WaitForExitAsync().WaitAsync(TimeSpan.FromSeconds(3)); }
        catch (Exception ex) when (ex is InvalidOperationException or System.ComponentModel.Win32Exception or TimeoutException) { }
        if (drain is not null) { try { await drain.WaitAsync(TimeSpan.FromSeconds(3)); } catch (Exception ex) when (ex is IOException or TimeoutException or ObjectDisposedException) { } }
        old.Dispose();
    }
}

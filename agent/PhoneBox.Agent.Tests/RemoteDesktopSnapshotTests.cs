using PhoneBox.Agent;
using Xunit;
namespace PhoneBox.Agent.Tests;
public class RemoteDesktopSnapshotTests
{
    private const string Script = "import sys,json,time\nn=0\nfor line in sys.stdin:\n r=json.loads(line)\n if r.get('hang'): time.sleep(10)\n n+=1\n print(json.dumps({'sequence':n,'jpeg':'AA==','mime':'image/jpeg'}),flush=True)\n";
    [Fact]
    public async Task SequentialFramesReuseTheWorkerAndDisposalAllowsAFreshProcess()
    {
        if (!OperatingSystem.IsLinux()) return;
        await using var worker = new DesktopSnapshotWorker();
        var first = await worker.Frame(Script, new { action = "frame" }, CancellationToken.None);
        var second = await worker.Frame(Script, new { action = "frame" }, CancellationToken.None);
        Assert.Equal(1, first.GetProperty("sequence").GetInt32());
        Assert.Equal(2, second.GetProperty("sequence").GetInt32());
        await worker.DisposeAsync();
        var restarted = await worker.Frame(Script, new { action = "frame" }, CancellationToken.None);
        Assert.Equal(1, restarted.GetProperty("sequence").GetInt32());
    }
    [Fact]
    public async Task CancelledCaptureReapsTheBlockedWorkerAndNextFrameRecovers()
    {
        if (!OperatingSystem.IsLinux()) return;
        await using var worker = new DesktopSnapshotWorker();
        using var timeout = new CancellationTokenSource(TimeSpan.FromMilliseconds(100));
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => worker.Frame(Script, new { hang = true }, timeout.Token));
        var recovered = await worker.Frame(Script, new { action = "frame" }, CancellationToken.None);
        Assert.Equal(1, recovered.GetProperty("sequence").GetInt32());
    }
}

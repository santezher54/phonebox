using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Http;
using PhoneBox.Agent;
using Xunit;

namespace PhoneBox.Agent.Tests;
public class VirtualMonitorSessionTests
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    private sealed class FakeWorker : VirtualMonitorSessions.IMonitorWorker
    {
        public bool Closed, Fail;
        private MonitorRectangle rect = new("DVI-I-1-1", 1280, 720, 1920, 0);
        public Task<JsonElement> Request(object request, CancellationToken ct)
        {
            if (Fail) throw new IOException("Backend refused mode");
            var op = JsonSerializer.SerializeToElement(request, Json).GetProperty("operation").GetString();
            if (op == "configure") rect = rect with { Width = 1920, Height = 1080 };
            return Task.FromResult(JsonSerializer.SerializeToElement(new { ok = true, rectangle = rect, owned = true }, Json));
        }
        public ValueTask DisposeAsync() { Closed = true; return ValueTask.CompletedTask; }
    }
    private static AgentConfig Configuration(bool share = true) => new() { Pages = [new PageConfig { Id = "page", Enabled = true,
        Widgets = [new WidgetConfig { Id = "widget", Type = RemoteDesktop.WidgetType, Options = new() {
            ["share"] = JsonSerializer.SerializeToElement(share), ["control"] = JsonSerializer.SerializeToElement(true), ["allowVirtualMonitor"] = JsonSerializer.SerializeToElement(true) } }] }] };
    private static JsonElement Value(IResult result) => JsonSerializer.SerializeToElement(Assert.IsAssignableFrom<IValueHttpResult>(result).Value, Json);
    private static DefaultHttpContext Context(string? token = null) { var ctx = new DefaultHttpContext(); if (token is not null) ctx.Request.Headers[VirtualMonitorSessions.Header] = token; return ctx; }

    [Fact]
    public void SettingsAndEncoderPlansAreBounded()
    {
        Assert.True(VirtualMonitorSessions.ValidSettings(new("open", "extend")));
        Assert.False(VirtualMonitorSessions.ValidSettings(new("open", "extend", Width: 99999)));
        Assert.False(VirtualMonitorSessions.ValidSettings(new("open", "extend", RefreshHz: 240)));
        Assert.False(VirtualMonitorSessions.ValidSettings(new("open", "extend", Position: ";shell")));
        Assert.Equal((1920, 719), VirtualMonitorSessions.MapPoint(new("phone", 1280, 720, 1920, 0), 0, 1));
        var plan = DesktopEncoding.H264Arguments(new("phone", 1920, 1080, 1920, 0), 1920, 1080, 30, 12000000, "nvenc", ":0");
        Assert.Contains(":0+1920,0", plan); Assert.Contains("h264_nvenc", plan); Assert.Contains("ull", plan); Assert.Equal("pipe:1", plan[^1]);
        var cpu = DesktopEncoding.H264Arguments(new("phone", 1280, 720, 1920, 0), 1280, 720, 30, 6000000, "x264", ":0");
        Assert.Contains("zerolatency", cpu); Assert.Contains("libx264", cpu);
        Assert.Throws<IOException>(() => DesktopEncoding.H264Arguments(new("phone",1280,720,0,0),1280,720,30,6000000,"x264","host:0"));
    }
    [Fact]
    public void SessionTokensUseAnOpaqueFixedLengthCapability()
    {
        var token = new string('a', 64); var hash = SHA256.HashData(Encoding.UTF8.GetBytes(token));
        Assert.True(VirtualMonitorSessions.TokenMatches(token, hash));
        Assert.False(VirtualMonitorSessions.TokenMatches(new string('b',64), hash));
        Assert.False(VirtualMonitorSessions.TokenMatches(null, hash));
    }
    [Fact]
    public async Task ALeaseBindsGeometryGenerationCapabilityAndInputSequence()
    {
        if (!OperatingSystem.IsLinux()) return;
        var path = Path.GetTempFileName(); var fake = new FakeWorker();
        try {
            await File.WriteAllTextAsync(path, JsonSerializer.Serialize(Configuration(), ConfigStore.WriteOpts));
            using var service = new VirtualMonitorSessions(new ConfigStore(path, TimeSpan.Zero), () => fake);
            var opened = Value(await service.Control("page","widget",new("open","extend"),Context()));
            var token = opened.GetProperty("leaseToken").GetString()!; var id = opened.GetProperty("status").GetProperty("session").GetString()!;
            Assert.True(service.Authorize(id,1,token,"page","widget","DVI-I-1-1"));
            Assert.False(service.Authorize(id,1,token,"other","widget","DVI-I-1-1"));
            Assert.False(service.Authorize(id,1,new string('b',64),"page","widget","DVI-I-1-1"));
            Assert.False(service.Authorize(null,null,null,"page","widget","DVI-I-1-1"));
            using (await service.EnterTopology(CancellationToken.None)) {
                Assert.True(service.AcceptInput(id,1)); Assert.False(service.AcceptInput(id,1)); Assert.False(service.AcceptInput(id,0));
            }
            var configured = Value(await service.Control("page","widget",new("configure","extend",Session:id,Generation:1,Width:1920,Height:1080),Context(token)));
            Assert.Equal(2, configured.GetProperty("status").GetProperty("generation").GetInt32());
            Assert.False(service.Authorize(id,1,token,"page","widget","DVI-I-1-1"));
            Assert.True(service.Authorize(id,2,token,"page","widget","DVI-I-1-1"));
            await File.WriteAllTextAsync(path, JsonSerializer.Serialize(Configuration(false), ConfigStore.WriteOpts));
            Assert.False(service.Authorize(id,2,token,"page","widget","DVI-I-1-1"));
            await service.Control("page","widget",new("close",Session:id),Context(token)); Assert.True(fake.Closed);
        } finally { File.Delete(path); }
    }
    [Fact]
    public async Task FailedOpenDisposesTheBackendWithoutCreatingALease()
    {
        if (!OperatingSystem.IsLinux()) return;
        var path=Path.GetTempFileName();var fake=new FakeWorker { Fail=true };
        try {
            await File.WriteAllTextAsync(path,JsonSerializer.Serialize(Configuration(),ConfigStore.WriteOpts));
            using var service=new VirtualMonitorSessions(new ConfigStore(path,TimeSpan.Zero),()=>fake);
            var result=await service.Control("page","widget",new("open","extend"),Context());
            Assert.Equal(409,Assert.IsAssignableFrom<IStatusCodeHttpResult>(result).StatusCode); Assert.True(fake.Closed);
        } finally { File.Delete(path); }
    }
}

using System.Text.Json;
using PhoneBox.Agent;
using Xunit;

namespace PhoneBox.Agent.Tests;

public class RemoteDesktopTests
{
    private static AgentConfig Config(bool share = false, bool control = false, bool enabled = true) => new()
    {
        Pages = [new PageConfig { Id = "desktop", Enabled = enabled, Widgets = [new WidgetConfig
        {
            Id = "remote", Type = RemoteDesktop.WidgetType,
            Options = new() { ["share"] = JsonSerializer.SerializeToElement(share), ["control"] = JsonSerializer.SerializeToElement(control) },
        }] }],
    };

    [Fact]
    public void SharingIsOptInAndBoundToTheRequestedWidget()
    {
        Assert.False(RemoteDesktop.Allowed(Config(), "desktop", "remote"));
        Assert.False(RemoteDesktop.Allowed(Config(control: true), "desktop", "remote", true));
        Assert.True(RemoteDesktop.Allowed(Config(share: true), "desktop", "remote"));
        Assert.False(RemoteDesktop.Allowed(Config(share: true), "other", "remote"));
        Assert.False(RemoteDesktop.Allowed(Config(share: true), "desktop", "other"));
    }

    [Fact]
    public void ViewingDoesNotPermitInputAndDisablingThePageRevokesBoth()
    {
        Assert.False(RemoteDesktop.Allowed(Config(share: true), "desktop", "remote", true));
        Assert.True(RemoteDesktop.Allowed(Config(true, true), "desktop", "remote", true));
        Assert.False(RemoteDesktop.Allowed(Config(true, true, false), "desktop", "remote"));
        Assert.False(RemoteDesktop.Allowed(Config(true, true, false), "desktop", "remote", true));
        var cfg = Config(true, true);
        cfg.Pages[0].Widgets.Clear();
        Assert.False(RemoteDesktop.Allowed(cfg, "desktop", "remote", true));
    }

    [Theory]
    [InlineData(-.01, .5)] [InlineData(1.01, .5)] [InlineData(.5, -1)] [InlineData(.5, 2)]
    [InlineData(double.NaN, .5)] [InlineData(double.PositiveInfinity, .5)]
    public void CoordinatesCannotEscapeTheChosenDisplay(double x, double y) =>
        Assert.False(RemoteDesktop.ValidInput(new("click", X: x, Y: y)));

    [Fact]
    public void DragNeedsBothBoundedEndpoints()
    {
        Assert.False(RemoteDesktop.ValidInput(new("drag", X: .1, Y: .1)));
        Assert.False(RemoteDesktop.ValidInput(new("drag", X: .1, Y: .1, EndX: 2, EndY: .9)));
        Assert.True(RemoteDesktop.ValidInput(new("drag", X: .1, Y: .1, EndX: .9, EndY: .9)));
    }

    [Fact]
    public void InputIsNotAnArbitraryCommandOrKeySequence()
    {
        Assert.False(RemoteDesktop.ValidInput(new("shell", Text: "anything")));
        Assert.False(RemoteDesktop.ValidInput(new("key", Key: "ctrl+alt+Delete;anything")));
        Assert.False(RemoteDesktop.ValidInput(new("key", Key: "exec")));
        Assert.True(RemoteDesktop.ValidInput(new("move", X: .5, Y: .5)));
        Assert.False(RemoteDesktop.ValidInput(new("move", X: 1.5, Y: .5)));
        Assert.True(RemoteDesktop.ValidInput(new("key", Key: "Enter")));
        Assert.True(RemoteDesktop.ValidInput(new("key", Key: "SwitchApp")));
        Assert.False(RemoteDesktop.ValidInput(new("scroll", Delta: 10000)));
        Assert.True(RemoteDesktop.ValidInput(new("scroll", Delta: -3)));
    }

    [Fact]
    public void TextIsBoundedAndDoesNotAcceptControlCodes()
    {
        Assert.True(RemoteDesktop.ValidInput(new("text", Text: "Español: áéíóú")));
        Assert.False(RemoteDesktop.ValidInput(new("text", Text: new string('x', 501))));
        Assert.False(RemoteDesktop.ValidInput(new("text", Text: "x\u0000y")));
    }

    [Fact]
    public void VideoPresetsAreBoundedAndPreserveOrientation()
    {
        Assert.True(RemoteDesktop.ValidQuality("sharp"));
        Assert.False(RemoteDesktop.ValidQuality("arbitrary"));
        Assert.Equal((1920, 1080, 12000000), RemoteDesktop.VideoSize(1920, 1080, "sharp"));
        var portrait = RemoteDesktop.VideoSize(1080, 1920, "sharp");
        Assert.True(portrait.Width <= 1920 && portrait.Height <= 1080);
        Assert.Equal(0, portrait.Width % 2); Assert.Equal(0, portrait.Height % 2);
        var large = RemoteDesktop.VideoSize(7680, 4320, "eco");
        Assert.Equal((960, 540, 2500000), large);
    }

    [Fact]
    public void LanAllowListExposesOnlyTheDesktopRoutes()
    {
        Assert.True(Lan.AllowedOverLan("/api/desktop/stream"));
        Assert.True(Lan.AllowedOverLan("/api/desktop/status"));
        Assert.True(Lan.AllowedOverLan("/api/desktop/frame"));
        Assert.True(Lan.AllowedOverLan("/api/desktop/input"));
        Assert.False(Lan.AllowedOverLan("/api/desktop/files"));
        Assert.False(Lan.AllowedOverLan("/api/desktop/frame/other"));
        Assert.False(Lan.IsWebhook("/api/desktop/frame"));
    }
}

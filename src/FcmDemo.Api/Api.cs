using Microsoft.Extensions.Options;

namespace FcmDemo.Api;

/// <summary>Public Firebase *web* config. These values are not secrets - they ship to every browser.</summary>
public class FirebaseWebOptions
{
    public string ApiKey { get; set; } = "";
    public string AuthDomain { get; set; } = "";
    public string ProjectId { get; set; } = "";
    public string StorageBucket { get; set; } = "";
    public string MessagingSenderId { get; set; } = "";
    public string AppId { get; set; } = "";
    /// <summary>Web Push certificate public key (Firebase console > Cloud Messaging > Web configuration).</summary>
    public string VapidKey { get; set; } = "";
}

/// <param name="Kind">"fid" (Firebase Installation ID, current API) or "token" (legacy registration token).</param>
public record RegisterRequest(string Id, string? Kind, string? DeviceName, string? Platform, string? PreviousId);
public record SelfTestRequest(string Id, int? DelaySeconds);
public record SendRequest(string? Id, string Title, string? Body, string? Link, int? DelaySeconds);

public static class Api
{
    private const int MaxDelaySeconds = 600;

    public static void MapApi(this WebApplication app)
    {
        var api = app.MapGroup("/api");

        api.MapGet("/health", (PushService push, TokenStore store) =>
            new { ok = true, firebaseConfigured = push.IsConfigured, devices = store.All.Count });

        // The frontend fetches this so no Firebase values are hard-coded in the JS.
        api.MapGet("/config", (IOptions<FirebaseWebOptions> o) =>
        {
            var c = o.Value;
            return new
            {
                firebase = new { c.ApiKey, c.AuthDomain, c.ProjectId, c.StorageBucket, c.MessagingSenderId, c.AppId },
                vapidKey = c.VapidKey,
                configured = !string.IsNullOrEmpty(c.ApiKey) && !string.IsNullOrEmpty(c.VapidKey),
            };
        });

        // ---- Called by the phone ---------------------------------------------------
        api.MapPost("/devices", (RegisterRequest req, TokenStore store) =>
        {
            if (string.IsNullOrWhiteSpace(req.Id) || req.Id.Length > 4096)
                return Results.BadRequest(new { error = "id is required" });

            if (!string.IsNullOrWhiteSpace(req.PreviousId) && req.PreviousId != req.Id)
                store.Remove(req.PreviousId);   // e.g. the old token after switching to an FID

            var kind = string.Equals(req.Kind, "token", StringComparison.OrdinalIgnoreCase)
                ? DeviceIdKind.Token : DeviceIdKind.Fid;
            store.Upsert(new DeviceRegistration(req.Id.Trim(), kind,
                Trim(req.DeviceName, 60) ?? "Unnamed device", Trim(req.Platform, 60) ?? "web", DateTimeOffset.UtcNow));
            return Results.Ok(new { registered = true, kind = kind.ToString() });
        });

        // "Send me a test notification in N seconds" - lets you test offline delivery with
        // just the phone: tap, then lock it / turn on airplane mode, wait, reconnect.
        api.MapPost("/devices/test", async (SelfTestRequest req, TokenStore store, PushService push, IHostApplicationLifetime life, HttpRequest http) =>
        {
            var device = store.Find(req.Id);
            if (device is null) return Results.NotFound(new { error = "Device not registered - tap Enable notifications again." });
            var delay = Math.Clamp(req.DelaySeconds ?? 0, 0, MaxDelaySeconds);
            var link = BaseUrl(http);
            return await Dispatch(push, [device], "FCM test ✅",
                $"Queued at {DateTime.UtcNow:HH:mm:ss} UTC with a {delay}s delay.", link, delay, life);
        });

        // ---- Admin endpoints (protected by ADMIN_KEY when it is set) --------------
        var admin = api.MapGroup("").AddEndpointFilter(async (ctx, next) =>
        {
            var expected = ctx.HttpContext.RequestServices.GetRequiredService<IConfiguration>()["ADMIN_KEY"];
            if (!string.IsNullOrEmpty(expected) && ctx.HttpContext.Request.Headers["X-Admin-Key"] != expected)
                return Results.Json(new { error = "Wrong or missing admin key" }, statusCode: 401);
            return await next(ctx);
        });

        admin.MapGet("/devices", (TokenStore store) => store.All.Select(d => new
        {
            d.Id, Kind = d.Kind.ToString(), d.DeviceName, d.Platform, d.RegisteredAt,
        }));

        admin.MapDelete("/devices", (string id, TokenStore store) =>
            store.Remove(id) ? Results.NoContent() : Results.NotFound());

        // Id given -> that one device. No id -> every registered device.
        admin.MapPost("/send", async (SendRequest req, TokenStore store, PushService push, IHostApplicationLifetime life, HttpRequest http) =>
        {
            if (string.IsNullOrWhiteSpace(req.Title))
                return Results.BadRequest(new { error = "title is required" });

            IReadOnlyList<DeviceRegistration> targets;
            if (!string.IsNullOrWhiteSpace(req.Id))
            {
                var d = store.Find(req.Id.Trim());
                // Allow sending to an id that was pasted in but never registered here.
                targets = [d ?? new DeviceRegistration(req.Id.Trim(), DeviceIdKind.Fid, "Pasted id", "?", DateTimeOffset.UtcNow)];
            }
            else targets = store.All;

            if (targets.Count == 0)
                return Results.BadRequest(new { error = "No devices registered yet. Open the app on your phone and enable notifications." });

            var link = string.IsNullOrWhiteSpace(req.Link) ? BaseUrl(http) : req.Link;
            var delay = Math.Clamp(req.DelaySeconds ?? 0, 0, MaxDelaySeconds);
            return await Dispatch(push, targets, Trim(req.Title, 200)!, Trim(req.Body, 1000) ?? "", link, delay, life);
        });
    }

    /// <summary>Sends now and returns per-device results, or schedules the send and returns 202.</summary>
    private static async Task<IResult> Dispatch(PushService push, IReadOnlyList<DeviceRegistration> targets,
        string title, string body, string link, int delaySeconds, IHostApplicationLifetime life)
    {
        if (!push.IsConfigured)
            return Results.Json(new { error = "Firebase is not configured on the server (missing service-account key)." }, statusCode: 503);

        if (delaySeconds <= 0)
        {
            var results = await push.SendAsync(targets, title, body, link);
            return Results.Ok(new { scheduled = false, results });
        }

        // Demo-grade scheduling: fine for a test app. Use a real job queue (Hangfire, Quartz,
        // Azure Functions timers...) in production so a restart doesn't drop scheduled sends.
        _ = Task.Run(async () =>
        {
            try
            {
                await Task.Delay(TimeSpan.FromSeconds(delaySeconds), life.ApplicationStopping);
                await push.SendAsync(targets, title, body, link);
            }
            catch (OperationCanceledException) { }
        });
        return Results.Accepted(value: new { scheduled = true, delaySeconds, devices = targets.Count });
    }

    // Render terminates TLS in front of the app, so honour X-Forwarded-Proto.
    private static string BaseUrl(HttpRequest http)
    {
        var scheme = http.Headers["X-Forwarded-Proto"].FirstOrDefault() ?? http.Scheme;
        return $"{scheme}://{http.Host}/";
    }

    private static string? Trim(string? s, int max) =>
        string.IsNullOrWhiteSpace(s) ? null : (s.Length > max ? s[..max] : s).Trim();
}

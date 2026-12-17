using FirebaseAdmin;
using FirebaseAdmin.Messaging;

namespace FcmDemo.Api;

public record DeliveryResult(string DeviceName, bool Success, string? MessageId, string? Error);

public class PushService(TokenStore store, ILogger<PushService> log)
{
    /// <summary>
    /// How long FCM / APNs / the browser push service keep a message for a device that is
    /// offline (phone off, airplane mode, no signal). 28 days is the FCM maximum.
    /// When the device reconnects inside this window, the notification is delivered.
    /// </summary>
    public static readonly TimeSpan OfflineTtl = TimeSpan.FromDays(28);

    public bool IsConfigured => FirebaseApp.DefaultInstance is not null;

    public async Task<IReadOnlyList<DeliveryResult>> SendAsync(
        IReadOnlyList<DeviceRegistration> targets, string title, string body, string? link)
    {
        if (!IsConfigured)
            throw new InvalidOperationException("Firebase is not configured on the server (missing service-account key).");
        if (targets.Count == 0) return [];

        var messages = targets.Select(t => BuildMessage(t, title, body, link)).ToList();
        var batch = await FirebaseMessaging.DefaultInstance.SendEachAsync(messages);

        var results = new List<DeliveryResult>();
        for (var i = 0; i < targets.Count; i++)
        {
            var r = batch.Responses[i];
            var device = targets[i];
            if (r.IsSuccess)
            {
                results.Add(new(device.DeviceName, true, r.MessageId, null));
                continue;
            }

            var code = r.Exception?.MessagingErrorCode;
            // The ID was revoked (site data cleared, PWA removed, permission withdrawn) - forget it.
            if (code is MessagingErrorCode.Unregistered or MessagingErrorCode.InvalidArgument)
                store.Remove(device.Id);
            log.LogWarning("FCM send to {Device} failed: {Code} {Msg}", device.DeviceName, code, r.Exception?.Message);
            results.Add(new(device.DeviceName, false, null, $"{code}: {r.Exception?.Message}"));
        }
        return results;
    }

    /// <summary>
    /// One message that works on every platform FCM supports, configured so that it is
    /// STORED by FCM and delivered later if the device is offline when we send it.
    /// </summary>
    private static Message BuildMessage(DeviceRegistration target, string title, string body, string? link)
    {
        var sentAt = DateTimeOffset.UtcNow;
        var expiresAt = sentAt.Add(OfflineTtl);

        var message = new Message
        {
            Notification = new Notification { Title = title, Body = body },
            Data = new Dictionary<string, string>
            {
                ["sentAt"] = sentAt.ToString("O"),
                ["url"] = link ?? "/",
            },

            // ---- Web push (the PWA on iPhone / desktop browsers) -----------------
            Webpush = new WebpushConfig
            {
                Headers = new Dictionary<string, string>
                {
                    // Seconds the push service keeps the message while the device is offline.
                    ["TTL"] = ((int)OfflineTtl.TotalSeconds).ToString(),
                    ["Urgency"] = "high",
                },
                Notification = new WebpushNotification
                {
                    Title = title,
                    Body = body,
                    Icon = "/icons/icon-192.png",
                    Badge = "/icons/icon-192.png",
                },
                FcmOptions = link is not null && link.StartsWith("https://")
                    ? new WebpushFcmOptions { Link = link }
                    : null,
            },

            // ---- Native iOS app (if you later build one with an APNs key) --------
            Apns = new ApnsConfig
            {
                Headers = new Dictionary<string, string>
                {
                    // Unix time until which APNs keeps the message for an offline device.
                    ["apns-expiration"] = expiresAt.ToUnixTimeSeconds().ToString(),
                    ["apns-priority"] = "10",      // deliver immediately
                    ["apns-push-type"] = "alert",
                },
                Aps = new Aps
                {
                    Alert = new ApsAlert { Title = title, Body = body },
                    Sound = "default",
                },
            },

            // ---- Native Android app ---------------------------------------------
            Android = new AndroidConfig
            {
                TimeToLive = OfflineTtl,
                Priority = Priority.High,
                Notification = new AndroidNotification { Sound = "default" },
            },
        };

        // Firebase is moving from "registration tokens" to Firebase Installation IDs (FIDs).
        // The frontend uses the new FID API when the SDK offers it and falls back to tokens.
        if (target.Kind == DeviceIdKind.Fid)
            message.Fid = target.Id;
        else
#pragma warning disable CS0618 // Token is deprecated in favour of Fid, but still supported.
            message.Token = target.Id;
#pragma warning restore CS0618

        return message;
    }
}

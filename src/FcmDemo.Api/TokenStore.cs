using System.Collections.Concurrent;
using System.Text.Json;

namespace FcmDemo.Api;

public enum DeviceIdKind { Fid, Token }

/// <summary>Id is either a Firebase Installation ID (new API) or a legacy FCM registration token.</summary>
public record DeviceRegistration(string Id, DeviceIdKind Kind, string DeviceName, string Platform, DateTimeOffset RegisteredAt);

/// <summary>
/// Very small device registry: in memory, mirrored to a JSON file.
/// NOTE: free hosts such as Render's free tier wipe the disk on every restart/redeploy.
/// The PWA re-registers itself every time it is opened, so a restart only means
/// "open the app on the phone once". For production, keep this in a real database.
/// </summary>
public class TokenStore
{
    private readonly ConcurrentDictionary<string, DeviceRegistration> _devices = new();
    private readonly string _file;
    private readonly ILogger<TokenStore> _log;
    private readonly Lock _ioLock = new();

    public TokenStore(IConfiguration config, ILogger<TokenStore> log)
    {
        _log = log;
        var dir = config["DATA_DIR"] ?? Path.Combine(AppContext.BaseDirectory, "data");
        Directory.CreateDirectory(dir);
        _file = Path.Combine(dir, "tokens.json");
        Load();
    }

    public DeviceRegistration? Find(string id) => _devices.GetValueOrDefault(id);

    public IReadOnlyList<DeviceRegistration> All => _devices.Values.OrderByDescending(d => d.RegisteredAt).ToList();

    public void Upsert(DeviceRegistration reg)
    {
        _devices[reg.Id] = reg;
        Save();
    }

    public bool Remove(string id)
    {
        var removed = _devices.TryRemove(id, out _);
        if (removed) Save();
        return removed;
    }

    private void Load()
    {
        try
        {
            if (!File.Exists(_file)) return;
            var list = JsonSerializer.Deserialize<List<DeviceRegistration>>(File.ReadAllText(_file)) ?? [];
            foreach (var d in list) _devices[d.Id] = d;
            _log.LogInformation("Loaded {Count} device token(s) from {File}", list.Count, _file);
        }
        catch (Exception ex)
        {
            _log.LogWarning(ex, "Could not read {File}; starting with an empty token list", _file);
        }
    }

    private void Save()
    {
        lock (_ioLock)
        {
            File.WriteAllText(_file, JsonSerializer.Serialize(_devices.Values.ToList()));
        }
    }
}

using System.Collections.Concurrent;

namespace PhotoGallery;

/// <summary>
/// The first scan of a gallery made from the New gallery form, run in the background so the admin lands on the new
/// gallery's settings at once instead of waiting on a big folder (or on the periodic rescan holding the scan lock).
/// The settings page asks how it is going.
/// </summary>
public class GalleryScans(IServiceScopeFactory scopes, ILogger<GalleryScans> log)
{
    public record State(bool Running, ScanResult? Result = null, string? Error = null);

    readonly ConcurrentDictionary<int, State> states = new();

    public State? Get(int galleryId) => states.TryGetValue(galleryId, out var s) ? s : null;

    /// <summary>Scans a new gallery, then sends the "new gallery" email and starts the player check, as creating it in one go does.</summary>
    public void StartFirstScan(int galleryId)
    {
        states[galleryId] = new State(true);
        _ = Task.Run(async () =>
        {
            try
            {
                using var scope = scopes.CreateScope();
                var db = scope.ServiceProvider.GetRequiredService<AppDb>();
                var settings = scope.ServiceProvider.GetRequiredService<SettingsService>();
                var g = await db.Galleries.FindAsync(galleryId);
                if (g == null) { states.TryRemove(galleryId, out _); return; }
                var r = await scope.ServiceProvider.GetRequiredService<Scanner>().ScanAsync(db, g);
                await Subscribers.NewGalleryAsync(db, settings, g);
                if (g.TeamId != null) await scope.ServiceProvider.GetRequiredService<PlayerTagJobs>().AutoStartAsync(db, g, settings.Vision);
                states[galleryId] = new State(false, r);
            }
            catch (Exception ex)
            {
                log.LogWarning(ex, "First scan of gallery {Id} failed", galleryId);
                states[galleryId] = new State(false, Error: ex is DirectoryNotFoundException ? ex.Message : "The scan failed: " + ex.Message);
            }
        });
    }
}

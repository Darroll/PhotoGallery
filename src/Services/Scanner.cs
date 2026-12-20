using Microsoft.EntityFrameworkCore;

namespace PhotoGallery;

public record ScanResult(int Added, int Removed, int Total, int SkippedRaw, int Paired, int RawOnly, int Moved = 0, int Retimed = 0, double Seconds = 0, int Swapped = 0);

public class Scanner(AppConfig cfg, ImageService images, ThumbnailService thumbs, ILogger<Scanner> log, PlayerTagJobs players, SettingsService settings)
{
    static readonly SemaphoreSlim ScanGate = new(1, 1);
    static readonly char[] Separators = ['-', '_', ' ', '(', '.'];

    public static bool IsHidden(string name) =>
        name.StartsWith('.') || name.StartsWith('@') || name.StartsWith('#') || name == "_guest" || name == "Thumbs.db";

    record Entry(string Full, string Dir, string Base);

    public async Task<ScanResult> ScanAsync(AppDb db, Gallery g)
    {
        await ScanGate.WaitAsync();
        ScanResult r;
        try
        {
            var clock = System.Diagnostics.Stopwatch.StartNew();   // the scan itself, not the wait for another scan to finish
            r = await ScanInnerAsync(db, g);
            r = r with { Seconds = Math.Round(clock.Elapsed.TotalSeconds, 1) };
        }
        finally { ScanGate.Release(); }
        // new photos in a gallery that checks them automatically: queue a player check (it runs in the background)
        if (r.Added > 0)
        {
            // bursts first, so the player check and descriptions skip the shots that get set aside
            var bursts = settings.Bursts;
            if (bursts.Enabled && bursts.AutoSetAside)
            {
                try { await BurstCuller.AutoAsync(db, images, g, bursts); }
                catch (Exception ex) { log.LogWarning(ex, "Could not set aside the bursts of {Slug}", g.Slug); }
            }
            try { await players.AutoStartAsync(db, g, settings.Vision); }
            catch (Exception ex) { log.LogWarning(ex, "Could not queue the automatic player check of {Slug}", g.Slug); }
        }
        return r;
    }

    async Task<ScanResult> ScanInnerAsync(AppDb db, Gallery g)
    {
        var dir = cfg.Resolve(g.Folder);
        if (dir == null || !Directory.Exists(dir)) throw new DirectoryNotFoundException($"Folder not found: {g.Folder}");

        var existing = await db.Photos.Where(p => p.GalleryId == g.Id && !p.IsGuest).ToListAsync();
        var byRel = existing.ToDictionary(p => p.RelPath);

        // photos from before file identity existed get their fingerprint while the file is still where it was
        foreach (var p in existing.Where(p => p.Fingerprint == ""))
        {
            var path = cfg.ResolvePhoto(p, p.RelPath);
            if (path != null && File.Exists(path)) try { p.Fingerprint = FileIdentity.Fingerprint(path); } catch (IOException) { }
        }

        // RAW files already claimed by a hand-made link are not offered to automatic matching
        var lockedRaws = existing.Where(p => p.RawLocked && p.RawRelPath != null && !p.RawOnly)
            .Select(p => p.RawRelPath!).ToHashSet(StringComparer.OrdinalIgnoreCase);

        var imgs = new List<Entry>();
        var raws = new List<Entry>();
        foreach (var file in Walk(dir))
        {
            var ext = Path.GetExtension(file).ToLowerInvariant();
            var e = new Entry(file, Path.GetDirectoryName(file)!, Path.GetFileNameWithoutExtension(file));
            if (AppConfig.ImageExts.Contains(ext)) imgs.Add(e);
            else if (AppConfig.RawExts.Contains(ext)) { if (!lockedRaws.Contains(cfg.Rel(file))) raws.Add(e); }
        }

        // one primary image per (dir, base); prefer jpg/jpeg when several formats share a name
        imgs = imgs.GroupBy(i => (i.Dir.ToLowerInvariant(), i.Base.ToLowerInvariant()))
            .Select(grp => grp.OrderBy(i => Path.GetExtension(i.Full).ToLowerInvariant() is ".jpg" or ".jpeg" ? 0 : 1).First())
            .ToList();

        var rawByDirBase = raws.GroupBy(r => (r.Dir.ToLowerInvariant(), r.Base.ToLowerInvariant())).ToDictionary(x => x.Key, x => x.First());
        var rawByBase = raws.GroupBy(r => r.Base.ToLowerInvariant()).ToDictionary(x => x.Key, x => x.ToList());

        Entry? FindRaw(Entry image)
        {
            var b = image.Base.ToLowerInvariant();
            if (rawByDirBase.TryGetValue((image.Dir.ToLowerInvariant(), b), out var same)) return same;
            if (g.RawMatchMode >= RawMatch.Anywhere && rawByBase.TryGetValue(b, out var any)) return any[0];
            if (g.RawMatchMode == RawMatch.Fuzzy)
            {
                // image name = raw name + separator + suffix, e.g. IMG_1234.CR3 <-> IMG_1234-Edit.png ("IMG_12" never matches IMG_1234)
                Entry? best = null;
                foreach (var r in raws)
                {
                    var rb = r.Base;
                    if (image.Base.Length > rb.Length && image.Base.StartsWith(rb, StringComparison.OrdinalIgnoreCase)
                        && Separators.Contains(image.Base[rb.Length]) && (best == null || rb.Length > best.Base.Length
                            || (rb.Length == best.Base.Length && string.Equals(r.Dir, image.Dir, StringComparison.OrdinalIgnoreCase))))
                        best = r;
                }
                return best;
            }
            return null;
        }

        var usedRaw = new HashSet<string>(lockedRaws, StringComparer.OrdinalIgnoreCase);
        var plan = new List<(Entry primary, string? rawRel)>();
        foreach (var image in imgs)
        {
            var rel = cfg.Rel(image.Full);
            if (byRel.TryGetValue(rel, out var ex) && ex.RawLocked) { plan.Add((image, ex.RawRelPath)); if (ex.RawRelPath != null) usedRaw.Add(ex.RawRelPath); continue; }
            var raw = FindRaw(image);
            var rawRel = raw != null ? cfg.Rel(raw.Full) : null;
            if (rawRel != null) usedRaw.Add(rawRel);
            plan.Add((image, rawRel));
        }
        foreach (var r in raws)
            if (!usedRaw.Contains(cfg.Rel(r.Full))) plan.Add((r, cfg.Rel(r.Full)));

        // A file that vanished while an identical one appeared is a rename or move: the photo follows the file, keeping
        // its id and everything attached to it (likes, tags, caption, thumbnails).
        var planned = plan.Select(x => cfg.Rel(x.primary.Full)).ToHashSet();
        var unmatched = existing.Where(p => p.Fingerprint != "" && !planned.Contains(p.RelPath)).ToList();
        int moved = 0;
        foreach (var (primary, rawRel) in plan)
        {
            if (unmatched.Count == 0) break;
            var rel = cfg.Rel(primary.Full);
            if (byRel.ContainsKey(rel)) continue;
            string fp;
            try { fp = FileIdentity.Fingerprint(primary.Full); } catch (IOException) { continue; }
            var name = Path.GetFileName(primary.Full);
            var same = unmatched.Where(p => p.Fingerprint == fp).OrderBy(p => string.Equals(p.Name, name, StringComparison.OrdinalIgnoreCase) ? 0 : 1).FirstOrDefault();
            if (same == null) continue;
            unmatched.Remove(same);
            byRel.Remove(same.RelPath);
            same.RelPath = rel;
            same.Name = name;
            if (same.RawLocked && same.RawRelPath != null && cfg.ResolvePhoto(same, same.RawRelPath) is { } oldRaw && !File.Exists(oldRaw))
            { same.RawLocked = false; same.RawRelPath = rawRel; same.TakenFromRaw = false; }   // the hand-made RAW link pointed at a file that moved too
            byRel[rel] = same;
            moved++;
        }
        if (moved > 0) await db.SaveChangesAsync();

        var seen = new HashSet<string>();
        int added = 0, skippedRaw = 0, swapped = 0;
        foreach (var (primary, rawRel) in plan)
        {
            var rel = cfg.Rel(primary.Full);
            seen.Add(rel);
            var isRawOnly = rawRel == rel;
            if (byRel.TryGetValue(rel, out var ex))
            {
                if (!ex.RawLocked && ex.RawRelPath != rawRel) { ex.RawRelPath = rawRel; ex.TakenFromRaw = false; }
                if (string.IsNullOrEmpty(ex.Name)) ex.Name = Path.GetFileName(primary.Full);
                continue;
            }
            // The edited export of a RAW-only frame turned up (or the export went away and only its RAW is left): the same photo
            // now shows the other file, so it keeps its likes, tags, description and place in the gallery.
            var twin = !isRawOnly
                ? (rawRel != null && byRel.TryGetValue(rawRel, out var r0) && r0.RawOnly ? r0 : null)
                : !images.CanShowRaw(primary.Full) ? null
                : existing.FirstOrDefault(p => !p.RawOnly && p.RawRelPath != null && string.Equals(p.RawRelPath, rel, StringComparison.OrdinalIgnoreCase)
                    && !planned.Contains(p.RelPath) && !seen.Contains(p.RelPath));
            if (twin != null && await SwapFileAsync(db, twin, primary.Full, rel, rawRel))
            {
                byRel[rel] = twin;
                swapped++;
                continue;
            }
            if (isRawOnly && !images.CanShowRaw(primary.Full)) { skippedRaw++; continue; }

            var info = new FileInfo(primary.Full);
            var photo = new Photo
            {
                GalleryId = g.Id,
                RelPath = rel,
                Name = Path.GetFileName(primary.Full),
                RawRelPath = rawRel,
                SizeBytes = info.Length,
                Fingerprint = TryFingerprint(primary.Full),
                TakenAt = info.LastWriteTimeUtc
            };
            try
            {
                if (!isRawOnly)
                {
                    var (w, h, taken) = images.ReadMeta(primary.Full);
                    photo.Width = w; photo.Height = h;
                    if (taken != null) photo.TakenAt = taken.Value;
                }
                db.Photos.Add(photo);
                await db.SaveChangesAsync();
                await FileIdentity.ReclaimAsync(db, photo);
                if (isRawOnly)
                {
                    var src = await images.GetSourceAsync(photo);
                    if (src == null) { db.Photos.Remove(photo); await db.SaveChangesAsync(); skippedRaw++; continue; }
                    var (w, h, taken) = images.ReadMeta(src);
                    photo.Width = w; photo.Height = h;
                    if (taken != null) photo.TakenAt = taken.Value;
                    await db.SaveChangesAsync();
                }
                added++;
            }
            catch (Exception ex2)
            {
                log.LogWarning(ex2, "Skipping unreadable file {File}", primary.Full);
                if (photo.Id != 0) { db.Photos.Remove(photo); await db.SaveChangesAsync(); }
                else db.Entry(photo).State = EntityState.Detached;
            }
        }

        var gone = existing.Where(p => !seen.Contains(p.RelPath)).ToList();
        foreach (var p in gone)
        {
            var d = Path.Combine(cfg.CacheDir, "variants", p.Id.ToString());
            if (Directory.Exists(d)) try { Directory.Delete(d, true); } catch { }
        }
        await FileIdentity.RetireAsync(db, gone);
        var goneIds = gone.Select(p => p.Id).ToList();
        if (goneIds.Count > 0) await db.Favorites.Where(f => goneIds.Contains(f.PhotoId)).ExecuteDeleteAsync();
        db.Photos.RemoveRange(gone);
        await db.SaveChangesAsync();
        await FileIdentity.ForgetOldAsync(db);

        // Photos with a RAW file take their shooting time from it: an edited export has the time it was saved, a RAW-only photo
        // only the file's date. Once a photo has been looked at it is not read again.
        int retimed = 0;
        if (images.CanReadRawTimes)
        {
            var todo = await db.Photos.Where(p => p.GalleryId == g.Id && !p.IsGuest && p.RawRelPath != null && !p.TakenFromRaw).ToListAsync();
            var files = todo.Select(p => (photo: p, path: cfg.ResolvePhoto(p, p.RawRelPath!))).Where(x => x.path != null && File.Exists(x.path)).ToList();
            if (files.Count > 0)
            {
                var times = await images.ReadRawTimesAsync(files.Select(x => x.path!).Distinct().ToList());
                foreach (var (photo, path) in files)
                {
                    if (!times.TryGetValue(path!, out var shot)) continue;   // not read: try again next scan
                    if (shot != null && photo.TakenAt != shot.Value) { photo.TakenAt = shot.Value; retimed++; }
                    photo.TakenFromRaw = true;
                }
                await db.SaveChangesAsync();
            }
        }

        if (g.CoverPhotoId == null || !await db.Photos.AnyAsync(p => p.Id == g.CoverPhotoId))
        {
            g.CoverMode = CoverMode.WithPhotos;   // the cover-only photo is gone; the automatic cover is a normal photo
            g.CoverPhotoId = await db.Photos.Where(p => p.GalleryId == g.Id && p.Approved)
                .OrderBy(p => p.TakenAt).Select(p => (int?)p.Id).FirstOrDefaultAsync();
            await db.SaveChangesAsync();
        }
        if (added > 0 || swapped > 0) thumbs.Enqueue(g.Id);
        var total = await db.Photos.CountAsync(p => p.GalleryId == g.Id);
        var paired = await db.Photos.CountAsync(p => p.GalleryId == g.Id && p.RawRelPath != null && p.RawRelPath != p.RelPath);
        var rawOnly = await db.Photos.CountAsync(p => p.GalleryId == g.Id && p.RawRelPath != null && p.RawRelPath == p.RelPath);
        return new ScanResult(added, gone.Count, total, skippedRaw, paired, rawOnly, moved, retimed, Swapped: swapped);
    }

    /// <summary>
    /// Points a photo at another file of the same frame: a RAW-only photo at its new edited export, or a photo whose export was
    /// removed back at its RAW. Its size and picture come from the new file; the cached thumbnails and RAW preview are dropped.
    /// </summary>
    async Task<bool> SwapFileAsync(AppDb db, Photo p, string full, string rel, string? rawRel)
    {
        var old = (p.RelPath, p.Name, p.RawRelPath, p.RawLocked, p.Width, p.Height, p.SizeBytes, p.Fingerprint, p.TakenAt);
        try
        {
            p.RelPath = rel;
            p.Name = Path.GetFileName(full);
            p.RawRelPath = rawRel;
            p.RawLocked = false;
            p.SizeBytes = new FileInfo(full).Length;
            p.Fingerprint = TryFingerprint(full);
            DropCache(p.Id);
            var src = p.RawOnly ? await images.GetSourceAsync(p) : full;
            if (src == null) throw new IOException("no preview in the RAW file");
            var (w, h, taken) = images.ReadMeta(src);
            p.Width = w; p.Height = h;
            if (!p.TakenFromRaw && taken != null) p.TakenAt = taken.Value;   // the RAW's shooting time, once read, stays
            await db.SaveChangesAsync();
            return true;
        }
        catch (Exception ex)
        {
            log.LogWarning(ex, "Could not switch photo {Id} to {File}", p.Id, full);
            (p.RelPath, p.Name, p.RawRelPath, p.RawLocked, p.Width, p.Height, p.SizeBytes, p.Fingerprint, p.TakenAt) = old;
            return false;
        }
    }

    void DropCache(int id)
    {
        var d = Path.Combine(cfg.CacheDir, "variants", id.ToString());
        if (Directory.Exists(d)) try { Directory.Delete(d, true); } catch { }
        var prev = Path.Combine(cfg.CacheDir, "rawprev", $"{id}.jpg");
        if (File.Exists(prev)) try { File.Delete(prev); } catch { }
    }

    static string TryFingerprint(string path)
    {
        try { return FileIdentity.Fingerprint(path); } catch (IOException) { return ""; }
    }

    static IEnumerable<string> Walk(string dir)
    {
        foreach (var f in Directory.EnumerateFiles(dir))
            if (!IsHidden(Path.GetFileName(f))) yield return f;
        foreach (var d in Directory.EnumerateDirectories(dir))
            if (!IsHidden(Path.GetFileName(d)))
                foreach (var f in Walk(d)) yield return f;
    }
}

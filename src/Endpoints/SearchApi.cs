using Microsoft.EntityFrameworkCore;

namespace PhotoGallery;

/// <summary>
/// Search across public galleries: titles, file names, captions, alt text, scene descriptions, tags, locations and dates.
/// Protected, unlisted and expired galleries are never searched. The admin manages the tags.
/// </summary>
public static class SearchApi
{
    record TagsInput(List<string>? Names);
    record TagNameInput(string? Name);
    record TagColorInput(string? Color);
    record MergeInput(int IntoId);
    record BulkTagInput(List<int>? PhotoIds, List<string>? Add, List<string>? Remove);

    static bool Csrf(HttpContext ctx) => ctx.Request.Headers["X-Requested-With"] == "pg";

    static string Clean(string? s, int max)
    {
        var t = (s ?? "").Replace("%", "").Replace("_", "").Trim();
        return t.Length > max ? t[..max] : t;
    }

    public static void Map(WebApplication app)
    {
        // colours the admin chose for tags that visitors can see on the home page and in search (public, listed galleries only)
        app.MapGet("/api/tag-colors", async (AppDb db) =>
        {
            var galleries = (await db.Galleries.AsNoTracking().Where(g => g.Visibility == Visibility.Public).ToListAsync()).Where(g => !GalleryRules.IsExpired(g)).Select(g => g.Id).ToList();
            var onGalleries = db.GalleryTags.Where(gt => galleries.Contains(gt.GalleryId)).Select(gt => gt.TagId);
            var onPhotos = db.PhotoTags.Where(pt => db.Photos.Any(p => p.Id == pt.PhotoId && p.Approved && galleries.Contains(p.GalleryId))).Select(pt => pt.TagId);
            var rows = await db.Tags.AsNoTracking().Where(t => t.Color != "" && (onGalleries.Contains(t.Id) || onPhotos.Contains(t.Id))).Select(t => new { t.Name, t.Color }).ToListAsync();
            return Results.Ok(rows.ToDictionary(r => r.Name.ToLowerInvariant(), r => r.Color));
        });

        // teams that have a public gallery, for the team filter on the home page and in search
        app.MapGet("/api/teams", async (AppDb db) =>
        {
            var used = (await db.Galleries.AsNoTracking().Where(g => g.Visibility == Visibility.Public && g.TeamId != null).ToListAsync())
                .Where(g => !GalleryRules.IsExpired(g)).Select(g => g.TeamId!.Value).Distinct().ToList();
            // one entry per team name: the filter covers all of a team's seasons
            var names = await db.Teams.AsNoTracking().Where(t => used.Contains(t.Id)).Select(t => t.Name).ToListAsync();
            return Results.Ok(names.Distinct(StringComparer.OrdinalIgnoreCase).OrderBy(n => n, StringComparer.OrdinalIgnoreCase).Select(n => new { name = n }));
        });

        app.MapGet("/api/search", async (string? q, string? where, string? tag, string? from, string? to, string? scope, string? team, AppDb db) =>
        {
            var term = Clean(q, 80);
            var place = Clean(where, 80);
            var tagName = Tags.Clean(tag);
            // scope: "galleries" or "photos" searches only that kind; anything else searches both
            var kind = (scope ?? "").Trim().ToLowerInvariant();
            var withGalleries = kind != "photos";
            var withPhotos = kind != "galleries";
            DateTime? start = DateTime.TryParse(from, out var fromDate) ? fromDate.Date : null;
            DateTime? end = DateTime.TryParse(to, out var toDate) ? toDate.Date.AddDays(1) : null;

            var galleries = (await db.Galleries.AsNoTracking().Where(g => g.Visibility == Visibility.Public).ToListAsync())
                .Where(g => !GalleryRules.IsExpired(g)).ToList();
            // team: a team's name, covering all its seasons
            if (!string.IsNullOrWhiteSpace(team))
            {
                var wanted = team.Trim().ToLower();
                var teamIds = await db.Teams.AsNoTracking().Where(t => t.Name.ToLower() == wanted).Select(t => t.Id).ToListAsync();
                galleries = galleries.Where(g => g.TeamId != null && teamIds.Contains(g.TeamId.Value)).ToList();
            }
            var byId = galleries.ToDictionary(g => g.Id);
            var ids = byId.Keys.ToList();

            var coverOnly = galleries.Select(GalleryRules.HiddenCoverId).Where(x => x != 0).ToList();
            var photos = await db.Photos.AsNoTracking().Where(p => p.Approved && ids.Contains(p.GalleryId) && !coverOnly.Contains(p.Id))
                .Select(p => new { p.Id, p.GalleryId, p.RelPath, p.Name, p.Caption, p.AltText, p.Description, p.TakenAt }).ToListAsync();
            var tags = await Tags.NamesByPhotoAsync(db, photos.Select(p => p.Id).ToList());
            var galleryTags = await Tags.NamesByGalleryAsync(db, ids);

            bool Hit(string? s) => term.Length == 0 || (s ?? "").Contains(term, StringComparison.OrdinalIgnoreCase);
            // photos also match word by word, so "header in the rain" finds a description that says it in other words
            var words = TextSearch.Words(term);

            var hits = !withPhotos ? new List<object>() : photos.Where(p =>
            {
                var g = byId[p.GalleryId];
                var photoTags = tags.TryGetValue(p.Id, out var list) ? list : new List<string>();
                var inherited = galleryTags.TryGetValue(g.Id, out var gt) ? gt : new List<string>();
                if (place.Length > 0 && !(g.Location.Contains(place, StringComparison.OrdinalIgnoreCase)
                    || GalleryRules.MonthsSpanned(g).Any(m => m.Contains(place, StringComparison.OrdinalIgnoreCase)))) return false;
                if (tagName.Length > 0 && !photoTags.Concat(inherited).Any(x => x.Equals(tagName, StringComparison.OrdinalIgnoreCase))) return false;
                if (start != null && p.TakenAt < start) return false;
                if (end != null && p.TakenAt >= end) return false;
                if (term.Length == 0) return true;
                return Hit(p.Name) || Hit(p.Caption) || Hit(p.AltText) || Hit(p.Description) || Hit(g.Title) || photoTags.Concat(inherited).Any(x => Hit(x))
                    || TextSearch.Matches(words, new[] { p.Name, p.Caption, p.AltText, p.Description, g.Title }.Concat(photoTags).Concat(inherited));
            })
            .OrderByDescending(p => p.TakenAt).Take(60)
            .Select(p => (object)new
            {
                id = p.Id, galleryId = p.GalleryId, slug = byId[p.GalleryId].Slug, gallery = byId[p.GalleryId].Title,
                name = p.Name, caption = p.Caption, altText = p.AltText, description = p.Description, takenAt = p.TakenAt,
                tags = tags.TryGetValue(p.Id, out var photoTagNames) ? photoTagNames : new List<string>()
            }).ToList();

            static List<string> TagsOf(Dictionary<int, List<string>> map, int id) => map.TryGetValue(id, out var list) ? list : new List<string>();
            // An event of several days matches any day filter that touches one of its days; the day filter combines with the text, place and tag matches.
            var anyText = term.Length > 0 || place.Length > 0 || tagName.Length > 0;
            var dated = start != null || end != null;
            DateTime? lastDay = end?.AddDays(-1);
            var matchedGalleries = !withGalleries || (!anyText && !dated) ? new List<object>() : galleries
                .Where(g => GalleryRules.EventOverlaps(g, start, lastDay) && (!anyText
                    || (term.Length > 0 && (Hit(g.Title) || Hit(g.Description) || (GalleryRules.GameOf(g)?.Opponent is { } go && Hit(go)) || TagsOf(galleryTags, g.Id).Any(x => Hit(x))))
                    || (place.Length > 0 && (g.Location.Contains(place, StringComparison.OrdinalIgnoreCase) || GalleryRules.MonthsSpanned(g).Any(m => m.Contains(place, StringComparison.OrdinalIgnoreCase))))
                    || (tagName.Length > 0 && TagsOf(galleryTags, g.Id).Any(x => x.Equals(tagName, StringComparison.OrdinalIgnoreCase)))))
                .Take(12).Select(g => (object)new { g.Id, g.Slug, g.Title, location = g.Location, eventDate = g.EventDate, eventEndDate = g.EventEndDate, cover = g.CoverPhotoId, tags = TagsOf(galleryTags, g.Id), game = GalleryRules.GameOut(GalleryRules.GameOf(g)) }).ToList();

            // A section (one game of a tournament, say) is found by its own title and opens straight on its tab; its picture is its first photo.
            var matchedSections = !withGalleries || term.Length == 0 ? new List<object>() : galleries
                .Where(g => GalleryRules.EventOverlaps(g, start, lastDay)
                    && (place.Length == 0 || g.Location.Contains(place, StringComparison.OrdinalIgnoreCase) || GalleryRules.MonthsSpanned(g).Any(m => m.Contains(place, StringComparison.OrdinalIgnoreCase)))
                    && (tagName.Length == 0 || TagsOf(galleryTags, g.Id).Any(x => x.Equals(tagName, StringComparison.OrdinalIgnoreCase))))
                .SelectMany(g => GalleryRules.Sections(g).Where(s => Hit(s.Title) || Hit(s.Folder) || (s.Game?.Opponent is { } so && Hit(so))).Select(s => (object)new
                {
                    slug = g.Slug, gallery = g.Title, folder = s.Folder, title = string.IsNullOrWhiteSpace(s.Title) ? s.Folder : s.Title, eventDate = g.EventDate, eventEndDate = g.EventEndDate, game = GalleryRules.GameOut(s.Game),
                    cover = photos.Where(p => p.GalleryId == g.Id && string.Equals(GalleryRules.SectionOf(g, p.RelPath), s.Folder, StringComparison.OrdinalIgnoreCase))
                        .OrderBy(p => p.TakenAt).Select(p => (int?)p.Id).FirstOrDefault()
                })).Take(12).ToList();

            return Results.Ok(new { galleries = matchedGalleries, sections = matchedSections, photos = hits });
        });

        var secured = app.MapGroup("/api/admin").RequireAuthorization("Admin");

        // every tag, with how often it is used. With ?gallery=<id> (the tag box on a gallery or one of its photos) player tags are
        // offered only for that gallery's team, and none when the gallery has no team; ordinary tags are always offered.
        secured.MapGet("/tags", async (int? gallery, AppDb db) =>
        {
            var tags = await db.Tags.OrderBy(x => x.Name)
                .Select(x => new { x.Id, x.Name, x.Color, photos = db.PhotoTags.Count(pt => pt.TagId == x.Id), galleries = db.GalleryTags.Count(gt => gt.TagId == x.Id) }).ToListAsync();
            if (gallery == null) return Results.Ok(tags);
            var teamId = await db.Galleries.Where(g => g.Id == gallery).Select(g => g.TeamId).FirstOrDefaultAsync();
            var teams = await db.Teams.AsNoTracking().Include(t => t.Players).ToListAsync();
            var playerTags = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            var ours = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach (var t in teams)
                foreach (var p in t.Players)
                    foreach (var n in PlayerTags.TagNames(t, p)) { playerTags.Add(n); if (t.Id == teamId) ours.Add(n); }
            return Results.Ok(tags.Where(x => !playerTags.Contains(x.Name) || ours.Contains(x.Name)));
        });

        // sets a tag's colour (#rrggbb), or clears it so the site picks one from the name
        secured.MapPut("/tags/{id:int}/color", async (int id, TagColorInput input, HttpContext ctx, AppDb db) =>
        {
            if (!Csrf(ctx)) return Results.BadRequest("missing header");
            var tag = await db.Tags.FindAsync(id);
            if (tag == null) return Results.NotFound();
            var color = Tags.CleanColor(input.Color);
            if (color == null) return Results.BadRequest("Colours look like #1a2b3c.");
            tag.Color = color;
            await db.SaveChangesAsync();
            return Results.Ok(new { tag.Id, tag.Color });
        });

        // creates a tag without putting it on anything; an existing tag of the same name (any case) is returned as it is
        secured.MapPost("/tags", async (TagNameInput input, HttpContext ctx, AppDb db) =>
        {
            if (!Csrf(ctx)) return Results.BadRequest("missing header");
            var name = Tags.Clean(input.Name);
            if (name.Length == 0) return Results.BadRequest("Type a tag name.");
            var tag = await db.Tags.FirstOrDefaultAsync(x => x.Name.ToLower() == name.ToLower());
            var created = tag == null;
            if (tag == null) { tag = new Tag { Name = name }; db.Tags.Add(tag); await db.SaveChangesAsync(); }
            return Results.Ok(new { tag.Id, tag.Name, photos = 0, galleries = 0, created });
        });

        // renames a tag everywhere it is used; a name that another tag already has is refused (merge the two instead)
        secured.MapPut("/tags/{id:int}", async (int id, TagNameInput input, HttpContext ctx, AppDb db) =>
        {
            if (!Csrf(ctx)) return Results.BadRequest("missing header");
            var tag = await db.Tags.FindAsync(id);
            if (tag == null) return Results.NotFound();
            var name = Tags.Clean(input.Name);
            if (name.Length == 0) return Results.BadRequest("Type a tag name.");
            if (await db.Tags.AnyAsync(x => x.Id != id && x.Name.ToLower() == name.ToLower())) return Results.Conflict("A tag with that name already exists. Merge the two instead.");
            tag.Name = name;
            await db.SaveChangesAsync();
            return Results.Ok(new { tag.Id, tag.Name });
        });

        // moves everything tagged with this tag onto another one, then removes this tag
        secured.MapPost("/tags/{id:int}/merge", async (int id, MergeInput input, HttpContext ctx, AppDb db) =>
        {
            if (!Csrf(ctx)) return Results.BadRequest("missing header");
            if (id == input.IntoId) return Results.BadRequest("Pick a different tag.");
            var from = await db.Tags.FindAsync(id);
            var into = await db.Tags.FindAsync(input.IntoId);
            if (from == null || into == null) return Results.NotFound();
            var havePhotos = (await db.PhotoTags.Where(pt => pt.TagId == into.Id).Select(pt => pt.PhotoId).ToListAsync()).ToHashSet();
            var haveGalleries = (await db.GalleryTags.Where(gt => gt.TagId == into.Id).Select(gt => gt.GalleryId).ToListAsync()).ToHashSet();
            foreach (var pt in await db.PhotoTags.Where(pt => pt.TagId == from.Id).ToListAsync())
                if (!havePhotos.Contains(pt.PhotoId)) db.PhotoTags.Add(new PhotoTag { PhotoId = pt.PhotoId, TagId = into.Id, TaggedAt = pt.TaggedAt });
            foreach (var gt in await db.GalleryTags.Where(gt => gt.TagId == from.Id).ToListAsync())
                if (!haveGalleries.Contains(gt.GalleryId)) db.GalleryTags.Add(new GalleryTag { GalleryId = gt.GalleryId, TagId = into.Id });
            db.PhotoTags.RemoveRange(db.PhotoTags.Where(pt => pt.TagId == from.Id));
            db.GalleryTags.RemoveRange(db.GalleryTags.Where(gt => gt.TagId == from.Id));
            db.Tags.Remove(from);
            await db.SaveChangesAsync();
            return Results.Ok(new { into = into.Name });
        });

        // adds and/or removes tags on many photos at once (new names are created); the other tags on each photo stay as they are
        secured.MapPost("/photos/tags", async (BulkTagInput input, HttpContext ctx, AppDb db) =>
        {
            if (!Csrf(ctx)) return Results.BadRequest("missing header");
            var ids = (input.PhotoIds ?? new List<int>()).Distinct().Take(2000).ToList();
            if (ids.Count == 0) return Results.BadRequest("No photos selected.");
            var add = (input.Add ?? new List<string>()).Select(Tags.Clean).Where(n => n.Length > 0).Distinct(StringComparer.OrdinalIgnoreCase).Take(30).ToList();
            var remove = (input.Remove ?? new List<string>()).Select(Tags.Clean).Where(n => n.Length > 0).Distinct(StringComparer.OrdinalIgnoreCase).Take(30).ToList();
            var photoIds = await db.Photos.Where(p => ids.Contains(p.Id)).Select(p => p.Id).ToListAsync();

            var addTags = new List<Tag>();
            foreach (var name in add)
            {
                var tag = await db.Tags.FirstOrDefaultAsync(x => x.Name.ToLower() == name.ToLower());
                if (tag == null) { tag = new Tag { Name = name }; db.Tags.Add(tag); }
                addTags.Add(tag);
            }
            await db.SaveChangesAsync();

            var existing = (await db.PhotoTags.Where(pt => photoIds.Contains(pt.PhotoId)).ToListAsync());
            var have = existing.Select(pt => (pt.PhotoId, pt.TagId)).ToHashSet();
            foreach (var pid in photoIds)
                foreach (var t in addTags)
                    if (have.Add((pid, t.Id))) db.PhotoTags.Add(new PhotoTag { PhotoId = pid, TagId = t.Id });
            if (remove.Count > 0)
            {
                var lower = remove.Select(r => r.ToLower()).ToList();
                var removeIds = await db.Tags.Where(t => lower.Contains(t.Name.ToLower())).Select(t => t.Id).ToListAsync();
                db.PhotoTags.RemoveRange(existing.Where(pt => removeIds.Contains(pt.TagId)));
            }
            await db.SaveChangesAsync();
            return Results.Ok(new { photos = photoIds.Count });
        });

        // replaces the photo's tags with this list; names match without regard to case and are created when new
        secured.MapPut("/photos/{id:int}/tags", async (int id, TagsInput input, HttpContext ctx, AppDb db) =>
        {
            if (!Csrf(ctx)) return Results.BadRequest("missing header");
            if (!await db.Photos.AnyAsync(p => p.Id == id)) return Results.NotFound();
            var names = (input.Names ?? new List<string>()).Select(Tags.Clean).Where(n => n.Length > 0)
                .Distinct(StringComparer.OrdinalIgnoreCase).Take(30).ToList();

            var wanted = new List<Tag>();
            foreach (var name in names)
            {
                var tag = await db.Tags.FirstOrDefaultAsync(x => x.Name.ToLower() == name.ToLower());
                if (tag == null)
                {
                    tag = new Tag { Name = name };
                    db.Tags.Add(tag);
                }
                wanted.Add(tag);
            }
            await db.SaveChangesAsync();

            var current = await db.PhotoTags.Where(pt => pt.PhotoId == id).ToListAsync();
            db.PhotoTags.RemoveRange(current.Where(pt => !wanted.Any(w => w.Id == pt.TagId)));
            foreach (var w in wanted.Where(w => !current.Any(pt => pt.TagId == w.Id)))
                db.PhotoTags.Add(new PhotoTag { PhotoId = id, TagId = w.Id });
            await db.SaveChangesAsync();
            return Results.Ok(names.OrderBy(n => n).ToList());
        });

        secured.MapGet("/galleries/{id:int}/tags", async (int id, AppDb db) =>
            Results.Ok((await Tags.NamesByGalleryAsync(db, new List<int> { id })).GetValueOrDefault(id) ?? new List<string>()));

        // replaces the gallery's tags with this list; names match without regard to case and are created when new
        secured.MapPut("/galleries/{id:int}/tags", async (int id, TagsInput input, HttpContext ctx, AppDb db) =>
        {
            if (!Csrf(ctx)) return Results.BadRequest("missing header");
            if (!await db.Galleries.AnyAsync(g => g.Id == id)) return Results.NotFound();
            var names = (input.Names ?? new List<string>()).Select(Tags.Clean).Where(n => n.Length > 0)
                .Distinct(StringComparer.OrdinalIgnoreCase).Take(30).ToList();

            var wanted = new List<Tag>();
            foreach (var name in names)
            {
                var tag = await db.Tags.FirstOrDefaultAsync(x => x.Name.ToLower() == name.ToLower());
                if (tag == null)
                {
                    tag = new Tag { Name = name };
                    db.Tags.Add(tag);
                }
                wanted.Add(tag);
            }
            await db.SaveChangesAsync();

            var current = await db.GalleryTags.Where(gt => gt.GalleryId == id).ToListAsync();
            db.GalleryTags.RemoveRange(current.Where(gt => !wanted.Any(w => w.Id == gt.TagId)));
            foreach (var w in wanted.Where(w => !current.Any(gt => gt.TagId == w.Id)))
                db.GalleryTags.Add(new GalleryTag { GalleryId = id, TagId = w.Id });
            await db.SaveChangesAsync();
            return Results.Ok(names.OrderBy(n => n).ToList());
        });

        // removing a tag takes it off every photo and gallery
        secured.MapDelete("/tags/{id:int}", async (int id, HttpContext ctx, AppDb db) =>
        {
            if (!Csrf(ctx)) return Results.BadRequest("missing header");
            var tag = await db.Tags.FindAsync(id);
            if (tag == null) return Results.NotFound();
            db.PhotoTags.RemoveRange(db.PhotoTags.Where(pt => pt.TagId == id));
            db.GalleryTags.RemoveRange(db.GalleryTags.Where(gt => gt.TagId == id));
            db.Tags.Remove(tag);
            await db.SaveChangesAsync();
            return Results.NoContent();
        });
    }
}

using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace PhotoGallery.Migrations;

/// <inheritdoc />
public partial class _20261215201851_ParentMail : Migration
{
    /// <inheritdoc />
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.AddColumn<int>(
            name: "MailGroupId",
            table: "Teams",
            type: "INTEGER",
            nullable: true);

        migrationBuilder.AddColumn<DateTime>(
            name: "AnnouncedAt",
            table: "Galleries",
            type: "TEXT",
            nullable: true);

        migrationBuilder.AddColumn<int>(
            name: "AnnouncedPhotos",
            table: "Galleries",
            type: "INTEGER",
            nullable: false,
            defaultValue: 0);

        migrationBuilder.AddColumn<bool>(
            name: "EmailParents",
            table: "Galleries",
            type: "INTEGER",
            nullable: false,
            defaultValue: true);

        migrationBuilder.CreateTable(
            name: "MailRecipients",
            columns: table => new
            {
                Email = table.Column<string>(type: "TEXT", nullable: false),
                Token = table.Column<string>(type: "TEXT", nullable: false),
                CreatedAt = table.Column<DateTime>(type: "TEXT", nullable: false),
                StoppedAt = table.Column<DateTime>(type: "TEXT", nullable: true)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_MailRecipients", x => x.Email);
            });

        migrationBuilder.CreateIndex(
            name: "IX_MailRecipients_Token",
            table: "MailRecipients",
            column: "Token",
            unique: true);

        // galleries that exist already count as announced, so naming a team's parents' list later does not email them about old games
        migrationBuilder.Sql("UPDATE Galleries SET AnnouncedAt = strftime('%Y-%m-%d %H:%M:%S', 'now'), " +
            "AnnouncedPhotos = (SELECT COUNT(*) FROM Photos WHERE Photos.GalleryId = Galleries.Id AND Photos.Approved = 1)");
    }

    /// <inheritdoc />
    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropTable(
            name: "MailRecipients");

        migrationBuilder.DropColumn(
            name: "MailGroupId",
            table: "Teams");

        migrationBuilder.DropColumn(
            name: "AnnouncedAt",
            table: "Galleries");

        migrationBuilder.DropColumn(
            name: "AnnouncedPhotos",
            table: "Galleries");

        migrationBuilder.DropColumn(
            name: "EmailParents",
            table: "Galleries");
    }
}

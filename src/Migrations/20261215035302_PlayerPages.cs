using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace PhotoGallery.Migrations;

/// <inheritdoc />
public partial class _20261215035302_PlayerPages : Migration
{
    /// <inheritdoc />
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.AddColumn<bool>(
            name: "PageOff",
            table: "Players",
            type: "INTEGER",
            nullable: false,
            defaultValue: false);

        migrationBuilder.AddColumn<string>(
            name: "PageToken",
            table: "Players",
            type: "TEXT",
            nullable: false,
            defaultValue: "");

        migrationBuilder.CreateIndex(
            name: "IX_Players_PageToken",
            table: "Players",
            column: "PageToken");
    }

    /// <inheritdoc />
    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropIndex(
            name: "IX_Players_PageToken",
            table: "Players");

        migrationBuilder.DropColumn(
            name: "PageOff",
            table: "Players");

        migrationBuilder.DropColumn(
            name: "PageToken",
            table: "Players");
    }
}

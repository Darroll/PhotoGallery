using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace PhotoGallery.Migrations;

/// <inheritdoc />
public partial class _20261220032313_BurstCuller : Migration
{
    /// <inheritdoc />
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.AddColumn<long>(
            name: "BurstHash",
            table: "Photos",
            type: "INTEGER",
            nullable: true);

        migrationBuilder.AddColumn<bool>(
            name: "BurstKept",
            table: "Photos",
            type: "INTEGER",
            nullable: false,
            defaultValue: false);

        migrationBuilder.AddColumn<long>(
            name: "BurstStamp",
            table: "Photos",
            type: "INTEGER",
            nullable: false,
            defaultValue: 0L);

        migrationBuilder.AddColumn<bool>(
            name: "Culled",
            table: "Photos",
            type: "INTEGER",
            nullable: false,
            defaultValue: false);

        migrationBuilder.AddColumn<double>(
            name: "Sharpness",
            table: "Photos",
            type: "REAL",
            nullable: true);
    }

    /// <inheritdoc />
    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropColumn(
            name: "BurstHash",
            table: "Photos");

        migrationBuilder.DropColumn(
            name: "BurstKept",
            table: "Photos");

        migrationBuilder.DropColumn(
            name: "BurstStamp",
            table: "Photos");

        migrationBuilder.DropColumn(
            name: "Culled",
            table: "Photos");

        migrationBuilder.DropColumn(
            name: "Sharpness",
            table: "Photos");
    }
}

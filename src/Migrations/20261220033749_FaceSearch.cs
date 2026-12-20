using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace PhotoGallery.Migrations;

/// <inheritdoc />
public partial class _20261220033749_FaceSearch : Migration
{
    /// <inheritdoc />
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.CreateTable(
            name: "FaceAgreements",
            columns: table => new
            {
                OwnerKey = table.Column<string>(type: "TEXT", nullable: false),
                Email = table.Column<string>(type: "TEXT", nullable: false),
                Version = table.Column<string>(type: "TEXT", nullable: false),
                At = table.Column<DateTime>(type: "TEXT", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_FaceAgreements", x => x.OwnerKey);
            });

        migrationBuilder.CreateTable(
            name: "FaceChildren",
            columns: table => new
            {
                Id = table.Column<int>(type: "INTEGER", nullable: false)
                    .Annotation("Sqlite:Autoincrement", true),
                OwnerKey = table.Column<string>(type: "TEXT", nullable: false),
                Email = table.Column<string>(type: "TEXT", nullable: false),
                PlayerId = table.Column<int>(type: "INTEGER", nullable: true),
                Label = table.Column<string>(type: "TEXT", nullable: false),
                Prints = table.Column<byte[]>(type: "BLOB", nullable: false),
                PickedIn = table.Column<string>(type: "TEXT", nullable: false),
                CreatedAt = table.Column<DateTime>(type: "TEXT", nullable: false),
                PickedAt = table.Column<DateTime>(type: "TEXT", nullable: true)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_FaceChildren", x => x.Id);
                table.ForeignKey(
                    name: "FK_FaceChildren_Players_PlayerId",
                    column: x => x.PlayerId,
                    principalTable: "Players",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "FaceEvents",
            columns: table => new
            {
                Id = table.Column<long>(type: "INTEGER", nullable: false)
                    .Annotation("Sqlite:Autoincrement", true),
                At = table.Column<DateTime>(type: "TEXT", nullable: false),
                Email = table.Column<string>(type: "TEXT", nullable: false),
                OwnerKey = table.Column<string>(type: "TEXT", nullable: false),
                ChildId = table.Column<int>(type: "INTEGER", nullable: true),
                Action = table.Column<string>(type: "TEXT", nullable: false),
                Detail = table.Column<string>(type: "TEXT", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_FaceEvents", x => x.Id);
            });

        migrationBuilder.CreateTable(
            name: "FaceParents",
            columns: table => new
            {
                Id = table.Column<int>(type: "INTEGER", nullable: false)
                    .Annotation("Sqlite:Autoincrement", true),
                Email = table.Column<string>(type: "TEXT", nullable: false),
                PlayerId = table.Column<int>(type: "INTEGER", nullable: false),
                CreatedAt = table.Column<DateTime>(type: "TEXT", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_FaceParents", x => x.Id);
                table.ForeignKey(
                    name: "FK_FaceParents_Players_PlayerId",
                    column: x => x.PlayerId,
                    principalTable: "Players",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "FacePrints",
            columns: table => new
            {
                Id = table.Column<int>(type: "INTEGER", nullable: false)
                    .Annotation("Sqlite:Autoincrement", true),
                PhotoId = table.Column<int>(type: "INTEGER", nullable: false),
                X = table.Column<float>(type: "REAL", nullable: false),
                Y = table.Column<float>(type: "REAL", nullable: false),
                W = table.Column<float>(type: "REAL", nullable: false),
                H = table.Column<float>(type: "REAL", nullable: false),
                Score = table.Column<float>(type: "REAL", nullable: false),
                Print = table.Column<byte[]>(type: "BLOB", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_FacePrints", x => x.Id);
                table.ForeignKey(
                    name: "FK_FacePrints_Photos_PhotoId",
                    column: x => x.PhotoId,
                    principalTable: "Photos",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "FaceScans",
            columns: table => new
            {
                PhotoId = table.Column<int>(type: "INTEGER", nullable: false),
                At = table.Column<DateTime>(type: "TEXT", nullable: false),
                Faces = table.Column<int>(type: "INTEGER", nullable: false),
                Error = table.Column<string>(type: "TEXT", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_FaceScans", x => x.PhotoId);
                table.ForeignKey(
                    name: "FK_FaceScans_Photos_PhotoId",
                    column: x => x.PhotoId,
                    principalTable: "Photos",
                    principalColumn: "Id",
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateIndex(
            name: "IX_FaceAgreements_Email",
            table: "FaceAgreements",
            column: "Email");

        migrationBuilder.CreateIndex(
            name: "IX_FaceChildren_Email",
            table: "FaceChildren",
            column: "Email");

        migrationBuilder.CreateIndex(
            name: "IX_FaceChildren_OwnerKey",
            table: "FaceChildren",
            column: "OwnerKey");

        migrationBuilder.CreateIndex(
            name: "IX_FaceChildren_PlayerId",
            table: "FaceChildren",
            column: "PlayerId");

        migrationBuilder.CreateIndex(
            name: "IX_FaceEvents_At",
            table: "FaceEvents",
            column: "At");

        migrationBuilder.CreateIndex(
            name: "IX_FaceParents_Email_PlayerId",
            table: "FaceParents",
            columns: new[] { "Email", "PlayerId" },
            unique: true);

        migrationBuilder.CreateIndex(
            name: "IX_FaceParents_PlayerId",
            table: "FaceParents",
            column: "PlayerId");

        migrationBuilder.CreateIndex(
            name: "IX_FacePrints_PhotoId",
            table: "FacePrints",
            column: "PhotoId");
    }

    /// <inheritdoc />
    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropTable(
            name: "FaceAgreements");

        migrationBuilder.DropTable(
            name: "FaceChildren");

        migrationBuilder.DropTable(
            name: "FaceEvents");

        migrationBuilder.DropTable(
            name: "FaceParents");

        migrationBuilder.DropTable(
            name: "FacePrints");

        migrationBuilder.DropTable(
            name: "FaceScans");
    }
}

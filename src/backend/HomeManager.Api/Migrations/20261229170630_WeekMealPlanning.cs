using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace HomeManager.Api.Migrations
{
    /// <inheritdoc />
    public partial class WeekMealPlanning : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<Guid>(
                name: "CopiedFromMealId",
                table: "Meals",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "Servings",
                table: "Meals",
                type: "integer",
                nullable: true);

            migrationBuilder.CreateIndex(
                name: "IX_Meals_HomeId_PlannedFor",
                table: "Meals",
                columns: new[] { "HomeId", "PlannedFor" });
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "IX_Meals_HomeId_PlannedFor",
                table: "Meals");

            migrationBuilder.DropColumn(
                name: "CopiedFromMealId",
                table: "Meals");

            migrationBuilder.DropColumn(
                name: "Servings",
                table: "Meals");
        }
    }
}

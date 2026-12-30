using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace HomeManager.Api.Migrations
{
    /// <inheritdoc />
    public partial class MealCreationKey : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "CreationKey",
                table: "Meals",
                type: "text",
                nullable: true);

            migrationBuilder.CreateIndex(
                name: "IX_Meals_HomeId_CreationKey",
                table: "Meals",
                columns: new[] { "HomeId", "CreationKey" },
                unique: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "IX_Meals_HomeId_CreationKey",
                table: "Meals");

            migrationBuilder.DropColumn(
                name: "CreationKey",
                table: "Meals");
        }
    }
}

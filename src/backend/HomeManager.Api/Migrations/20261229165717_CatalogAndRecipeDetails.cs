using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace HomeManager.Api.Migrations
{
    /// <inheritdoc />
    public partial class CatalogAndRecipeDetails : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "Category",
                table: "ShoppingListItems",
                type: "text",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "Diet",
                table: "Recipes",
                type: "text",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "KilocaloriesPerServing",
                table: "Recipes",
                type: "integer",
                nullable: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "Category",
                table: "ShoppingListItems");

            migrationBuilder.DropColumn(
                name: "Diet",
                table: "Recipes");

            migrationBuilder.DropColumn(
                name: "KilocaloriesPerServing",
                table: "Recipes");
        }
    }
}

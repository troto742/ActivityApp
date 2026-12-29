using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace HomeManager.Api.Migrations
{
    /// <inheritdoc />
    public partial class ShoppingBatchCreation : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "CreationKey",
                table: "ShoppingLists",
                type: "text",
                nullable: true);

            migrationBuilder.CreateIndex(
                name: "IX_ShoppingLists_HomeId_CreationKey",
                table: "ShoppingLists",
                columns: new[] { "HomeId", "CreationKey" },
                unique: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "IX_ShoppingLists_HomeId_CreationKey",
                table: "ShoppingLists");

            migrationBuilder.DropColumn(
                name: "CreationKey",
                table: "ShoppingLists");
        }
    }
}

using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace HomeManager.Api.Migrations
{
    /// <inheritdoc />
    public partial class PreserveBudgetHistoryWhenDeletingShoppingLists : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropForeignKey(
                name: "FK_BudgetEntries_ShoppingListItems_ShoppingListItemId",
                table: "BudgetEntries");

            migrationBuilder.AddForeignKey(
                name: "FK_BudgetEntries_ShoppingListItems_ShoppingListItemId",
                table: "BudgetEntries",
                column: "ShoppingListItemId",
                principalTable: "ShoppingListItems",
                principalColumn: "Id",
                onDelete: ReferentialAction.SetNull);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropForeignKey(
                name: "FK_BudgetEntries_ShoppingListItems_ShoppingListItemId",
                table: "BudgetEntries");

            migrationBuilder.AddForeignKey(
                name: "FK_BudgetEntries_ShoppingListItems_ShoppingListItemId",
                table: "BudgetEntries",
                column: "ShoppingListItemId",
                principalTable: "ShoppingListItems",
                principalColumn: "Id",
                onDelete: ReferentialAction.Cascade);
        }
    }
}

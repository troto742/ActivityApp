using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace HomeManager.Api.Migrations
{
    /// <inheritdoc />
    public partial class UsualShoppingList : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<Guid>(
                name: "UsualShoppingListId",
                table: "Homes",
                type: "uuid",
                nullable: true);

            migrationBuilder.CreateIndex(
                name: "IX_Homes_UsualShoppingListId",
                table: "Homes",
                column: "UsualShoppingListId");

            migrationBuilder.AddForeignKey(
                name: "FK_Homes_ShoppingLists_UsualShoppingListId",
                table: "Homes",
                column: "UsualShoppingListId",
                principalTable: "ShoppingLists",
                principalColumn: "Id",
                onDelete: ReferentialAction.SetNull);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropForeignKey(
                name: "FK_Homes_ShoppingLists_UsualShoppingListId",
                table: "Homes");

            migrationBuilder.DropIndex(
                name: "IX_Homes_UsualShoppingListId",
                table: "Homes");

            migrationBuilder.DropColumn(
                name: "UsualShoppingListId",
                table: "Homes");
        }
    }
}

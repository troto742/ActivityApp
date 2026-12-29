using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace HomeManager.Api.Migrations
{
    /// <inheritdoc />
    public partial class TaskRecurrence : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<Guid>(
                name: "PreviousRoutineTaskId",
                table: "Tasks",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "RepeatEveryDays",
                table: "Tasks",
                type: "integer",
                nullable: true);

            migrationBuilder.AddColumn<DateOnly>(
                name: "RoutineDate",
                table: "Tasks",
                type: "date",
                nullable: true);

            migrationBuilder.AddColumn<TimeOnly>(
                name: "RoutineTime",
                table: "Tasks",
                type: "time without time zone",
                nullable: true);

            migrationBuilder.CreateIndex(
                name: "IX_Tasks_HomeId_PreviousRoutineTaskId",
                table: "Tasks",
                columns: new[] { "HomeId", "PreviousRoutineTaskId" },
                unique: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "IX_Tasks_HomeId_PreviousRoutineTaskId",
                table: "Tasks");

            migrationBuilder.DropColumn(
                name: "PreviousRoutineTaskId",
                table: "Tasks");

            migrationBuilder.DropColumn(
                name: "RepeatEveryDays",
                table: "Tasks");

            migrationBuilder.DropColumn(
                name: "RoutineDate",
                table: "Tasks");

            migrationBuilder.DropColumn(
                name: "RoutineTime",
                table: "Tasks");
        }
    }
}

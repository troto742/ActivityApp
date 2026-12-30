using Microsoft.EntityFrameworkCore;

namespace HomeManager.Api;

internal static class TaskRecurrence
{
    public static TimeZoneInfo GetZone(string id)
    {
        return TimeZoneInfo.TryFindSystemTimeZoneById(id, out var zone) ? zone : TimeZoneInfo.Utc;
    }

    public static DateTimeOffset ToUtc(DateOnly date, TimeOnly time, TimeZoneInfo zone)
    {
        var local = date.ToDateTime(time);
        // A spring-forward gap has no corresponding instant. Use the first valid minute.
        while (zone.IsInvalidTime(local))
            local = local.AddMinutes(1);
        return new DateTimeOffset(TimeZoneInfo.ConvertTimeToUtc(local, zone));
    }

    public static TaskItem Next(TaskItem task, DateTimeOffset completedAt, TimeZoneInfo zone)
    {
        var scheduled = task.RoutineDate!.Value;
        var interval = task.RepeatEveryDays!.Value;
        var completedDate = DateOnly.FromDateTime(TimeZoneInfo.ConvertTime(completedAt, zone).DateTime);
        var steps = Math.Max(0, completedDate.DayNumber - scheduled.DayNumber) / interval + 1;
        var nextDate = scheduled.AddDays(steps * interval);
        return new TaskItem
        {
            HomeId = task.HomeId,
            BoardId = task.BoardId,
            CreatedById = task.CreatedById,
            Title = task.Title,
            Description = task.Description,
            Priority = task.Priority,
            AssignedUserId = task.RotationUserIds.Length > 0
                ? NextAssignee(task.RotationUserIds, task.AssignedUserId)
                : task.AssignedUserId,
            RotationUserIds = task.RotationUserIds,
            DueAt = ToUtc(nextDate, task.RoutineTime!.Value, zone),
            RoutineDate = nextDate,
            RoutineTime = task.RoutineTime,
            RepeatEveryDays = interval,
            PreviousRoutineTaskId = task.Id,
            Checklist = task.Checklist.Select(item => new TaskChecklistItem
            {
                Title = item.Title,
                Position = item.Position
            }).ToList()
        };
    }

    public static Task<bool> IsValidRotation(AppDbContext db, Guid homeId, Guid[] order) =>
        order.Length is < 2 or > 100 || order.Distinct().Count() != order.Length
            ? Task.FromResult(false)
            : HasAllMembers(db, homeId, order);

    private static async Task<bool> HasAllMembers(AppDbContext db, Guid homeId, Guid[] order) =>
        await db.HomeMembers.CountAsync(member => member.HomeId == homeId && order.Contains(member.UserId)) == order.Length;

    public static async Task RemoveMemberAsync(AppDbContext db, Guid homeId, Guid userId, CancellationToken cancellationToken)
    {
        var rotations = await db.Tasks.Where(task => task.HomeId == homeId && task.RotationUserIds.Contains(userId))
            .ToListAsync(cancellationToken);
        foreach (var task in rotations)
        {
            var remaining = task.RotationUserIds.Where(id => id != userId).ToArray();
            if (task.Status != "Completed" && task.RepeatEveryDays.HasValue && task.AssignedUserId == userId)
                task.AssignedUserId = NextAssignee(task.RotationUserIds, userId, userId);
            task.RotationUserIds = remaining.Length > 1 ? remaining : [];
        }
    }

    private static Guid? NextAssignee(Guid[] order, Guid? current, Guid? exclude = null)
    {
        var index = current is Guid member ? Array.IndexOf(order, member) : -1;
        return Enumerable.Range(1, order.Length)
            .Select(step => (Guid?)order[(index + step) % order.Length]).FirstOrDefault(id => id != exclude);
    }
}

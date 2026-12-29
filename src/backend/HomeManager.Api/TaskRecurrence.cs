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
            AssignedUserId = task.AssignedUserId,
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
}

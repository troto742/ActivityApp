using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;

namespace HomeManager.Api;

public sealed class ExpoPushSender(HttpClient client, IConfiguration configuration)
{
    public async Task<(bool Success, string? Error)> SendAsync(Reminder reminder, IReadOnlyCollection<string> tokens, CancellationToken cancellationToken)
    {
        if (tokens.Count == 0) return (false, "No hay dispositivos activos para este usuario.");
        var messages = tokens.Select(token => new
        {
            to = token,
            sound = "default",
            title = "Home Manager",
            body = reminder.Title,
            data = new { homeId = reminder.HomeId, reminderId = reminder.Id, targetType = reminder.TargetType, targetId = reminder.TargetId }
        }).ToArray();
        using var request = new HttpRequestMessage(HttpMethod.Post, "https://exp.host/--/api/v2/push/send") { Content = JsonContent.Create(messages) };
        var accessToken = configuration["ExpoPush:AccessToken"];
        if (!string.IsNullOrWhiteSpace(accessToken)) request.Headers.Authorization = new("Bearer", accessToken);
        try
        {
            using var response = await client.SendAsync(request, cancellationToken);
            var payload = await response.Content.ReadAsStringAsync(cancellationToken);
            if (!response.IsSuccessStatusCode) return (false, $"Expo Push respondió {(int)response.StatusCode}: {payload[..Math.Min(payload.Length, 300)]}");
            using var json = JsonDocument.Parse(payload);
            if (json.RootElement.TryGetProperty("errors", out var errors)) return (false, errors.ToString());
            if (json.RootElement.TryGetProperty("data", out var data) && data.EnumerateArray().Any(ticket => ticket.TryGetProperty("status", out var status) && status.GetString() == "error")) return (false, data.ToString());
            return (true, null);
        }
        catch (Exception exception) when (exception is HttpRequestException or TaskCanceledException or JsonException)
        {
            return (false, exception.Message);
        }
    }
}

public sealed class ReminderDeliveryWorker(IServiceScopeFactory scopeFactory, ILogger<ReminderDeliveryWorker> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(30));
        while (!stoppingToken.IsCancellationRequested)
        {
            try { await DeliverDueReminders(stoppingToken); }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested) { break; }
            catch (Exception exception) { logger.LogError(exception, "No se pudieron procesar los recordatorios pendientes."); }
            try { if (!await timer.WaitForNextTickAsync(stoppingToken)) break; }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested) { break; }
        }
    }

    private async Task DeliverDueReminders(CancellationToken cancellationToken)
    {
        await using var scope = scopeFactory.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        var sender = scope.ServiceProvider.GetRequiredService<ExpoPushSender>();
        var now = DateTimeOffset.UtcNow;
        var retryBefore = now.AddMinutes(-5);
        var reminders = await db.Reminders
            .Where(x => x.ScheduledAt <= now && x.SentAt == null && x.CancelledAt == null && x.DeliveryAttempts < 5 && (x.LastAttemptAt == null || x.LastAttemptAt <= retryBefore))
            .OrderBy(x => x.ScheduledAt).Take(50).ToListAsync(cancellationToken);
        foreach (var reminder in reminders)
        {
            var tokens = await db.PushDevices.AsNoTracking().Where(x => x.UserId == reminder.UserId && x.IsActive).Select(x => x.ExpoPushToken).ToListAsync(cancellationToken);
            var result = await sender.SendAsync(reminder, tokens, cancellationToken);
            reminder.LastAttemptAt = now;
            reminder.DeliveryAttempts++;
            reminder.LastError = result.Error;
            if (result.Success) reminder.SentAt = now;
            await db.SaveChangesAsync(cancellationToken);
        }
    }
}

using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;

namespace HomeManager.Api.IntegrationTests;

[Collection("Api")]
public sealed class TaskRecurrenceTests(ApiFixture fixture)
{
    [Fact]
    public async Task PostponeKeepsCadence_AndConcurrentCompletionCreatesOneSuccessor()
    {
        var owner = await Register();
        var outsider = await Register();
        var home = await Send(owner, HttpMethod.Post, "/api/homes", new { name = "Rutinas", timeZone = "UTC" });
        var homeId = (await Read(home)).GetProperty("id").GetGuid();
        var path = $"/api/homes/{homeId}/tasks";
        var today = DateOnly.FromDateTime(DateTime.UtcNow);
        var start = today.AddDays(-1);
        var tomorrow = today.AddDays(1);
        var routine = new
        {
            title = "Poner la lavadora", repeatEveryDays = 7, routineDate = start,
            routineTime = "18:00:00", checklist = new[] { "Separar la ropa" }
        };
        Assert.Equal(HttpStatusCode.Forbidden, (await Send(outsider, HttpMethod.Post, path, routine)).StatusCode);
        var invalid = await Send(owner, HttpMethod.Post, path, new { title = "Rutina inválida", repeatEveryDays = 0 });
        Assert.Equal(HttpStatusCode.BadRequest, invalid.StatusCode);

        var first = await Read(await Send(owner, HttpMethod.Post, path, routine));
        var taskId = first.GetProperty("id").GetGuid();
        var checklistId = first.GetProperty("checklist")[0].GetProperty("id").GetGuid();
        var taskPath = $"{path}/{taskId}";
        (await Send(owner, HttpMethod.Patch, $"{taskPath}/checklist/{checklistId}", new { isCompleted = true })).EnsureSuccessStatusCode();
        var postpone = new { status = "Postponed", postponeTo = tomorrow };
        Assert.Equal(HttpStatusCode.Forbidden, (await Send(outsider, HttpMethod.Patch, taskPath, postpone)).StatusCode);
        for (var attempt = 0; attempt < 2; attempt++)
        {
            var postponed = await Read(await Send(owner, HttpMethod.Patch, taskPath, postpone));
            Assert.Equal(tomorrow, DateOnly.FromDateTime(postponed.GetProperty("dueAt").GetDateTimeOffset().UtcDateTime));
        }
        Assert.Single((await Read(await Send(owner, HttpMethod.Get, path))).EnumerateArray());

        var completed = new { status = "Completed" };
        var results = await Task.WhenAll(
            Send(owner, HttpMethod.Patch, taskPath, completed),
            Send(owner, HttpMethod.Patch, taskPath, completed));
        foreach (var response in results) response.EnsureSuccessStatusCode();
        var tasks = await Read(await Send(owner, HttpMethod.Get, path));
        Assert.Equal(2, tasks.GetArrayLength());
        var next = Assert.Single(tasks.EnumerateArray(), task => task.GetProperty("status").GetString() == "Pending");
        Assert.Equal(new DateTimeOffset(start.AddDays(7).ToDateTime(new TimeOnly(18, 0)), TimeSpan.Zero),
            next.GetProperty("dueAt").GetDateTimeOffset());
        Assert.False(next.GetProperty("checklist")[0].GetProperty("isCompleted").GetBoolean());
        Assert.Equal(HttpStatusCode.Conflict, (await Send(owner, HttpMethod.Patch, taskPath, new { status = "Pending" })).StatusCode);

        var nextPath = $"{path}/{next.GetProperty("id").GetGuid()}";
        (await Send(owner, HttpMethod.Patch, nextPath, new { stopRecurrence = true })).EnsureSuccessStatusCode();
        (await Send(owner, HttpMethod.Patch, nextPath, completed)).EnsureSuccessStatusCode();
        Assert.Equal(2, (await Read(await Send(owner, HttpMethod.Get, path))).GetArrayLength());
    }

    private async Task<string> Register()
    {
        var email = $"routine-{Guid.NewGuid():N}@example.com";
        const string password = "contraseña-para-pruebas";
        (await Send(null, HttpMethod.Post, "/api/auth/register", new { name = "Persona", email, password })).EnsureSuccessStatusCode();
        var session = await Read(await Send(null, HttpMethod.Post, "/api/auth/login", new { email, password }));
        return session.GetProperty("accessToken").GetString()!;
    }

    private async Task<HttpResponseMessage> Send(string? token, HttpMethod method, string path, object? body = null)
    {
        using var request = new HttpRequestMessage(method, path);
        if (token is not null) request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        if (body is not null) request.Content = JsonContent.Create(body);
        return await fixture.Client.SendAsync(request);
    }

    private static async Task<JsonElement> Read(HttpResponseMessage response)
    {
        response.EnsureSuccessStatusCode();
        return await response.Content.ReadFromJsonAsync<JsonElement>();
    }
}

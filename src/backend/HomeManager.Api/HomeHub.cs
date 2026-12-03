using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.SignalR;
using Microsoft.EntityFrameworkCore;

namespace HomeManager.Api;

[Authorize]
public sealed class HomeHub(AppDbContext db) : Hub
{
    public async Task JoinHome(Guid homeId)
    {
        var userId = Context.User?.UserId()
            ?? throw new HubException("No se ha podido identificar al usuario.");
        var isMember = await db.HomeMembers
            .AsNoTracking()
            .AnyAsync(x => x.HomeId == homeId && x.UserId == userId);

        if (!isMember)
            throw new HubException("No perteneces a este hogar.");

        await Groups.AddToGroupAsync(Context.ConnectionId, GroupName(homeId));
    }

    public static string GroupName(Guid homeId) => $"home:{homeId:N}";
}

public sealed record HomeChangedMessage(Guid HomeId, string Resource, DateTimeOffset ChangedAt);

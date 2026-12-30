using System.Diagnostics;
using System.IdentityModel.Tokens.Jwt;
using System.Net.Mail;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using System.Threading.RateLimiting;
using HomeManager.Api;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.SignalR;
using Microsoft.EntityFrameworkCore;
using Microsoft.IdentityModel.Tokens;
using Npgsql;

var builder = WebApplication.CreateBuilder(args);
var jwtKey = builder.Configuration["Jwt:Key"];
if (string.IsNullOrWhiteSpace(jwtKey) || Encoding.UTF8.GetByteCount(jwtKey) < 32)
    throw new InvalidOperationException("Jwt:Key debe configurarse con al menos 32 bytes.");
if (builder.Environment.IsProduction() && jwtKey.Contains("dev-only", StringComparison.OrdinalIgnoreCase))
    throw new InvalidOperationException("La clave JWT de desarrollo no puede usarse en producción.");
var authPermitLimit = builder.Configuration.GetValue("Security:AuthPermitLimit", 60);
if (authPermitLimit < 1)
    throw new InvalidOperationException("Security:AuthPermitLimit debe ser mayor que cero.");
var accessTokenMinutes = builder.Configuration.GetValue("Security:AccessTokenMinutes", 15);
var refreshTokenDays = builder.Configuration.GetValue("Security:RefreshTokenDays", 30);
var passwordResetMinutes = builder.Configuration.GetValue("Security:PasswordResetMinutes", 30);
if (accessTokenMinutes < 1 || refreshTokenDays < 1 || passwordResetMinutes < 1)
    throw new InvalidOperationException("La duración de los tokens debe ser mayor que cero.");
var allowedOrigins = builder.Configuration.GetSection("Cors:AllowedOrigins").Get<string[]>()
    ?.Where(origin => !string.IsNullOrWhiteSpace(origin))
    .Select(origin => origin.Trim().TrimEnd('/'))
    .ToHashSet(StringComparer.OrdinalIgnoreCase)
    ?? [];
const long maxAttachmentSize = 10 * 1024 * 1024;
const long maxDocumentSize = 20 * 1024 * 1024;
var attachmentRootSetting = builder.Configuration["AttachmentStorage:Root"] ?? "App_Data/issue-attachments";
var attachmentRoot = Path.GetFullPath(Path.IsPathRooted(attachmentRootSetting)
    ? attachmentRootSetting
    : Path.Combine(builder.Environment.ContentRootPath, attachmentRootSetting));
var documentRootSetting = builder.Configuration["DocumentStorage:Root"] ?? "App_Data/documents";
var documentRoot = Path.GetFullPath(Path.IsPathRooted(documentRootSetting)
    ? documentRootSetting
    : Path.Combine(builder.Environment.ContentRootPath, documentRootSetting));
var attachmentContentTypes = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
{
    [".jpg"] = "image/jpeg", [".jpeg"] = "image/jpeg", [".png"] = "image/png",
    [".webp"] = "image/webp", [".heic"] = "image/heic", [".heif"] = "image/heif",
    [".pdf"] = "application/pdf", [".txt"] = "text/plain",
    [".doc"] = "application/msword", [".docx"] = "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    [".xls"] = "application/vnd.ms-excel", [".xlsx"] = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
};
builder.Services.AddDbContext<AppDbContext>(o => o.UseNpgsql(builder.Configuration.GetConnectionString("Postgres")));
builder.Services.AddSingleton<IPasswordHasher<User>, PasswordHasher<User>>();
builder.Services.AddSingleton<IPasswordResetDelivery, PasswordResetDelivery>();
builder.Services.AddHttpClient<ExpoPushSender>();
builder.Services.AddHostedService<ReminderDeliveryWorker>();
builder.Services.AddSignalR();
builder.Services.AddAuthentication(JwtBearerDefaults.AuthenticationScheme).AddJwtBearer(o =>
{
    o.MapInboundClaims = false;
    o.TokenValidationParameters = new()
    {
        ValidateIssuer = true, ValidateAudience = true, ValidateLifetime = true, ValidateIssuerSigningKey = true,
        ValidIssuer = "HomeManager", ValidAudience = "HomeManager.Mobile",
        IssuerSigningKey = new SymmetricSecurityKey(Encoding.UTF8.GetBytes(jwtKey)), ClockSkew = TimeSpan.FromSeconds(30)
    };
    o.Events = new JwtBearerEvents
    {
        OnMessageReceived = context =>
        {
            var accessToken = context.Request.Query["access_token"];
            if (!string.IsNullOrEmpty(accessToken) && context.HttpContext.Request.Path.StartsWithSegments("/hubs/home"))
                context.Token = accessToken;
            return Task.CompletedTask;
        },
        OnTokenValidated = async context =>
        {
            var subject = context.Principal?.FindFirstValue(JwtRegisteredClaimNames.Sub)
                ?? context.Principal?.FindFirstValue(ClaimTypes.NameIdentifier);
            if (!Guid.TryParse(subject, out var userId))
            {
                context.Fail("El token no contiene un usuario válido.");
                return;
            }

            var db = context.HttpContext.RequestServices.GetRequiredService<AppDbContext>();
            var tokenVersion = await db.Users.AsNoTracking().Where(x => x.Id == userId)
                .Select(x => (int?)x.TokenVersion).SingleOrDefaultAsync(context.HttpContext.RequestAborted);
            var versionClaim = context.Principal?.FindFirstValue("ver");
            if (tokenVersion is null || !int.TryParse(versionClaim, out var suppliedVersion) || suppliedVersion != tokenVersion)
                context.Fail("La sesión ya no es válida.");
        }
    };
});
builder.Services.AddAuthorization(); builder.Services.AddEndpointsApiExplorer(); builder.Services.AddSwaggerGen();
builder.Services.AddProblemDetails();
builder.Services.AddExceptionHandler<ApiExceptionHandler>();
builder.Services.AddRateLimiter(options =>
{
    options.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
    options.AddPolicy("auth", context => RateLimitPartition.GetFixedWindowLimiter(
        context.Connection.RemoteIpAddress?.ToString() ?? "unknown",
        _ => new FixedWindowRateLimiterOptions
        {
            PermitLimit = authPermitLimit,
            Window = TimeSpan.FromMinutes(1),
            QueueLimit = 0,
            QueueProcessingOrder = QueueProcessingOrder.OldestFirst,
            AutoReplenishment = true
        }));
    options.OnRejected = async (context, cancellationToken) =>
    {
        context.HttpContext.Response.ContentType = "application/json";
        await context.HttpContext.Response.WriteAsJsonAsync(
            new { message = "Demasiados intentos. Vuelve a intentarlo en un minuto." }, cancellationToken);
    };
});
builder.Services.Configure<FormOptions>(options => options.MultipartBodyLengthLimit = maxDocumentSize);
builder.Services.AddCors(options => options.AddPolicy("ClientOrigins", policy =>
    policy.SetIsOriginAllowed(origin =>
        allowedOrigins.Contains(origin.TrimEnd('/')) ||
        (!builder.Environment.IsProduction() &&
         Uri.TryCreate(origin, UriKind.Absolute, out var uri) &&
         uri.IsLoopback &&
         (uri.Scheme == Uri.UriSchemeHttp || uri.Scheme == Uri.UriSchemeHttps)))
        .AllowAnyHeader()
        .AllowAnyMethod()));
var app = builder.Build();
if (app.Environment.IsProduction()) app.UseHsts();
app.UseExceptionHandler();
app.Use(async (context, next) =>
{
    var suppliedCorrelationId = context.Request.Headers["X-Correlation-ID"].FirstOrDefault();
    var correlationId = IsValidCorrelationId(suppliedCorrelationId)
        ? suppliedCorrelationId!
        : Guid.NewGuid().ToString("N");
    context.TraceIdentifier = correlationId;
    context.Response.Headers["X-Correlation-ID"] = correlationId;
    context.Response.Headers["X-Content-Type-Options"] = "nosniff";
    context.Response.Headers["X-Frame-Options"] = "DENY";
    context.Response.Headers["Referrer-Policy"] = "no-referrer";

    var stopwatch = Stopwatch.StartNew();
    var logger = context.RequestServices.GetRequiredService<ILoggerFactory>().CreateLogger("RequestTelemetry");
    using (logger.BeginScope(new Dictionary<string, object> { ["CorrelationId"] = correlationId }))
    {
        try
        {
            await next();
        }
        finally
        {
            stopwatch.Stop();
            logger.LogInformation(
                "HTTP {Method} {Path} respondió {StatusCode} en {ElapsedMilliseconds} ms",
                context.Request.Method,
                context.Request.Path.Value,
                context.Response.StatusCode,
                stopwatch.Elapsed.TotalMilliseconds);
        }
    }
});
if (!app.Environment.IsProduction())
{
    app.UseSwagger();
    app.UseSwaggerUI();
}
app.UseRouting();
app.UseCors("ClientOrigins");
app.UseRateLimiter();
app.UseAuthentication();
app.UseAuthorization();
app.Use(async (context, next) =>
{
    await next();

    if (context.Response.StatusCode >= 400 || context.GetEndpoint()?.Metadata.GetMetadata<ReadOnlyOperation>() is not null ||
        context.Request.Method is not ("POST" or "PUT" or "PATCH" or "DELETE"))
        return;
    if (!Guid.TryParse(context.Request.RouteValues["homeId"]?.ToString(), out var homeId))
        return;

    var resource = context.Request.Path.Value?
        .Split('/', StringSplitOptions.RemoveEmptyEntries)
        .SkipWhile(segment => !segment.Equals("homes", StringComparison.OrdinalIgnoreCase))
        .Skip(2)
        .FirstOrDefault();
    if (string.IsNullOrWhiteSpace(resource))
        return;

    var hub = context.RequestServices.GetRequiredService<IHubContext<HomeHub>>();
    await hub.Clients.Group(HomeHub.GroupName(homeId)).SendAsync(
        "HomeChanged",
        new HomeChangedMessage(homeId, resource, DateTimeOffset.UtcNow));
    if (resource == "meals" && context.Request.Path.Value?.EndsWith("/cook", StringComparison.OrdinalIgnoreCase) == true)
        await hub.Clients.Group(HomeHub.GroupName(homeId)).SendAsync(
            "HomeChanged",
            new HomeChangedMessage(homeId, "products", DateTimeOffset.UtcNow));
    if (resource == "products" && context.Request.Path.Value?.EndsWith("/run-out", StringComparison.OrdinalIgnoreCase) == true)
        await hub.Clients.Group(HomeHub.GroupName(homeId)).SendAsync(
            "HomeChanged",
            new HomeChangedMessage(homeId, "shopping-lists", DateTimeOffset.UtcNow));
});

app.MapPost("/api/auth/register", async (RegisterRequest input, AppDbContext db, IPasswordHasher<User> hasher) =>
{
    if (string.IsNullOrWhiteSpace(input.Name) || input.Name.Trim().Length > 100)
        return Results.BadRequest(new { message = "El nombre debe tener entre 1 y 100 caracteres." });
    if (!MailAddress.TryCreate(input.Email?.Trim(), out _) || input.Email.Trim().Length > 254)
        return Results.BadRequest(new { message = "El correo electrónico no es válido." });
    if (string.IsNullOrEmpty(input.Password) || input.Password.Length is < 10 or > 128)
        return Results.BadRequest(new { message = "La contraseña debe tener entre 10 y 128 caracteres." });
    var email = input.Email.Trim().ToLowerInvariant();
    if (await db.Users.AnyAsync(x => x.Email == email)) return Results.Conflict(new { message = "El correo ya está registrado." });
    var user = new User { Name = input.Name.Trim(), Email = email }; user.PasswordHash = hasher.HashPassword(user, input.Password);
    db.Users.Add(user); await db.SaveChangesAsync(); return Results.Created($"/api/users/{user.Id}", new { user.Id, user.Name, user.Email });
}).RequireRateLimiting("auth");
app.MapPost("/api/auth/login", async (LoginRequest input, AppDbContext db, IPasswordHasher<User> hasher) =>
{
    if (string.IsNullOrWhiteSpace(input.Email) || string.IsNullOrEmpty(input.Password))
        return Results.Unauthorized();
    var user = await db.Users.SingleOrDefaultAsync(x => x.Email == input.Email.Trim().ToLowerInvariant());
    if (user is null || hasher.VerifyHashedPassword(user, user.PasswordHash, input.Password) == PasswordVerificationResult.Failed) return Results.Unauthorized();
    var refreshToken = CreateRefreshToken(user.Id, null, refreshTokenDays);
    db.RefreshTokens.Add(refreshToken.Entity);
    await db.SaveChangesAsync();
    return Results.Ok(CreateAuthResponse(user, refreshToken.RawToken, jwtKey, accessTokenMinutes));
}).RequireRateLimiting("auth");

app.MapPost("/api/auth/refresh", async (RefreshSessionRequest input, AppDbContext db) =>
{
    if (string.IsNullOrWhiteSpace(input.RefreshToken)) return Results.Unauthorized();
    var tokenHash = HashOpaqueToken(input.RefreshToken);
    var current = await db.RefreshTokens.AsNoTracking().Include(x => x.User)
        .SingleOrDefaultAsync(x => x.TokenHash == tokenHash);
    if (current is null) return Results.Unauthorized();

    var now = DateTimeOffset.UtcNow;
    if (current.RevokedAt is not null)
    {
        await db.RefreshTokens.Where(x => x.FamilyId == current.FamilyId && x.RevokedAt == null)
            .ExecuteUpdateAsync(setters => setters.SetProperty(x => x.RevokedAt, now));
        return Results.Unauthorized();
    }
    if (current.ExpiresAt <= now)
    {
        await db.RefreshTokens.Where(x => x.Id == current.Id)
            .ExecuteUpdateAsync(setters => setters.SetProperty(x => x.RevokedAt, now));
        return Results.Unauthorized();
    }

    var replacement = CreateRefreshToken(current.UserId, current.FamilyId, refreshTokenDays);
    await using var transaction = await db.Database.BeginTransactionAsync();
    var rotated = await db.RefreshTokens
        .Where(x => x.Id == current.Id && x.RevokedAt == null && x.ExpiresAt > now)
        .ExecuteUpdateAsync(setters => setters
            .SetProperty(x => x.RevokedAt, now)
            .SetProperty(x => x.ReplacedByTokenHash, replacement.Entity.TokenHash));
    if (rotated != 1)
    {
        await db.RefreshTokens.Where(x => x.FamilyId == current.FamilyId && x.RevokedAt == null)
            .ExecuteUpdateAsync(setters => setters.SetProperty(x => x.RevokedAt, now));
        await transaction.CommitAsync();
        return Results.Unauthorized();
    }

    db.RefreshTokens.Add(replacement.Entity);
    await db.SaveChangesAsync();
    await transaction.CommitAsync();
    return Results.Ok(CreateAuthResponse(current.User, replacement.RawToken, jwtKey, accessTokenMinutes));
}).RequireRateLimiting("auth");

app.MapPost("/api/auth/logout", async (RefreshSessionRequest input, AppDbContext db) =>
{
    if (string.IsNullOrWhiteSpace(input.RefreshToken)) return Results.NoContent();
    var tokenHash = HashOpaqueToken(input.RefreshToken);
    var familyId = await db.RefreshTokens.Where(x => x.TokenHash == tokenHash)
        .Select(x => (Guid?)x.FamilyId).SingleOrDefaultAsync();
    if (familyId is not null)
        await db.RefreshTokens.Where(x => x.FamilyId == familyId && x.RevokedAt == null)
            .ExecuteUpdateAsync(setters => setters.SetProperty(x => x.RevokedAt, DateTimeOffset.UtcNow));
    return Results.NoContent();
}).RequireRateLimiting("auth");

app.MapPost("/api/auth/password-reset/request", async (
    PasswordResetRequest input,
    AppDbContext db,
    IPasswordResetDelivery delivery,
    IWebHostEnvironment environment,
    CancellationToken cancellationToken) =>
{
    const string responseMessage = "Si el correo está registrado, recibirás instrucciones para recuperar la contraseña.";
    var email = input.Email?.Trim().ToLowerInvariant();
    if (string.IsNullOrWhiteSpace(email) || !MailAddress.TryCreate(email, out _))
        return Results.Accepted(value: new { message = responseMessage });
    var user = await db.Users.SingleOrDefaultAsync(x => x.Email == email, cancellationToken);
    if (user is null)
        return Results.Accepted(value: new { message = responseMessage });

    var now = DateTimeOffset.UtcNow;
    await db.PasswordResetTokens.Where(x => x.UserId == user.Id && x.UsedAt == null)
        .ExecuteUpdateAsync(setters => setters.SetProperty(x => x.UsedAt, now), cancellationToken);
    var rawToken = Base64UrlEncoder.Encode(RandomNumberGenerator.GetBytes(32));
    db.PasswordResetTokens.Add(new PasswordResetToken
    {
        UserId = user.Id,
        TokenHash = HashOpaqueToken(rawToken),
        ExpiresAt = now.AddMinutes(passwordResetMinutes)
    });
    await db.SaveChangesAsync(cancellationToken);
    var resetLink = $"homemanager://reset-password?token={Uri.EscapeDataString(rawToken)}";
    await delivery.SendAsync(user.Email, resetLink, cancellationToken);
    return environment.IsDevelopment() || environment.IsEnvironment("Testing")
        ? Results.Accepted(value: new { message = responseMessage, developmentToken = rawToken })
        : Results.Accepted(value: new { message = responseMessage });
}).RequireRateLimiting("auth");

app.MapPost("/api/auth/password-reset/confirm", async (
    PasswordResetConfirmRequest input,
    AppDbContext db,
    IPasswordHasher<User> hasher,
    CancellationToken cancellationToken) =>
{
    if (string.IsNullOrEmpty(input.NewPassword) || input.NewPassword.Length is < 10 or > 128)
        return Results.BadRequest(new { message = "La nueva contraseña debe tener entre 10 y 128 caracteres." });
    if (string.IsNullOrWhiteSpace(input.Token))
        return Results.BadRequest(new { message = "El enlace de recuperación no es válido o ha caducado." });
    var now = DateTimeOffset.UtcNow;
    var tokenHash = HashOpaqueToken(input.Token);
    var resetToken = await db.PasswordResetTokens.AsNoTracking()
        .SingleOrDefaultAsync(x => x.TokenHash == tokenHash, cancellationToken);
    if (resetToken is null || resetToken.UsedAt is not null || resetToken.ExpiresAt <= now)
        return Results.BadRequest(new { message = "El enlace de recuperación no es válido o ha caducado." });

    await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);
    var claimed = await db.PasswordResetTokens
        .Where(x => x.Id == resetToken.Id && x.UsedAt == null && x.ExpiresAt > now)
        .ExecuteUpdateAsync(setters => setters.SetProperty(x => x.UsedAt, now), cancellationToken);
    if (claimed != 1)
        return Results.BadRequest(new { message = "El enlace de recuperación no es válido o ha caducado." });
    var user = await db.Users.SingleAsync(x => x.Id == resetToken.UserId, cancellationToken);
    user.PasswordHash = hasher.HashPassword(user, input.NewPassword);
    user.TokenVersion++;
    await db.PasswordResetTokens.Where(x => x.UserId == user.Id && x.UsedAt == null)
        .ExecuteUpdateAsync(setters => setters.SetProperty(x => x.UsedAt, now), cancellationToken);
    await db.RefreshTokens.Where(x => x.UserId == user.Id && x.RevokedAt == null)
        .ExecuteUpdateAsync(setters => setters.SetProperty(x => x.RevokedAt, now), cancellationToken);
    await db.SaveChangesAsync(cancellationToken);
    await transaction.CommitAsync(cancellationToken);
    return Results.NoContent();
}).RequireRateLimiting("auth");

var secured = app.MapGroup("/api").RequireAuthorization();
secured.MapGet("/account", async (ClaimsPrincipal principal, AppDbContext db) =>
{
    var user = await db.Users.AsNoTracking().SingleAsync(x => x.Id == principal.UserId());
    return Results.Ok(new { user.Id, user.Name, user.Email });
});
secured.MapPut("/account", async (
    UpdateProfileRequest input,
    ClaimsPrincipal principal,
    AppDbContext db,
    IPasswordHasher<User> hasher) =>
{
    if (string.IsNullOrWhiteSpace(input.Name) || input.Name.Trim().Length > 100)
        return Results.BadRequest(new { message = "El nombre debe tener entre 1 y 100 caracteres." });
    if (!MailAddress.TryCreate(input.Email?.Trim(), out _) || input.Email.Trim().Length > 254)
        return Results.BadRequest(new { message = "El correo electrónico no es válido." });
    if (string.IsNullOrEmpty(input.CurrentPassword))
        return Results.BadRequest(new { message = "Introduce tu contraseña actual." });

    var userId = principal.UserId();
    var user = await db.Users.SingleAsync(x => x.Id == userId);
    if (hasher.VerifyHashedPassword(user, user.PasswordHash, input.CurrentPassword) == PasswordVerificationResult.Failed)
        return Results.BadRequest(new { message = "La contraseña no es correcta." });
    var email = input.Email.Trim().ToLowerInvariant();
    if (await db.Users.AnyAsync(x => x.Id != userId && x.Email == email))
        return Results.Conflict(new { message = "El correo ya está registrado." });

    user.Name = input.Name.Trim();
    user.Email = email;
    await db.SaveChangesAsync();
    return Results.Ok(new { user.Id, user.Name, user.Email });
}).RequireRateLimiting("auth");
secured.MapPut("/account/password", async (
    ChangePasswordRequest input,
    ClaimsPrincipal principal,
    AppDbContext db,
    IPasswordHasher<User> hasher) =>
{
    if (string.IsNullOrEmpty(input.NewPassword) || input.NewPassword.Length is < 10 or > 128)
        return Results.BadRequest(new { message = "La nueva contraseña debe tener entre 10 y 128 caracteres." });
    if (string.IsNullOrEmpty(input.CurrentPassword))
        return Results.BadRequest(new { message = "Introduce tu contraseña actual." });

    var user = await db.Users.SingleAsync(x => x.Id == principal.UserId());
    if (hasher.VerifyHashedPassword(user, user.PasswordHash, input.CurrentPassword) == PasswordVerificationResult.Failed)
        return Results.BadRequest(new { message = "La contraseña actual no es correcta." });
    if (hasher.VerifyHashedPassword(user, user.PasswordHash, input.NewPassword) != PasswordVerificationResult.Failed)
        return Results.BadRequest(new { message = "La nueva contraseña debe ser diferente." });

    await using var transaction = await db.Database.BeginTransactionAsync();
    user.PasswordHash = hasher.HashPassword(user, input.NewPassword);
    user.TokenVersion++;
    await db.RefreshTokens.Where(x => x.UserId == user.Id && x.RevokedAt == null)
        .ExecuteUpdateAsync(setters => setters.SetProperty(x => x.RevokedAt, DateTimeOffset.UtcNow));
    await db.SaveChangesAsync();
    await transaction.CommitAsync();
    return Results.NoContent();
}).RequireRateLimiting("auth");
secured.MapDelete("/account", async (
    [FromBody] DeleteAccountRequest input,
    ClaimsPrincipal principal,
    AppDbContext db,
    IPasswordHasher<User> hasher,
    ILoggerFactory loggerFactory,
    CancellationToken cancellationToken) =>
{
    const string requiredConfirmation = "ELIMINAR MI CUENTA";
    if (!string.Equals(input.Confirmation?.Trim(), requiredConfirmation, StringComparison.Ordinal))
        return Results.BadRequest(new { message = $"Escribe {requiredConfirmation} para confirmar." });
    if (string.IsNullOrEmpty(input.Password))
        return Results.BadRequest(new { message = "Introduce tu contraseña actual." });

    var userId = principal.UserId();
    var user = await db.Users.SingleOrDefaultAsync(x => x.Id == userId, cancellationToken);
    if (user is null) return Results.Unauthorized();
    if (hasher.VerifyHashedPassword(user, user.PasswordHash, input.Password) == PasswordVerificationResult.Failed)
        return Results.BadRequest(new { message = "La contraseña no es correcta." });

    var homeIds = await db.HomeMembers.AsNoTracking()
        .Where(x => x.UserId == userId)
        .Select(x => x.HomeId)
        .ToArrayAsync(cancellationToken);
    var soleHomeIds = await db.HomeMembers.AsNoTracking()
        .Where(x => x.UserId == userId && !db.HomeMembers.Any(other => other.HomeId == x.HomeId && other.UserId != userId))
        .Select(x => x.HomeId)
        .ToArrayAsync(cancellationToken);
    var sharedHomeIds = homeIds.Except(soleHomeIds).ToArray();
    var privateDocuments = sharedHomeIds.Length == 0
        ? []
        : await db.Documents.AsNoTracking()
            .Where(x => sharedHomeIds.Contains(x.HomeId) && x.CreatedById == userId && x.IsPrivate)
            .Select(x => new SharedDocument
            {
                Id = x.Id, HomeId = x.HomeId, StoredFileName = x.StoredFileName
            })
            .ToArrayAsync(cancellationToken);

    await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);

    foreach (var homeId in sharedHomeIds.Order())
    {
        await db.Database.ExecuteSqlInterpolatedAsync($"SELECT 1 FROM \"Homes\" WHERE \"Id\" = {homeId} FOR UPDATE", cancellationToken);
        await TaskRecurrence.RemoveMemberAsync(db, homeId, userId, cancellationToken);
        var userWasAdmin = await db.HomeMembers.AnyAsync(
            x => x.HomeId == homeId && x.UserId == userId && x.Role == "Admin", cancellationToken);
        var anotherAdminExists = await db.HomeMembers.AnyAsync(
            x => x.HomeId == homeId && x.UserId != userId && x.Role == "Admin", cancellationToken);
        if (userWasAdmin && !anotherAdminExists)
        {
            var successorId = await db.HomeMembers.AsNoTracking()
                .Where(x => x.HomeId == homeId && x.UserId != userId)
                .OrderBy(x => x.UserId)
                .Select(x => x.UserId)
                .FirstAsync(cancellationToken);
            await db.HomeMembers
                .Where(x => x.HomeId == homeId && x.UserId == successorId)
                .ExecuteUpdateAsync(setters => setters.SetProperty(x => x.Role, "Admin"), cancellationToken);
        }
    }

    await db.PushDevices.Where(x => x.UserId == userId).ExecuteDeleteAsync(cancellationToken);
    await db.Reminders.Where(x => x.UserId == userId).ExecuteDeleteAsync(cancellationToken);
    await db.DocumentPermissions.Where(x => x.UserId == userId).ExecuteDeleteAsync(cancellationToken);
    await db.Tasks.Where(x => x.AssignedUserId == userId)
        .ExecuteUpdateAsync(setters => setters.SetProperty(x => x.AssignedUserId, (Guid?)null), cancellationToken);
    await db.HouseholdIssues.Where(x => x.AssignedUserId == userId)
        .ExecuteUpdateAsync(setters => setters.SetProperty(x => x.AssignedUserId, (Guid?)null), cancellationToken);
    await db.HomeInvitations.Where(x => x.Email == user.Email).ExecuteDeleteAsync(cancellationToken);

    if (privateDocuments.Length > 0)
    {
        var privateDocumentIds = privateDocuments.Select(x => x.Id).ToArray();
        await db.DocumentPermissions.Where(x => privateDocumentIds.Contains(x.DocumentId)).ExecuteDeleteAsync(cancellationToken);
        await db.Documents.Where(x => privateDocumentIds.Contains(x.Id)).ExecuteDeleteAsync(cancellationToken);
    }
    if (soleHomeIds.Length > 0)
        await DeleteHomesDataAsync(db, soleHomeIds, cancellationToken);

    await db.HomeMembers.Where(x => x.UserId == userId).ExecuteDeleteAsync(cancellationToken);
    db.Users.Remove(user);
    await db.SaveChangesAsync(cancellationToken);
    await transaction.CommitAsync(cancellationToken);

    var logger = loggerFactory.CreateLogger("AccountDeletion");
    foreach (var document in privateDocuments)
        TryDeleteFileAndEmptyParent(DocumentPath(documentRoot, document), logger);
    foreach (var homeId in soleHomeIds)
    {
        TryDeleteHomeStorage(attachmentRoot, homeId, logger);
        TryDeleteHomeStorage(documentRoot, homeId, logger);
    }

    logger.LogInformation(
        "Cuenta {UserId} eliminada; {SoleHomes} hogares exclusivos eliminados y {SharedHomes} hogares compartidos conservados.",
        userId, soleHomeIds.Length, sharedHomeIds.Length);
    return Results.NoContent();
});
secured.MapGet("/homes", async (ClaimsPrincipal p, AppDbContext db) => await db.HomeMembers.Where(x => x.UserId == p.UserId()).Select(x => new { x.Home.Id, x.Home.Name, x.Home.TimeZone, x.Role }).ToListAsync());
secured.MapPost("/homes", async (CreateHomeRequest input, ClaimsPrincipal p, AppDbContext db) =>
{
    var home = new Home { Name = input.Name.Trim(), TimeZone = input.TimeZone ?? "Europe/Madrid" }; db.Homes.Add(home); db.HomeMembers.Add(new HomeMember { Home = home, UserId = p.UserId(), Role = "Admin" });
    await db.SaveChangesAsync(); return Results.Created($"/api/homes/{home.Id}", new { home.Id, home.Name, home.TimeZone, Role = "Admin" });
});
secured.MapPost("/homes/{homeId:guid}/invitations", async (Guid homeId, InviteRequest input, ClaimsPrincipal p, AppDbContext db) =>
{
    if (!await db.HomeMembers.AnyAsync(x => x.HomeId == homeId && x.UserId == p.UserId() && x.Role == "Admin")) return Results.Forbid();
    if (!MailAddress.TryCreate(input.Email?.Trim(), out _) || input.Email.Trim().Length > 254)
        return Results.BadRequest(new { message = "El correo electrónico no es válido." });
    var email = input.Email.Trim().ToLowerInvariant();
    if (await db.HomeMembers.AnyAsync(x => x.HomeId == homeId && x.User.Email == email))
        return Results.Conflict(new { message = "La persona ya pertenece al hogar." });
    var existing = await db.HomeInvitations.SingleOrDefaultAsync(
        x => x.HomeId == homeId && x.Email == email && x.AcceptedAt == null && x.ExpiresAt > DateTimeOffset.UtcNow);
    if (existing is not null)
        return Results.Ok(InvitationDto(existing));
    var invite = new HomeInvitation
    {
        HomeId = homeId,
        Email = email,
        Token = Base64UrlEncoder.Encode(RandomNumberGenerator.GetBytes(32)),
        ExpiresAt = DateTimeOffset.UtcNow.AddDays(7)
    };
    db.HomeInvitations.Add(invite);
    await db.SaveChangesAsync();
    return Results.Created($"/api/invitations/{invite.Id}", InvitationDto(invite));
});
secured.MapPost("/invitations/{token}/accept", async (string token, ClaimsPrincipal p, AppDbContext db) =>
{
    var invite = await db.HomeInvitations.SingleOrDefaultAsync(x => x.Token == token && x.AcceptedAt == null && x.ExpiresAt > DateTimeOffset.UtcNow);
    if (invite is null) return Results.NotFound();
    var userId = p.UserId();
    var userEmail = await db.Users.Where(x => x.Id == userId).Select(x => x.Email).SingleAsync();
    if (!string.Equals(userEmail, invite.Email, StringComparison.OrdinalIgnoreCase)) return Results.Forbid();
    if (!await db.HomeMembers.AnyAsync(x => x.HomeId == invite.HomeId && x.UserId == userId))
        db.HomeMembers.Add(new HomeMember { HomeId = invite.HomeId, UserId = userId, Role = "Member" });
    invite.AcceptedAt = DateTimeOffset.UtcNow;
    await db.SaveChangesAsync();
    return Results.Ok(new { invite.HomeId });
});
secured.MapGet("/homes/{homeId:guid}/members", async (Guid homeId, ClaimsPrincipal p, AppDbContext db) =>
{
    var userId = p.UserId();
    if (!await IsMember(db, homeId, userId)) return Results.Forbid();
    return Results.Ok(await db.HomeMembers.Where(x => x.HomeId == homeId).OrderBy(x => x.User.Name).Select(x => new { x.UserId, x.User.Name, x.User.Email, x.Role, IsCurrentUser = x.UserId == userId }).ToListAsync());
});
secured.MapPut("/homes/{homeId:guid}/members/{memberId:guid}/role", async (
    Guid homeId,
    Guid memberId,
    UpdateMemberRoleRequest input,
    ClaimsPrincipal principal,
    AppDbContext db) =>
{
    if (input.Role is not ("Admin" or "Member"))
        return Results.BadRequest(new { message = "El rol debe ser Admin o Member." });
    var requesterId = principal.UserId();
    await using var transaction = await db.Database.BeginTransactionAsync();
    await db.Database.ExecuteSqlInterpolatedAsync($"SELECT 1 FROM \"Homes\" WHERE \"Id\" = {homeId} FOR UPDATE");
    if (!await db.HomeMembers.AnyAsync(x => x.HomeId == homeId && x.UserId == requesterId && x.Role == "Admin"))
        return Results.Forbid();
    var membership = await db.HomeMembers.SingleOrDefaultAsync(x => x.HomeId == homeId && x.UserId == memberId);
    if (membership is null) return Results.NotFound();
    if (membership.Role == "Admin" && input.Role == "Member" &&
        !await db.HomeMembers.AnyAsync(x => x.HomeId == homeId && x.UserId != memberId && x.Role == "Admin"))
        return Results.Conflict(new { message = "El hogar debe conservar al menos una persona administradora." });
    membership.Role = input.Role;
    await db.SaveChangesAsync();
    await transaction.CommitAsync();
    return Results.Ok(new { membership.UserId, membership.Role });
});
secured.MapDelete("/homes/{homeId:guid}/members/{memberId:guid}", async (
    Guid homeId,
    Guid memberId,
    ClaimsPrincipal principal,
    AppDbContext db,
    ILoggerFactory loggerFactory,
    CancellationToken cancellationToken) =>
{
    var requesterId = principal.UserId();
    await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);
    await db.Database.ExecuteSqlInterpolatedAsync($"SELECT 1 FROM \"Homes\" WHERE \"Id\" = {homeId} FOR UPDATE", cancellationToken);
    if (!await db.HomeMembers.AnyAsync(x => x.HomeId == homeId && x.UserId == requesterId && x.Role == "Admin", cancellationToken))
        return Results.Forbid();
    var membership = await db.HomeMembers.SingleOrDefaultAsync(
        x => x.HomeId == homeId && x.UserId == memberId, cancellationToken);
    if (membership is null) return Results.NotFound();
    if (membership.Role == "Admin" &&
        !await db.HomeMembers.AnyAsync(x => x.HomeId == homeId && x.UserId != memberId && x.Role == "Admin", cancellationToken))
        return Results.Conflict(new { message = "El hogar debe conservar al menos una persona administradora." });

    var privateDocuments = await db.Documents.AsNoTracking()
        .Where(x => x.HomeId == homeId && x.CreatedById == memberId && x.IsPrivate)
        .Select(x => new SharedDocument { Id = x.Id, HomeId = x.HomeId, StoredFileName = x.StoredFileName })
        .ToArrayAsync(cancellationToken);
    var privateDocumentIds = privateDocuments.Select(x => x.Id).ToArray();
    if (privateDocumentIds.Length > 0)
    {
        await db.DocumentPermissions.Where(x => privateDocumentIds.Contains(x.DocumentId)).ExecuteDeleteAsync(cancellationToken);
        await db.Documents.Where(x => privateDocumentIds.Contains(x.Id)).ExecuteDeleteAsync(cancellationToken);
    }
    await db.DocumentPermissions.Where(x => x.HomeId == homeId && x.UserId == memberId).ExecuteDeleteAsync(cancellationToken);
    await db.Reminders.Where(x => x.HomeId == homeId && x.UserId == memberId).ExecuteDeleteAsync(cancellationToken);
    await TaskRecurrence.RemoveMemberAsync(db, homeId, memberId, cancellationToken);
    await db.Tasks.Where(x => x.HomeId == homeId && x.AssignedUserId == memberId)
        .ExecuteUpdateAsync(setters => setters.SetProperty(x => x.AssignedUserId, (Guid?)null), cancellationToken);
    await db.HouseholdIssues.Where(x => x.HomeId == homeId && x.AssignedUserId == memberId)
        .ExecuteUpdateAsync(setters => setters.SetProperty(x => x.AssignedUserId, (Guid?)null), cancellationToken);
    db.HomeMembers.Remove(membership);
    await db.SaveChangesAsync(cancellationToken);
    await transaction.CommitAsync(cancellationToken);

    var logger = loggerFactory.CreateLogger("MemberManagement");
    foreach (var document in privateDocuments)
        TryDeleteFileAndEmptyParent(DocumentPath(documentRoot, document), logger);
    return Results.NoContent();
});
secured.MapPost("/devices", async (PushDeviceRequest input, ClaimsPrincipal p, AppDbContext db) =>
{
    var token=input.ExpoPushToken.Trim();var platform=input.Platform.Trim().ToLowerInvariant();
    if((!token.StartsWith("ExpoPushToken[")&&!token.StartsWith("ExponentPushToken["))||!token.EndsWith(']')||token.Length>255)return Results.BadRequest(new{message="El token push de Expo no es válido."});
    if(platform is not ("android" or "ios"))return Results.BadRequest(new{message="La plataforma del dispositivo no es válida."});
    var device=await db.PushDevices.SingleOrDefaultAsync(x=>x.ExpoPushToken==token);
    if(device is null){device=new PushDevice{UserId=p.UserId(),ExpoPushToken=token,Platform=platform};db.PushDevices.Add(device);}else{device.UserId=p.UserId();device.Platform=platform;device.IsActive=true;device.UpdatedAt=DateTimeOffset.UtcNow;}
    await db.SaveChangesAsync();return Results.Ok(new{device.Id,device.Platform,device.IsActive,device.UpdatedAt});
});
secured.MapPost("/devices/deactivate", async (PushDeviceRequest input, ClaimsPrincipal p, AppDbContext db) =>
{
    var device=await db.PushDevices.SingleOrDefaultAsync(x=>x.ExpoPushToken==input.ExpoPushToken&&x.UserId==p.UserId());if(device is null)return Results.NoContent();device.IsActive=false;device.UpdatedAt=DateTimeOffset.UtcNow;await db.SaveChangesAsync();return Results.NoContent();
});
secured.MapGet("/homes/{homeId:guid}/reminders", async (Guid homeId, ClaimsPrincipal p, AppDbContext db) =>
{
    var userId=p.UserId();if(!await IsMember(db,homeId,userId))return Results.Forbid();
    return Results.Ok(await db.Reminders.AsNoTracking().Where(x=>x.HomeId==homeId&&x.UserId==userId&&x.CancelledAt==null).OrderBy(x=>x.ScheduledAt).Select(x=>new{x.Id,x.TargetType,x.TargetId,x.Title,x.ScheduledAt,x.SentAt,x.DeliveryAttempts,x.LastError}).ToListAsync());
});
secured.MapPost("/homes/{homeId:guid}/reminders", async (Guid homeId, CreateReminderRequest input, ClaimsPrincipal p, AppDbContext db) =>
{
    var userId=p.UserId();if(!await IsMember(db,homeId,userId))return Results.Forbid();
    var targetType=input.TargetType.Trim();if(targetType is not ("Task" or "Event"))return Results.BadRequest(new{message="El recordatorio debe pertenecer a una tarea o evento."});
    var scheduledAt=input.ScheduledAt.ToUniversalTime();if(scheduledAt<=DateTimeOffset.UtcNow||scheduledAt>DateTimeOffset.UtcNow.AddYears(1))return Results.BadRequest(new{message="La fecha del recordatorio debe estar en el futuro y dentro del próximo año."});
    if(string.IsNullOrWhiteSpace(input.IdempotencyKey)||input.IdempotencyKey.Length>120)return Results.BadRequest(new{message="La clave de idempotencia no es válida."});
    var existing=await db.Reminders.AsNoTracking().SingleOrDefaultAsync(x=>x.HomeId==homeId&&x.UserId==userId&&x.IdempotencyKey==input.IdempotencyKey);if(existing is not null)return Results.Ok(ReminderDto(existing));
    string? resourceTitle=targetType=="Task"?await db.Tasks.Where(x=>x.Id==input.TargetId&&x.HomeId==homeId&&x.Status!="Completed").Select(x=>x.Title).SingleOrDefaultAsync():await db.Events.Where(x=>x.Id==input.TargetId&&x.HomeId==homeId).Select(x=>x.Title).SingleOrDefaultAsync();
    if(resourceTitle is null)return Results.NotFound();
    var reminder=new Reminder{HomeId=homeId,CreatedById=userId,UserId=userId,TargetType=targetType,TargetId=input.TargetId,Title=$"{(targetType=="Task"?"Tarea":"Evento")}: {resourceTitle}",ScheduledAt=scheduledAt,IdempotencyKey=input.IdempotencyKey};db.Reminders.Add(reminder);await db.SaveChangesAsync();return Results.Created($"/api/homes/{homeId}/reminders/{reminder.Id}",ReminderDto(reminder));
});
secured.MapDelete("/homes/{homeId:guid}/reminders/{reminderId:guid}", async (Guid homeId, Guid reminderId, ClaimsPrincipal p, AppDbContext db) =>
{
    var userId=p.UserId();if(!await IsMember(db,homeId,userId))return Results.Forbid();var reminder=await db.Reminders.SingleOrDefaultAsync(x=>x.Id==reminderId&&x.HomeId==homeId&&x.UserId==userId);if(reminder is null)return Results.NotFound();reminder.CancelledAt=DateTimeOffset.UtcNow;await db.SaveChangesAsync();return Results.NoContent();
});
secured.MapGet("/homes/{homeId:guid}/task-boards", async (Guid homeId, ClaimsPrincipal p, AppDbContext db) =>
{
    if(!await IsMember(db,homeId,p.UserId()))return Results.Forbid();
    return Results.Ok(await db.TaskBoards.AsNoTracking().Where(x=>x.HomeId==homeId).OrderBy(x=>x.Name).Select(x=>new{x.Id,x.Name,x.Description,x.CreatedAt,taskCount=x.Tasks.Count}).ToListAsync());
});
secured.MapPost("/homes/{homeId:guid}/task-boards", async (Guid homeId, CreateTaskBoardRequest input, ClaimsPrincipal p, AppDbContext db) =>
{
    if(!await IsMember(db,homeId,p.UserId()))return Results.Forbid();
    var name=input.Name?.Trim()??"";var description=string.IsNullOrWhiteSpace(input.Description)?null:input.Description.Trim();
    if(name.Length is < 1 or > 80)return Results.BadRequest(new{message="El nombre del tablero debe tener entre 1 y 80 caracteres."});
    if(description?.Length>240)return Results.BadRequest(new{message="La descripción no puede superar 240 caracteres."});
    if(await db.TaskBoards.AnyAsync(x=>x.HomeId==homeId&&x.Name.ToLower()==name.ToLower()))return Results.Conflict(new{message="Ya existe un tablero con ese nombre."});
    var templateCards=TaskBoardTemplateCards(input.Template);if(templateCards is null)return Results.BadRequest(new{message="La plantilla de tablero no es válida."});
    var board=new TaskBoard{HomeId=homeId,CreatedById=p.UserId(),Name=name,Description=description};db.TaskBoards.Add(board);
    foreach(var card in templateCards)
    {
        var task=new TaskItem{HomeId=homeId,BoardId=board.Id,CreatedById=p.UserId(),Title=card.Title,Description=card.Description,Priority="Normal"};
        task.Checklist=card.Checklist.Select((title,index)=>new TaskChecklistItem{Title=title,Position=index}).ToList();db.Tasks.Add(task);
    }
    await db.SaveChangesAsync();
    return Results.Created($"/api/homes/{homeId}/task-boards/{board.Id}",new{board.Id,board.Name,board.Description,board.CreatedAt,taskCount=templateCards.Length});
});
secured.MapDelete("/homes/{homeId:guid}/task-boards/{boardId:guid}", async (Guid homeId, Guid boardId, ClaimsPrincipal p, AppDbContext db) =>
{
    if(!await IsMember(db,homeId,p.UserId()))return Results.Forbid();
    var board=await db.TaskBoards.SingleOrDefaultAsync(x=>x.Id==boardId&&x.HomeId==homeId);if(board is null)return Results.NotFound();
    db.TaskBoards.Remove(board);await db.SaveChangesAsync();return Results.NoContent();
});
secured.MapGet("/homes/{homeId:guid}/tasks", async (Guid homeId, ClaimsPrincipal p, AppDbContext db) =>
{
    if (!await IsMember(db, homeId, p.UserId())) return Results.Forbid();
    return Results.Ok(await db.Tasks.Where(x => x.HomeId == homeId).OrderBy(x => x.DueAt).ThenByDescending(x => x.CreatedAt).Select(x => new { x.Id,x.HomeId,x.BoardId,x.CreatedById,x.CreatedAt,x.Title,x.Description,x.DueAt,x.Priority,x.Status,x.AssignedUserId,x.CompletedAt,x.RepeatEveryDays,x.RotationUserIds,checklist=x.Checklist.OrderBy(i=>i.Position).Select(i=>new{i.Id,i.Title,i.IsCompleted,i.Position}).ToList() }).ToListAsync());
});
secured.MapPost("/homes/{homeId:guid}/tasks", async (Guid homeId, CreateTaskRequest input, ClaimsPrincipal p, AppDbContext db) =>
{
    var rotation = input.RotationUserIds ?? [];
    await using var transaction = rotation.Length > 0 ? await db.Database.BeginTransactionAsync() : null;
    if (transaction is not null)
        await db.Database.ExecuteSqlInterpolatedAsync($"SELECT 1 FROM \"Homes\" WHERE \"Id\" = {homeId} FOR UPDATE");
    if (!await IsMember(db, homeId, p.UserId())) return Results.Forbid();
    if (input.AssignedUserId is not null && !await IsMember(db, homeId, input.AssignedUserId.Value)) return Results.BadRequest(new { message = "La persona asignada no pertenece al hogar." });
    if (rotation.Length > 0 && (input.RepeatEveryDays is null || !await TaskRecurrence.IsValidRotation(db, homeId, rotation)))
        return Results.BadRequest(new { message = "Elige al menos dos personas distintas del hogar para una rutina recurrente." });
    if(input.BoardId is not null&&!await db.TaskBoards.AnyAsync(x=>x.Id==input.BoardId&&x.HomeId==homeId))return Results.BadRequest(new{message="El tablero no pertenece al hogar."});
    var task = new TaskItem { HomeId=homeId, BoardId=input.BoardId, CreatedById=p.UserId(), Title=input.Title.Trim(), Description=input.Description, DueAt=input.DueAt?.ToUniversalTime(), Priority=input.Priority ?? "Normal", AssignedUserId=input.AssignedUserId };
    if (input.RepeatEveryDays is { } interval)
    {
        if (interval is not (1 or 7 or 14) || input.RoutineDate is not { } date ||
            date.Year is < 1900 or > 9900 || input.RoutineTime is not { } time)
            return Results.BadRequest(new { message = "Indica una fecha, una hora y una frecuencia válida para la rutina." });

        var zone = TaskRecurrence.GetZone(await db.Homes.Where(x => x.Id == homeId).Select(x => x.TimeZone).SingleAsync());
        task.RoutineDate = date;
        task.RoutineTime = time;
        task.RepeatEveryDays = interval;
        task.DueAt = TaskRecurrence.ToUtc(date, time, zone);
    }
    task.Checklist = (input.Checklist ?? []).Where(x => !string.IsNullOrWhiteSpace(x)).Select((title,index) => new TaskChecklistItem { Title=title.Trim(), Position=index }).ToList();
    task.RotationUserIds = rotation;
    if (rotation.Length > 0) task.AssignedUserId = rotation[0];
    db.Tasks.Add(task);
    await db.SaveChangesAsync();
    if (transaction is not null) await transaction.CommitAsync();
    return Results.Created($"/api/homes/{homeId}/tasks/{task.Id}",new { task.Id,task.HomeId,task.BoardId,task.Title,task.Description,task.DueAt,task.Priority,task.Status,task.AssignedUserId,task.RepeatEveryDays,task.RotationUserIds,checklist=task.Checklist.Select(i=>new{i.Id,i.Title,i.IsCompleted,i.Position}) });
});
secured.MapPatch("/homes/{homeId:guid}/tasks/{taskId:guid}", async (Guid homeId, Guid taskId, UpdateTaskRequest input, ClaimsPrincipal p, AppDbContext db) =>
{
    await using var transaction = await db.Database.BeginTransactionAsync();
    await db.Database.ExecuteSqlInterpolatedAsync($"SELECT 1 FROM \"Homes\" WHERE \"Id\" = {homeId} FOR UPDATE");
    if (!await IsMember(db, homeId, p.UserId())) return Results.Forbid();
    if (input.AssignedUserId is not null && !await IsMember(db, homeId, input.AssignedUserId.Value)) return Results.BadRequest(new { message = "La persona asignada no pertenece al hogar." });
    if (input.Status is not (null or "Pending" or "InProgress" or "Completed" or "Postponed"))
        return Results.BadRequest(new { message = "Estado de tarea no válido." });
    if (input.PostponeTo is { } requestedDate &&
        (input.Status != "Postponed" || requestedDate.Year is < 1900 or > 9900))
        return Results.BadRequest(new { message = "Fecha de aplazamiento no válida." });

    var task = await db.Tasks.FromSqlInterpolated(
        $"SELECT * FROM \"Tasks\" WHERE \"Id\" = {taskId} AND \"HomeId\" = {homeId} FOR UPDATE"
    ).SingleOrDefaultAsync();
    if (task is null) return Results.NotFound();
    if (input.RotationUserIds is { } rotation)
    {
        if (task.Status == "Completed" || task.RepeatEveryDays is null || input.StopRecurrence || input.Status == "Completed")
            return Results.Conflict(new { message = "Los turnos se configuran en la rutina activa." });
        if (rotation.Length > 0 && !await TaskRecurrence.IsValidRotation(db, homeId, rotation))
            return Results.BadRequest(new { message = "Elige al menos dos personas distintas del hogar." });
        task.RotationUserIds = rotation;
        if (rotation.Length > 0) task.AssignedUserId = rotation[0];
    }
    if (task.Status == "Completed" && (input.Status is not (null or "Completed") || input.StopRecurrence) &&
        await db.Tasks.AnyAsync(x => x.HomeId == homeId && x.PreviousRoutineTaskId == taskId))
        return Results.Conflict(new { message = "Esta rutina ya tiene una próxima tarea. Gestiona la próxima en Hoy." });

    var now = DateTimeOffset.UtcNow;
    var completing = input.Status == "Completed" && task.Status != "Completed";
    var needsNext = completing && task.RepeatEveryDays is not null && !input.StopRecurrence;
    var zone = needsNext || input.PostponeTo is not null
        ? TaskRecurrence.GetZone(await db.Homes.Where(x => x.Id == homeId).Select(x => x.TimeZone).SingleAsync())
        : TimeZoneInfo.Utc;
    if (input.Title is not null) task.Title = input.Title.Trim();
    if (input.Description is not null) task.Description = input.Description;
    if (input.DueAt is { } dueAt) task.DueAt = dueAt.ToUniversalTime();
    if (input.Priority is not null) task.Priority = input.Priority;
    if (input.AssignedUserId is { } assignee && input.RotationUserIds is not { Length: > 0 }) task.AssignedUserId = assignee;
    if (input.StopRecurrence)
    {
        task.RepeatEveryDays = null;
        task.RotationUserIds = [];
    }
    if (input.PostponeTo is { } tomorrow)
    {
        var time = task.DueAt is { } current
            ? TimeOnly.FromDateTime(TimeZoneInfo.ConvertTime(current, zone).DateTime)
            : new TimeOnly(18, 0);
        task.DueAt = TaskRecurrence.ToUtc(tomorrow, time, zone);
    }
    if (input.Status is not null)
    {
        task.Status = input.Status;
        task.CompletedAt = input.Status == "Completed" ? task.CompletedAt ?? now : null;
    }
    if (needsNext)
    {
        await db.Entry(task).Collection(x => x.Checklist).LoadAsync();
        db.Tasks.Add(TaskRecurrence.Next(task, now, zone));
    }
    if (input.Status == "Completed" || input.PostponeTo is not null)
        await db.Reminders.Where(x => x.HomeId == homeId && x.TargetType == "Task" && x.TargetId == taskId &&
            x.SentAt == null && x.CancelledAt == null).ExecuteUpdateAsync(setters => setters.SetProperty(x => x.CancelledAt, now));

    await db.SaveChangesAsync();
    await transaction.CommitAsync();
    return Results.Ok(new { task.Id, task.HomeId, task.BoardId, task.Title, task.Description, task.DueAt,
        task.Priority, task.Status, task.AssignedUserId, task.CompletedAt, task.RepeatEveryDays, task.RotationUserIds });
});
secured.MapPatch("/homes/{homeId:guid}/tasks/{taskId:guid}/board", async (Guid homeId, Guid taskId, AssignTaskBoardRequest input, ClaimsPrincipal p, AppDbContext db) =>
{
    if(!await IsMember(db,homeId,p.UserId()))return Results.Forbid();
    var task=await db.Tasks.SingleOrDefaultAsync(x=>x.Id==taskId&&x.HomeId==homeId);if(task is null)return Results.NotFound();
    if(input.BoardId is not null&&!await db.TaskBoards.AnyAsync(x=>x.Id==input.BoardId&&x.HomeId==homeId))return Results.BadRequest(new{message="El tablero no pertenece al hogar."});
    task.BoardId=input.BoardId;await db.SaveChangesAsync();return Results.Ok(new{task.Id,task.BoardId});
});
secured.MapPost("/homes/{homeId:guid}/tasks/{taskId:guid}/checklist", async (Guid homeId, Guid taskId, AddChecklistItemRequest input, ClaimsPrincipal p, AppDbContext db) =>
{
    if (!await IsMember(db, homeId, p.UserId())) return Results.Forbid(); var task=await db.Tasks.Include(x=>x.Checklist).SingleOrDefaultAsync(x=>x.Id==taskId&&x.HomeId==homeId); if(task is null)return Results.NotFound();
    var item=new TaskChecklistItem{TaskId=taskId,Title=input.Title.Trim(),Position=task.Checklist.Count};db.TaskChecklistItems.Add(item);await db.SaveChangesAsync();return Results.Created($"/api/homes/{homeId}/tasks/{taskId}/checklist/{item.Id}",new{item.Id,item.TaskId,item.Title,item.IsCompleted,item.Position});
});
secured.MapPatch("/homes/{homeId:guid}/tasks/{taskId:guid}/checklist/{itemId:guid}", async (Guid homeId, Guid taskId, Guid itemId, ToggleChecklistItemRequest input, ClaimsPrincipal p, AppDbContext db) =>
{
    if (!await IsMember(db, homeId, p.UserId())) return Results.Forbid();var item=await db.TaskChecklistItems.SingleOrDefaultAsync(x=>x.Id==itemId&&x.TaskId==taskId&&x.Task.HomeId==homeId);if(item is null)return Results.NotFound();item.IsCompleted=input.IsCompleted;await db.SaveChangesAsync();return Results.Ok(item);
});
MapHomeResource<CalendarEvent, CreateEventRequest>(secured, "/homes/{homeId:guid}/events", db => db.Events, (x, i, u) => { x.Title=i.Title; x.StartsAt=i.StartsAt.ToUniversalTime(); x.EndsAt=i.EndsAt?.ToUniversalTime(); x.IsPrivate=i.IsPrivate; x.CreatedById=u; });
secured.MapGet("/homes/{homeId:guid}/meals", async (Guid homeId, ClaimsPrincipal p, AppDbContext db) =>
{
    if(!await IsMember(db,homeId,p.UserId()))return Results.Forbid();
    return Results.Ok(await db.Meals.AsNoTracking().Where(x=>x.HomeId==homeId).OrderBy(x=>x.PlannedFor).ThenBy(x=>x.MealType).Select(x=>new{x.Id,x.Title,x.MealType,x.PlannedFor,x.RecipeId,x.Servings,x.CookedAt,x.CreatedById,x.CreatedAt}).ToListAsync());
});
secured.MapPost("/homes/{homeId:guid}/meals", (Guid homeId, CreateMealRequest input, ClaimsPrincipal p, AppDbContext db) =>
    SaveMeal(db, homeId, p.UserId(), null, input));
secured.MapPatch("/homes/{homeId:guid}/meals/{mealId:guid}", (Guid homeId, Guid mealId, CreateMealRequest input, ClaimsPrincipal p, AppDbContext db) =>
    SaveMeal(db, homeId, p.UserId(), mealId, input));
secured.MapPost("/homes/{homeId:guid}/meals/copy-week", (Guid homeId, CopyMealWeekRequest input, ClaimsPrincipal p, AppDbContext db) =>
    MenuWeek.Copy(db, homeId, p.UserId(), input));
secured.MapGet("/homes/{homeId:guid}/meal-templates", async (Guid homeId, ClaimsPrincipal p, AppDbContext db) =>
    await IsMember(db, homeId, p.UserId()) ? await MealTemplates.List(db, homeId) : Results.Forbid());
secured.MapPost("/homes/{homeId:guid}/meal-templates", async (Guid homeId, SaveMealTemplateRequest input, ClaimsPrincipal p, AppDbContext db) =>
    await IsMember(db, homeId, p.UserId()) ? await MealTemplates.Save(db, homeId, p.UserId(), input) : Results.Forbid());
secured.MapPost("/homes/{homeId:guid}/meals/apply-template", async (Guid homeId, ApplyMealTemplateRequest input, ClaimsPrincipal p, AppDbContext db) =>
    await IsMember(db, homeId, p.UserId()) ? await MealTemplates.Apply(db, homeId, p.UserId(), input) : Results.Forbid());
secured.MapGet("/homes/{homeId:guid}/meals/{mealId:guid}/cooking-preview", async (Guid homeId, Guid mealId, ClaimsPrincipal p, AppDbContext db) =>
    await IsMember(db, homeId, p.UserId()) ? await MealCooking.Preview(db, homeId, mealId, HomeDate) : Results.Forbid());
secured.MapPost("/homes/{homeId:guid}/meals/{mealId:guid}/cook", async (Guid homeId, Guid mealId, CookMealRequest input, ClaimsPrincipal p, AppDbContext db) =>
{
    if (!await IsMember(db, homeId, p.UserId())) return Results.Forbid();
    try { return await MealCooking.Confirm(db, homeId, mealId, p.UserId(), input, HomeDate); }
    catch (Exception exception) when (IsSerializationFailure(exception))
    {
        var cookedAt = await db.Meals.AsNoTracking().Where(meal => meal.HomeId == homeId && meal.Id == mealId)
            .Select(meal => meal.CookedAt).SingleOrDefaultAsync();
        return cookedAt.HasValue ? Results.Ok(new { cookedAt, alreadyCooked = true })
            : Results.Conflict(new { message = "El inventario cambió en otro dispositivo. Vuelve a revisar las cantidades." });
    }
});
secured.MapDelete("/homes/{homeId:guid}/meals/{mealId:guid}", async (Guid homeId, Guid mealId, ClaimsPrincipal p, AppDbContext db) =>
{
    if(!await IsMember(db,homeId,p.UserId()))return Results.Forbid();
    var meal=await db.Meals.SingleOrDefaultAsync(x=>x.Id==mealId&&x.HomeId==homeId);if(meal is null)return Results.NotFound();
    db.Meals.Remove(meal);await db.SaveChangesAsync();return Results.NoContent();
});
secured.MapGet("/homes/{homeId:guid}/products", async (Guid homeId, ClaimsPrincipal p, AppDbContext db) =>
{
    if(!await IsMember(db,homeId,p.UserId()))return Results.Forbid();return Results.Ok(await db.Products.AsNoTracking().Where(x=>x.HomeId==homeId).OrderBy(x=>x.Category).ThenBy(x=>x.Name).Select(x=>new{x.Id,x.HomeId,x.CreatedById,x.CreatedAt,x.Name,x.Category,x.Quantity,x.Unit,x.MinimumQuantity,x.Location,x.Barcode}).ToListAsync());
});
secured.MapPost("/homes/{homeId:guid}/products", async (Guid homeId, CreateProductRequest input, ClaimsPrincipal p, AppDbContext db) =>
{
    var userId=p.UserId();if(!await IsMember(db,homeId,userId))return Results.Forbid();if(string.IsNullOrWhiteSpace(input.Name)||string.IsNullOrWhiteSpace(input.Unit)||input.Quantity<0||input.MinimumQuantity<0)return Results.BadRequest(new{message="Los datos del producto no son válidos."});
    var barcode=NormalizeBarcode(input.Barcode);if(input.Barcode is not null&&barcode is null)return Results.BadRequest(new{message="El código no es válido."});if(barcode is not null&&await db.Products.AnyAsync(x=>x.HomeId==homeId&&x.Barcode==barcode))return Results.Conflict(new{message="Este código ya está asignado a otro producto del hogar."});
    var product=new Product{HomeId=homeId,CreatedById=userId,Name=input.Name.Trim(),Category=NormalizeProductCategory(input.Category,input.Name),Quantity=input.Quantity,Unit=input.Unit.Trim(),MinimumQuantity=input.MinimumQuantity,Location=string.IsNullOrWhiteSpace(input.Location)?null:input.Location.Trim(),Barcode=barcode};db.Products.Add(product);await db.SaveChangesAsync();return Results.Created($"/api/homes/{homeId}/products/{product.Id}",ProductDto(product));
});
secured.MapGet("/homes/{homeId:guid}/products/by-barcode/{barcode}", async (Guid homeId, string barcode, ClaimsPrincipal p, AppDbContext db) =>
{
    if(!await IsMember(db,homeId,p.UserId()))return Results.Forbid();var normalized=NormalizeBarcode(barcode);if(normalized is null)return Results.BadRequest(new{message="El código no es válido."});var product=await db.Products.AsNoTracking().SingleOrDefaultAsync(x=>x.HomeId==homeId&&x.Barcode==normalized);return product is null?Results.NotFound():Results.Ok(ProductDto(product));
});
secured.MapPut("/homes/{homeId:guid}/products/{productId:guid}", async (Guid homeId, Guid productId, UpdateProductDetailsRequest input, ClaimsPrincipal p, AppDbContext db) =>
{
    if (!await IsMember(db, homeId, p.UserId())) return Results.Forbid();
    var name = input.Name?.Trim() ?? "";
    var location = NormalizeOptionalText(input.Location);
    if (name.Length is < 1 or > 120 || location?.Length > 120 || input.MinimumQuantity < 0)
        return Results.BadRequest(new { message = "Revisa el nombre, la ubicación y el stock mínimo." });

    var product = await db.Products.SingleOrDefaultAsync(x => x.Id == productId && x.HomeId == homeId);
    if (product is null) return Results.NotFound();
    product.Name = name;
    product.Location = location;
    product.MinimumQuantity = input.MinimumQuantity;
    product.Category = NormalizeProductCategory(input.Category, name);
    await db.SaveChangesAsync();
    return Results.Ok(ProductDto(product));
});
secured.MapPut("/homes/{homeId:guid}/products/{productId:guid}/category", async (Guid homeId, Guid productId, UpdateProductCategoryRequest input, ClaimsPrincipal p, AppDbContext db) =>
{
    if (!await IsMember(db, homeId, p.UserId())) return Results.Forbid();
    var product = await db.Products.SingleOrDefaultAsync(x => x.HomeId == homeId && x.Id == productId);
    if (product is null) return Results.NotFound();
    product.Category = NormalizeProductCategory(input.Category, product.Name);
    await db.SaveChangesAsync();
    return Results.Ok(ProductDto(product));
});
secured.MapDelete("/homes/{homeId:guid}/products/{productId:guid}", async (Guid homeId, Guid productId, ClaimsPrincipal p, AppDbContext db) =>
{
    if (!await IsMember(db, homeId, p.UserId())) return Results.Forbid();
    await using var transaction = await db.Database.BeginTransactionAsync(System.Data.IsolationLevel.Serializable);
    try
    {
        var product = await db.Products.SingleOrDefaultAsync(x => x.Id == productId && x.HomeId == homeId);
        if (product is null) return Results.NoContent();

        await db.RecipeIngredients.Where(x => x.ProductId == productId && x.Recipe.HomeId == homeId)
            .ExecuteUpdateAsync(setters => setters.SetProperty(x => x.ProductId, (Guid?)null));
        await db.ShoppingListItems.Where(x => x.ProductId == productId && x.ShoppingList.HomeId == homeId)
            .ExecuteUpdateAsync(setters => setters.SetProperty(x => x.ProductId, (Guid?)null));
        db.Products.Remove(product);
        await db.SaveChangesAsync();
        await transaction.CommitAsync();
        return Results.NoContent();
    }
    catch (Exception exception) when (IsSerializationFailure(exception))
    {
        return Results.Conflict(new { message = "El producto cambió en otro dispositivo. Vuelve a intentar borrarlo." });
    }
});
secured.MapPut("/homes/{homeId:guid}/products/{productId:guid}/barcode", async (Guid homeId, Guid productId, AssignBarcodeRequest input, ClaimsPrincipal p, AppDbContext db) =>
{
    if(!await IsMember(db,homeId,p.UserId()))return Results.Forbid();var barcode=NormalizeBarcode(input.Barcode);if(barcode is null)return Results.BadRequest(new{message="El código no es válido."});if(await db.Products.AnyAsync(x=>x.HomeId==homeId&&x.Barcode==barcode&&x.Id!=productId))return Results.Conflict(new{message="Este código ya está asignado a otro producto del hogar."});var product=await db.Products.SingleOrDefaultAsync(x=>x.Id==productId&&x.HomeId==homeId);if(product is null)return Results.NotFound();product.Barcode=barcode;await db.SaveChangesAsync();return Results.Ok(ProductDto(product));
});
secured.MapGet("/homes/{homeId:guid}/recipes", async (Guid homeId, ClaimsPrincipal p, AppDbContext db) =>
{
    if(!await IsMember(db,homeId,p.UserId()))return Results.Forbid();
    return Results.Ok(await db.Recipes.AsNoTracking().Where(x=>x.HomeId==homeId).OrderBy(x=>x.Name).Select(x=>new{x.Id,x.HomeId,x.Name,x.Description,x.Servings,x.PreparationMinutes,x.KilocaloriesPerServing,x.Diet,ingredients=x.Ingredients.OrderBy(i=>i.Name).Select(i=>new{i.Id,i.ProductId,i.Name,i.Quantity,i.Unit}).ToList()}).ToListAsync());
});
secured.MapPost("/homes/{homeId:guid}/recipes/suggestions", async (Guid homeId, RecipeSuggestionsRequest input, ClaimsPrincipal p, AppDbContext db) =>
    await IsMember(db, homeId, p.UserId()) ? await RecipeSuggestions.List(db, homeId, input, HomeDate) : Results.Forbid())
    .WithMetadata(new ReadOnlyOperation());
secured.MapPost("/homes/{homeId:guid}/recipes", async (Guid homeId, CreateRecipeRequest input, ClaimsPrincipal p, AppDbContext db) =>
{
    if(!await IsMember(db,homeId,p.UserId()))return Results.Forbid();
    var validation=ValidateRecipe(input);if(validation is not null)return Results.BadRequest(new{message=validation});
    var productIds=input.Ingredients.Where(x=>x.ProductId is not null).Select(x=>x.ProductId!.Value).Distinct().ToArray();
    if(productIds.Length>0&&await db.Products.CountAsync(x=>x.HomeId==homeId&&productIds.Contains(x.Id))!=productIds.Length)return Results.BadRequest(new{message="Hay ingredientes vinculados a productos de otro hogar."});
    var recipe=new Recipe{HomeId=homeId,CreatedById=p.UserId(),Name=input.Name.Trim(),Description=NormalizeOptionalText(input.Description),Servings=input.Servings,PreparationMinutes=input.PreparationMinutes,KilocaloriesPerServing=input.KilocaloriesPerServing,Diet=NormalizeOptionalText(input.Diet),Ingredients=CreateRecipeIngredients(input)};db.Recipes.Add(recipe);await db.SaveChangesAsync();return Results.Created($"/api/homes/{homeId}/recipes/{recipe.Id}",RecipeDto(recipe));
});
secured.MapPatch("/homes/{homeId:guid}/recipes/{recipeId:guid}", async (Guid homeId, Guid recipeId, CreateRecipeRequest input, ClaimsPrincipal p, AppDbContext db) =>
{
    if(!await IsMember(db,homeId,p.UserId()))return Results.Forbid();
    var recipe=await db.Recipes.Include(x=>x.Ingredients).SingleOrDefaultAsync(x=>x.Id==recipeId&&x.HomeId==homeId);if(recipe is null)return Results.NotFound();
    var validation=ValidateRecipe(input);if(validation is not null)return Results.BadRequest(new{message=validation});
    var productIds=input.Ingredients.Where(x=>x.ProductId is not null).Select(x=>x.ProductId!.Value).Distinct().ToArray();
    if(productIds.Length>0&&await db.Products.CountAsync(x=>x.HomeId==homeId&&productIds.Contains(x.Id))!=productIds.Length)return Results.BadRequest(new{message="Hay ingredientes vinculados a productos de otro hogar."});
    recipe.Name=input.Name.Trim();recipe.Description=NormalizeOptionalText(input.Description);recipe.Servings=input.Servings;recipe.PreparationMinutes=input.PreparationMinutes;
    if (input.Diet is not null) recipe.Diet = NormalizeOptionalText(input.Diet);
    if (input.KilocaloriesPerServing is not null || input.Diet is not null) recipe.KilocaloriesPerServing = input.KilocaloriesPerServing;
    var previousIngredients=recipe.Ingredients.ToArray();recipe.Ingredients.Clear();db.RecipeIngredients.RemoveRange(previousIngredients);
    var replacementIngredients=CreateRecipeIngredients(input);foreach(var ingredient in replacementIngredients)ingredient.RecipeId=recipe.Id;db.RecipeIngredients.AddRange(replacementIngredients);
    await db.SaveChangesAsync();recipe.Ingredients=replacementIngredients;return Results.Ok(RecipeDto(recipe));
});
secured.MapDelete("/homes/{homeId:guid}/recipes/{recipeId:guid}", async (Guid homeId, Guid recipeId, ClaimsPrincipal p, AppDbContext db) =>
{
    if(!await IsMember(db,homeId,p.UserId()))return Results.Forbid();
    await using var transaction=await db.Database.BeginTransactionAsync();
    await db.Database.ExecuteSqlInterpolatedAsync($"SELECT 1 FROM \"Homes\" WHERE \"Id\" = {homeId} FOR UPDATE");
    var recipe=await db.Recipes.SingleOrDefaultAsync(x=>x.Id==recipeId&&x.HomeId==homeId);if(recipe is null)return Results.NotFound();
    await db.Meals.Where(x=>x.HomeId==homeId&&x.RecipeId==recipeId).ExecuteUpdateAsync(setters=>setters.SetProperty(x=>x.RecipeId,(Guid?)null));
    db.Recipes.Remove(recipe);await db.SaveChangesAsync();await transaction.CommitAsync();return Results.NoContent();
});
secured.MapPost("/homes/{homeId:guid}/recipes/{recipeId:guid}/shopping-list", (Guid homeId, Guid recipeId, ClaimsPrincipal p, AppDbContext db) =>
    PrepareMenuShopping(db, homeId, p.UserId(), async () =>
    {
        var recipe = await db.Recipes.AsNoTracking().Include(x => x.Ingredients)
            .SingleOrDefaultAsync(x => x.Id == recipeId && x.HomeId == homeId);
        return recipe?.Ingredients;
    }));
secured.MapPost("/homes/{homeId:guid}/shopping-lists/from-menu-week", async (Guid homeId, DateOnly weekStart, ClaimsPrincipal p, AppDbContext db) =>
{
    if (weekStart.DayOfWeek != DayOfWeek.Monday || weekStart.DayNumber > DateOnly.MaxValue.DayNumber - 6)
        return Results.BadRequest(new { message = "Indica el lunes de una semana válida." });

    var weekEnd = weekStart.AddDays(6);
    return await PrepareMenuShopping(db, homeId, p.UserId(), async () =>
        await (from meal in db.Meals
         where meal.HomeId == homeId && meal.PlannedFor >= weekStart && meal.PlannedFor <= weekEnd && meal.CookedAt == null
         join recipe in db.Recipes.Where(x => x.HomeId == homeId) on meal.RecipeId equals (Guid?)recipe.Id
         from ingredient in recipe.Ingredients
         select new RecipeIngredient
         {
             Name = ingredient.Name, Unit = ingredient.Unit, ProductId = ingredient.ProductId,
             Quantity = ingredient.Quantity * (meal.Servings ?? recipe.Servings) / (recipe.Servings > 0 ? recipe.Servings : 1)
         }).AsNoTracking().ToListAsync());
});
secured.MapGet("/homes/{homeId:guid}/shopping-lists/menu-week-preview", (Guid homeId, DateOnly weekStart, ClaimsPrincipal p, AppDbContext db) =>
    MenuWeek.Preview(db, homeId, p.UserId(), weekStart));
secured.MapPost("/homes/{homeId:guid}/shopping-lists/menu-week-draft", (Guid homeId, SaveMenuWeekDraftRequest input, ClaimsPrincipal p, AppDbContext db) =>
    MenuWeek.SaveDraft(db, homeId, p.UserId(), input));
secured.MapGet("/homes/{homeId:guid}/products/{productId:guid}/run-out-preview", async (Guid homeId, Guid productId, ClaimsPrincipal p, AppDbContext db) =>
    await IsMember(db, homeId, p.UserId()) ? await StockRunOut.Preview(db, homeId, productId) : Results.Forbid());
secured.MapPost("/homes/{homeId:guid}/products/{productId:guid}/run-out", async (Guid homeId, Guid productId, RunOutRequest input, ClaimsPrincipal p, AppDbContext db) =>
{
    if (!await IsMember(db, homeId, p.UserId())) return Results.Forbid();
    try { return await StockRunOut.Confirm(db, homeId, productId, p.UserId(), input); }
    catch (Exception exception) when (IsSerializationFailure(exception) ||
        exception.InnerException is PostgresException { SqlState: PostgresErrorCodes.UniqueViolation, ConstraintName: "IX_InventoryMovements_HomeId_IdempotencyKey" })
    {
        return await StockRunOut.WasProcessed(db, homeId, productId, input.IdempotencyKey)
            ? StockRunOut.AlreadyProcessed() : StockRunOut.ReviewAgain();
    }
});
secured.MapPost("/homes/{homeId:guid}/products/{productId:guid}/movements", async (Guid homeId, Guid productId, InventoryMovementRequest input, ClaimsPrincipal p, AppDbContext db) =>
{
    if(!await IsMember(db,homeId,p.UserId()))return Results.Forbid();
    var existing=await db.InventoryMovements.SingleOrDefaultAsync(x=>x.HomeId==homeId&&x.IdempotencyKey==input.IdempotencyKey);if(existing is not null)return Results.Ok(existing);
    await using var transaction=await db.Database.BeginTransactionAsync(System.Data.IsolationLevel.Serializable);
    try
    {
        var product=await db.Products.SingleOrDefaultAsync(x=>x.Id==productId&&x.HomeId==homeId);if(product is null)return Results.NotFound();
        var result=product.Quantity+input.QuantityDelta;if(result<0)return Results.BadRequest(new{message="El movimiento dejaría el stock en negativo."});
        if (input.QuantityDelta < 0)
        {
            var batches = await db.InventoryBatches
                .Where(x => x.HomeId == homeId && x.ProductId == productId && x.Quantity > 0)
                .OrderBy(x => x.ExpiresOn).ThenBy(x => x.CreatedAt).ThenBy(x => x.Id).ToListAsync();
            var stockOutsideBatches = Math.Max(0, product.Quantity - batches.Sum(x => x.Quantity));
            var fromBatches = -input.QuantityDelta - stockOutsideBatches;
            if (fromBatches > 0 && !input.UseBatches)
                return Results.BadRequest(new { message = "Parte de esta cantidad está en lotes. Selecciona el lote para registrar la retirada." });
            foreach (var batch in batches)
            {
                if (fromBatches <= 0) break;
                var deduction = Math.Min(batch.Quantity, fromBatches);
                batch.Quantity -= deduction;
                fromBatches -= deduction;
            }
        }
        product.Quantity=result;var movement=new InventoryMovement{HomeId=homeId,CreatedById=p.UserId(),ProductId=productId,QuantityDelta=input.QuantityDelta,ResultingQuantity=result,Reason=input.Reason,IdempotencyKey=input.IdempotencyKey};
        db.InventoryMovements.Add(movement);await db.SaveChangesAsync();await transaction.CommitAsync();
        return Results.Created($"/api/homes/{homeId}/products/{productId}/movements/{movement.Id}",movement);
    }
    catch(Exception exception) when(IsSerializationFailure(exception))
    {
        await transaction.RollbackAsync();
        return Results.Conflict(new{message="El inventario cambió al mismo tiempo en otro dispositivo. Actualiza y vuelve a intentarlo."});
    }
});
secured.MapGet("/homes/{homeId:guid}/products/{productId:guid}/batches", async (Guid homeId, Guid productId, ClaimsPrincipal p, AppDbContext db) =>
{
    if(!await IsMember(db,homeId,p.UserId()))return Results.Forbid();
    if(!await db.Products.AnyAsync(x=>x.Id==productId&&x.HomeId==homeId))return Results.NotFound();
    return Results.Ok(await db.InventoryBatches.AsNoTracking().Where(x=>x.HomeId==homeId&&x.ProductId==productId&&x.Quantity>0).OrderBy(x=>x.ExpiresOn).Select(x=>new{x.Id,x.ProductId,x.Quantity,x.ExpiresOn,x.LotCode,x.Location,x.CreatedAt}).ToListAsync());
});
secured.MapPost("/homes/{homeId:guid}/products/{productId:guid}/batches", async (Guid homeId, Guid productId, CreateInventoryBatchRequest input, ClaimsPrincipal p, AppDbContext db) =>
{
    var userId=p.UserId();if(!await IsMember(db,homeId,userId))return Results.Forbid();
    if(input.Quantity<=0)return Results.BadRequest(new{message="La cantidad del lote debe ser mayor que cero."});
    if(string.IsNullOrWhiteSpace(input.IdempotencyKey)||input.IdempotencyKey.Length>120)return Results.BadRequest(new{message="La clave de idempotencia no es válida."});
    var existing=await db.InventoryBatches.AsNoTracking().SingleOrDefaultAsync(x=>x.HomeId==homeId&&x.IdempotencyKey==input.IdempotencyKey);
    if(existing is not null)return Results.Ok(new{existing.Id,existing.ProductId,existing.Quantity,existing.ExpiresOn,existing.LotCode,existing.Location,existing.CreatedAt});
    await using var transaction=await db.Database.BeginTransactionAsync(System.Data.IsolationLevel.Serializable);
    var product=await db.Products.SingleOrDefaultAsync(x=>x.Id==productId&&x.HomeId==homeId);if(product is null)return Results.NotFound();
    var batch=new InventoryBatch{HomeId=homeId,CreatedById=userId,ProductId=productId,Quantity=input.Quantity,ExpiresOn=input.ExpiresOn,LotCode=string.IsNullOrWhiteSpace(input.LotCode)?null:input.LotCode.Trim(),Location=string.IsNullOrWhiteSpace(input.Location)?product.Location:input.Location.Trim(),IdempotencyKey=input.IdempotencyKey};
    product.Quantity+=input.Quantity;db.InventoryBatches.Add(batch);db.InventoryMovements.Add(new InventoryMovement{HomeId=homeId,CreatedById=userId,ProductId=productId,QuantityDelta=input.Quantity,ResultingQuantity=product.Quantity,Reason="BatchReceipt",IdempotencyKey=$"batch:{batch.IdempotencyKey}"});
    await db.SaveChangesAsync();await transaction.CommitAsync();
    return Results.Created($"/api/homes/{homeId}/products/{productId}/batches/{batch.Id}",new{batch.Id,batch.ProductId,batch.Quantity,batch.ExpiresOn,batch.LotCode,batch.Location,batch.CreatedAt});
});
secured.MapPost("/homes/{homeId:guid}/products/{productId:guid}/batches/{batchId:guid}/consume", async (Guid homeId, Guid productId, Guid batchId, ConsumeInventoryBatchRequest input, ClaimsPrincipal p, AppDbContext db) =>
{
    var userId=p.UserId();if(!await IsMember(db,homeId,userId))return Results.Forbid();
    if(input.Quantity<=0)return Results.BadRequest(new{message="La cantidad consumida debe ser mayor que cero."});
    if(string.IsNullOrWhiteSpace(input.IdempotencyKey)||input.IdempotencyKey.Length>120)return Results.BadRequest(new{message="La clave de idempotencia no es válida."});
    var movementKey=$"batch-consume:{batchId}:{input.IdempotencyKey}";
    if(await db.InventoryMovements.AnyAsync(x=>x.HomeId==homeId&&x.IdempotencyKey==movementKey)){var repeated=await db.InventoryBatches.AsNoTracking().SingleOrDefaultAsync(x=>x.Id==batchId&&x.ProductId==productId&&x.HomeId==homeId);return repeated is null?Results.NotFound():Results.Ok(new{repeated.Id,repeated.ProductId,repeated.Quantity,repeated.ExpiresOn,repeated.LotCode,repeated.Location,repeated.CreatedAt});}
    await using var transaction=await db.Database.BeginTransactionAsync(System.Data.IsolationLevel.Serializable);
    var batch=await db.InventoryBatches.SingleOrDefaultAsync(x=>x.Id==batchId&&x.ProductId==productId&&x.HomeId==homeId);if(batch is null)return Results.NotFound();
    var product=await db.Products.SingleAsync(x=>x.Id==productId&&x.HomeId==homeId);
    if(input.Quantity>batch.Quantity)return Results.BadRequest(new{message="No se puede consumir más cantidad de la disponible en el lote."});
    if(input.Quantity>product.Quantity)return Results.BadRequest(new{message="El consumo dejaría el stock total en negativo."});
    batch.Quantity-=input.Quantity;product.Quantity-=input.Quantity;db.InventoryMovements.Add(new InventoryMovement{HomeId=homeId,CreatedById=userId,ProductId=productId,QuantityDelta=-input.Quantity,ResultingQuantity=product.Quantity,Reason="BatchConsumption",IdempotencyKey=movementKey});
    await db.SaveChangesAsync();await transaction.CommitAsync();return Results.Ok(new{batch.Id,batch.ProductId,batch.Quantity,batch.ExpiresOn,batch.LotCode,batch.Location,batch.CreatedAt});
});
secured.MapGet("/homes/{homeId:guid}/alerts", async (Guid homeId, int? days, ClaimsPrincipal p, AppDbContext db) =>
{
    if(!await IsMember(db,homeId,p.UserId()))return Results.Forbid();
    var homeTimeZone=await db.Homes.Where(x=>x.Id==homeId).Select(x=>x.TimeZone).SingleAsync();
    var today=HomeDate(homeTimeZone);var thresholdDays=Math.Clamp(days??14,1,90);var limit=today.AddDays(thresholdDays);
    var lowStock=await db.Products.AsNoTracking().Where(x=>x.HomeId==homeId&&x.Quantity<=x.MinimumQuantity).OrderBy(x=>x.Name).Select(x=>new{x.Id,x.Name,x.Quantity,x.Unit,x.MinimumQuantity,x.Location}).ToListAsync();
    var expiring=await db.InventoryBatches.AsNoTracking().Where(x=>x.HomeId==homeId&&x.Quantity>0&&x.ExpiresOn<=limit).OrderBy(x=>x.ExpiresOn).Select(x=>new{x.Id,x.ProductId,productName=x.Product.Name,unit=x.Product.Unit,x.Quantity,x.ExpiresOn,x.LotCode,x.Location}).ToListAsync();
    return Results.Ok(new{generatedFor=today,thresholdDays,lowStock,expiring=expiring.Select(x=>new{x.Id,x.ProductId,x.productName,x.unit,x.Quantity,x.ExpiresOn,x.LotCode,x.Location,daysRemaining=x.ExpiresOn.DayNumber-today.DayNumber})});
});
secured.MapGet("/homes/{homeId:guid}/shopping-lists", async (Guid homeId, ClaimsPrincipal p, AppDbContext db) => { if(!await IsMember(db,homeId,p.UserId()))return Results.Forbid();return Results.Ok(await db.ShoppingLists.Where(x=>x.HomeId==homeId).OrderByDescending(x=>x.CreatedAt).Select(x=>new{x.Id,x.HomeId,x.Name,x.CreatedAt,items=x.Items.Select(i=>new{i.Id,i.ProductId,i.Name,i.Category,i.Quantity,i.Unit,i.IsPurchased,i.IsReceived,i.AddedById,i.ActualPrice}).ToList()}).ToListAsync()); });
secured.MapPost("/homes/{homeId:guid}/shopping-lists/receipt-scan", async (Guid homeId, HttpRequest request,
    ClaimsPrincipal p, AppDbContext db, IConfiguration configuration, ILoggerFactory loggerFactory, CancellationToken cancellationToken) =>
{
    if (!await IsMember(db, homeId, p.UserId())) return Results.Forbid();
    if (!request.HasFormContentType) return Results.BadRequest(new { message = "Adjunta la foto del ticket." });
    var form = await request.ReadFormAsync(cancellationToken);
    if (form.Files.Count != 1 || form.Files.GetFile("file") is not { } photo)
        return Results.BadRequest(new { message = "Adjunta una sola foto del ticket." });
    return await ReceiptOcr.Read(photo, configuration, loggerFactory.CreateLogger("ReceiptOcr"), cancellationToken);
}).WithMetadata(new ReadOnlyOperation(), new RequestSizeLimitAttribute(ReceiptOcr.MaxBytes + 65_536));
secured.MapPost("/homes/{homeId:guid}/shopping-lists/receipt-imports", async (Guid homeId, ConfirmReceiptImportRequest input,
    ClaimsPrincipal p, AppDbContext db) =>
{
    var userId = p.UserId();
    if (!await IsMember(db, homeId, userId)) return Results.Forbid();
    try
    {
        return await ReceiptImports.Confirm(db, homeId, userId, input,
            (item, key) => ReceiveShoppingItem(db, homeId, userId, item, "ReceiptImport", key, allowCompatibleUnits: true));
    }
    catch (Exception exception) when (IsSerializationFailure(exception) ||
        exception.InnerException is PostgresException { SqlState: PostgresErrorCodes.UniqueViolation, ConstraintName: "IX_ShoppingReceiptImports_HomeId_CreationKey" })
    {
        var prior = await ReceiptImports.Find(db, homeId, input.CreationKey?.Trim());
        return prior is not null ? ReceiptImports.Result(prior) :
            Results.Conflict(new { message = "El inventario cambió en otro dispositivo. Vuelve a confirmar el ticket." });
    }
});
secured.MapPost("/homes/{homeId:guid}/shopping-lists", async (Guid homeId, CreateShoppingListRequest input, ClaimsPrincipal p, AppDbContext db) => { if(!await IsMember(db,homeId,p.UserId()))return Results.Forbid();var list=new ShoppingList{HomeId=homeId,CreatedById=p.UserId(),Name=input.Name.Trim()};db.ShoppingLists.Add(list);await db.SaveChangesAsync();return Results.Created($"/api/homes/{homeId}/shopping-lists/{list.Id}",list); });
secured.MapPost("/homes/{homeId:guid}/shopping-lists/batch", async (Guid homeId, ShoppingBatchRequest input, ClaimsPrincipal p, AppDbContext db) =>
{
    var userId = p.UserId();
    if (!await IsMember(db, homeId, userId)) return Results.Forbid();
    var name = input.Name?.Trim() ?? "";
    var key = input.IdempotencyKey?.Trim() ?? "";
    if (name.Length is < 1 or > 120 || key.Length is < 1 or > 100)
        return Results.BadRequest(new { message = "Indica un nombre válido para la lista." });
    if (input.Items is not { Length: > 0 and <= 1000 } ||
        input.Items.Any(row => row is null || row.Quantity is <= 0 or > 100_000) ||
        input.Items.Select(row => row.Id).Distinct().Count() != input.Items.Length)
        return Results.BadRequest(new { message = "Selecciona productos distintos con cantidades mayores que cero." });

    await using var transaction = await db.Database.BeginTransactionAsync();
    // Serializes repeated submissions for a household without exposing data across homes.
    await db.Database.ExecuteSqlInterpolatedAsync($"SELECT 1 FROM \"Homes\" WHERE \"Id\" = {homeId} FOR UPDATE");
    var existing = await db.ShoppingLists.AsNoTracking().Where(list => list.HomeId == homeId && list.CreationKey == key)
        .Select(list => new { list.Id, list.Name }).SingleOrDefaultAsync();
    if (existing is not null) return Results.Ok(existing);

    var ids = input.Items.Select(row => row.Id).ToArray();
    Dictionary<Guid, ShoppingBatchProduct> products;
    if (input.SourceListId is { } sourceId)
    {
        if (!await db.ShoppingLists.AnyAsync(list => list.HomeId == homeId && list.Id == sourceId))
            return Results.NotFound(new { message = "No se encontró la lista anterior." });
        products = await db.ShoppingListItems.AsNoTracking()
            .Where(item => item.ShoppingList.HomeId == homeId && item.ShoppingListId == sourceId && ids.Contains(item.Id))
            .Select(item => new ShoppingBatchProduct(item.Id, item.ProductId, item.Name, item.Unit, item.Category))
            .ToDictionaryAsync(item => item.Id);
    }
    else
    {
        products = await db.Products.AsNoTracking().Where(product => product.HomeId == homeId && ids.Contains(product.Id))
            .Select(product => new ShoppingBatchProduct(product.Id, product.Id, product.Name, product.Unit, product.Category))
            .ToDictionaryAsync(product => product.Id);
    }
    if (products.Count != ids.Length)
        return Results.Conflict(new { message = "Los productos cambiaron. Abre otra vez el borrador para revisarlo." });

    var list = new ShoppingList
    {
        HomeId = homeId,
        Name = name,
        CreatedById = userId,
        CreationKey = key,
        Items = input.Items.Select(row =>
        {
            var product = products[row.Id];
            return new ShoppingListItem
            {
                Name = product.Name, Unit = product.Unit, Category = product.Category, Quantity = row.Quantity,
                ProductId = product.ProductId, AddedById = userId,
            };
        }).ToList(),
    };
    db.ShoppingLists.Add(list);
    await db.SaveChangesAsync();
    await transaction.CommitAsync();
    return Results.Created($"/api/homes/{homeId}/shopping-lists/{list.Id}", new { list.Id, list.Name });
});
secured.MapDelete("/homes/{homeId:guid}/shopping-lists/{listId:guid}", async (Guid homeId, Guid listId, ClaimsPrincipal p, AppDbContext db) =>
{
    if(!await IsMember(db,homeId,p.UserId()))return Results.Forbid();
    var list=await db.ShoppingLists.Include(x=>x.Items).SingleOrDefaultAsync(x=>x.Id==listId&&x.HomeId==homeId);if(list is null)return Results.NotFound();
    var itemIds=list.Items.Select(x=>x.Id).ToArray();
    var entries=await db.BudgetEntries.Where(x=>x.HomeId==homeId&&x.ShoppingListItemId!=null&&itemIds.Contains(x.ShoppingListItemId.Value)).ToListAsync();
    var receivedIds=list.Items.Where(x=>x.IsReceived).Select(x=>x.Id).ToHashSet();
    foreach(var entry in entries)
    {
        if(entry.ShoppingListItemId is Guid itemId&&receivedIds.Contains(itemId))entry.ShoppingListItemId=null;
        else db.BudgetEntries.Remove(entry);
    }
    db.ShoppingLists.Remove(list);await db.SaveChangesAsync();return Results.NoContent();
});
secured.MapPost("/homes/{homeId:guid}/shopping-lists/{listId:guid}/items", async (Guid homeId, Guid listId, CreateShoppingItemRequest input, ClaimsPrincipal p, AppDbContext db) =>
{
    if(!await IsMember(db,homeId,p.UserId()))return Results.Forbid();
    var name=input.Name?.Trim()??"";var unit=input.Unit?.Trim()??"";
    if(string.IsNullOrWhiteSpace(name)||name.Length>120)return Results.BadRequest(new{message="El nombre del producto es obligatorio."});
    if(input.Quantity<=0||input.Quantity>100_000)return Results.BadRequest(new{message="La cantidad debe ser mayor que cero."});
    if(string.IsNullOrWhiteSpace(unit)||unit.Length>30)return Results.BadRequest(new{message="La unidad no es válida."});
    if(!await db.ShoppingLists.AnyAsync(x=>x.Id==listId&&x.HomeId==homeId))return Results.NotFound();
    if(input.ProductId is not null&&!await db.Products.AnyAsync(x=>x.Id==input.ProductId&&x.HomeId==homeId))return Results.BadRequest(new{message="El producto no pertenece al hogar."});
    var item=new ShoppingListItem{ShoppingListId=listId,ProductId=input.ProductId,Name=name,Category=input.Category is not null ? NormalizeProductCategory(input.Category, name) : null,Quantity=input.Quantity,Unit=unit,AddedById=p.UserId()};db.ShoppingListItems.Add(item);await db.SaveChangesAsync();
    return Results.Created($"/api/homes/{homeId}/shopping-lists/{listId}/items/{item.Id}",new{item.Id,item.ShoppingListId,item.ProductId,item.Name,item.Category,item.Quantity,item.Unit,item.IsPurchased,item.IsReceived,item.AddedById,item.ActualPrice});
});
secured.MapDelete("/homes/{homeId:guid}/shopping-lists/{listId:guid}/items/{itemId:guid}", async (Guid homeId, Guid listId, Guid itemId, ClaimsPrincipal p, AppDbContext db) =>
{
    if(!await IsMember(db,homeId,p.UserId()))return Results.Forbid();
    var item=await db.ShoppingListItems.SingleOrDefaultAsync(x=>x.Id==itemId&&x.ShoppingListId==listId&&x.ShoppingList.HomeId==homeId);
    if(item is null)return Results.NotFound();
    if(item.IsReceived)return Results.BadRequest(new{message="El producto ya entró en inventario y se conserva como historial de compra."});
    var linkedEntry=await db.BudgetEntries.SingleOrDefaultAsync(x=>x.HomeId==homeId&&x.ShoppingListItemId==itemId);
    if(linkedEntry is not null)db.BudgetEntries.Remove(linkedEntry);
    db.ShoppingListItems.Remove(item);await db.SaveChangesAsync();return Results.NoContent();
});
secured.MapPatch("/homes/{homeId:guid}/shopping-lists/{listId:guid}/items/{itemId:guid}", async (Guid homeId, Guid listId, Guid itemId, UpdateShoppingItemRequest input, ClaimsPrincipal p, AppDbContext db) =>
{
    var userId=p.UserId();if(!await IsMember(db,homeId,userId))return Results.Forbid();
    if(input.ActualPrice<0)return Results.BadRequest(new{message="El precio no puede ser negativo."});
    if(input.Name is not null&&(string.IsNullOrWhiteSpace(input.Name)||input.Name.Trim().Length>120))return Results.BadRequest(new{message="El nombre del producto es obligatorio."});
    if(input.Quantity is not null&&(input.Quantity<=0||input.Quantity>100_000))return Results.BadRequest(new{message="La cantidad debe ser mayor que cero."});
    if(input.Unit is not null&&(string.IsNullOrWhiteSpace(input.Unit)||input.Unit.Trim().Length>30))return Results.BadRequest(new{message="La unidad no es válida."});
    string? category=string.IsNullOrWhiteSpace(input.BudgetCategory)?null:input.BudgetCategory.Trim();
    if(category?.Length>80)return Results.BadRequest(new{message="La categoría no puede superar 80 caracteres."});
    await using var transaction=await db.Database.BeginTransactionAsync(System.Data.IsolationLevel.Serializable);
    var item=await db.ShoppingListItems.Include(x=>x.ShoppingList).SingleOrDefaultAsync(x=>x.Id==itemId&&x.ShoppingListId==listId&&x.ShoppingList.HomeId==homeId);
    if(item is null)return Results.NotFound();
    var editsDetails=input.Name is not null||input.Quantity is not null||input.Unit is not null;
    if(item.IsReceived&&editsDetails)return Results.BadRequest(new{message="El producto ya entró en el inventario y se conserva como historial de compra."});
    if(item.IsReceived&&!input.IsPurchased)return Results.BadRequest(new{message="El producto ya entró en el inventario y no puede desmarcarse como comprado."});
    if(input.Name is not null)
    {
        var name=input.Name.Trim();
        if(!string.Equals(item.Name,name,StringComparison.OrdinalIgnoreCase))
        {
            item.ProductId=null;
            item.Category=null;
        }
        item.Name=name;
    }
    if(input.Quantity is not null)item.Quantity=input.Quantity.Value;
    if(input.Unit is not null)
    {
        var unit=input.Unit.Trim();if(!string.Equals(item.Unit,unit,StringComparison.OrdinalIgnoreCase))item.ProductId=null;item.Unit=unit;
    }
    var linkedEntry=await db.BudgetEntries.SingleOrDefaultAsync(x=>x.HomeId==homeId&&x.ShoppingListItemId==itemId);
    item.IsPurchased=input.IsPurchased;
    item.ActualPrice=input.IsPurchased?(input.ActualPrice??item.ActualPrice):null;
    if(item.IsPurchased&&item.ActualPrice>0)
    {
        if(linkedEntry is null)
        {
            var homeTimeZone=await db.Homes.Where(x=>x.Id==homeId).Select(x=>x.TimeZone).SingleAsync();
            linkedEntry=new BudgetEntry{HomeId=homeId,CreatedById=userId,Type="Expense",Category=category??"Alimentación y supermercado",Description=$"{item.ShoppingList.Name}: {item.Name}",Amount=item.ActualPrice.Value,OccurredOn=HomeDate(homeTimeZone),ShoppingListItemId=item.Id};
            db.BudgetEntries.Add(linkedEntry);
        }
        else
        {
            if(category is not null)linkedEntry.Category=category;linkedEntry.Description=$"{item.ShoppingList.Name}: {item.Name}";linkedEntry.Amount=item.ActualPrice.Value;
        }
    }
    else if(linkedEntry is not null)db.BudgetEntries.Remove(linkedEntry);
    if(input.ConfirmReceipt&&item.IsPurchased&&!item.IsReceived)
    {
        await ReceiveShoppingItem(db, homeId, userId, item, "ShoppingReceipt", $"shopping-receipt:{item.Id}");
    }
    await db.SaveChangesAsync();
    await transaction.CommitAsync();
    return Results.Ok(new{item.Id,item.ShoppingListId,item.ProductId,item.Name,item.Category,item.Quantity,item.Unit,item.IsPurchased,item.IsReceived,item.AddedById,item.ActualPrice});
});
secured.MapPost("/homes/{homeId:guid}/shopping-lists/{listId:guid}/receive", async (Guid homeId, Guid listId, ReceiveShoppingListRequest input, ClaimsPrincipal p, AppDbContext db) =>
{
    var userId = p.UserId();
    if (!await IsMember(db, homeId, userId)) return Results.Forbid();
    await using var transaction = await db.Database.BeginTransactionAsync(System.Data.IsolationLevel.Serializable);
    try
    {
        var items = await db.ShoppingListItems
            .Where(x => x.ShoppingListId == listId && x.ShoppingList.HomeId == homeId && x.IsPurchased && !x.IsReceived)
            .ToListAsync();
        foreach (var item in items)
        {
            var key = $"{input.IdempotencyKey}:{item.Id}";
            if (await db.InventoryMovements.AnyAsync(x => x.HomeId == homeId && x.IdempotencyKey == key))
                item.IsReceived = true;
            else
                await ReceiveShoppingItem(db, homeId, userId, item, "PurchaseReceipt", key);
        }
        await db.SaveChangesAsync();
        await transaction.CommitAsync();
        return Results.Ok(new { received = items.Count });
    }
    catch (Exception exception) when (IsSerializationFailure(exception))
    {
        return Results.Conflict(new { message = "La compra cambió en otro dispositivo. Vuelve a intentarlo." });
    }
});
secured.MapGet("/homes/{homeId:guid}/budget", async (Guid homeId, string? month, ClaimsPrincipal p, AppDbContext db) =>
{
    if(!await IsMember(db,homeId,p.UserId()))return Results.Forbid();
    var homeTimeZone=await db.Homes.Where(x=>x.Id==homeId).Select(x=>x.TimeZone).SingleAsync();
    month=string.IsNullOrWhiteSpace(month)?HomeDate(homeTimeZone).ToString("yyyy-MM"):month.Trim();
    if(month.Length!=7||!DateOnly.TryParse($"{month}-01",out var firstDay)||firstDay.ToString("yyyy-MM")!=month)return Results.BadRequest(new{message="El mes debe tener el formato AAAA-MM."});
    var nextMonth=firstDay.AddMonths(1);
    var entries=await db.BudgetEntries.AsNoTracking().Where(x=>x.HomeId==homeId&&x.OccurredOn>=firstDay&&x.OccurredOn<nextMonth).OrderByDescending(x=>x.OccurredOn).ThenByDescending(x=>x.CreatedAt).Select(x=>new{x.Id,x.Type,x.Category,x.Description,x.Amount,x.OccurredOn,x.Notes,x.ShoppingListItemId,x.CreatedById,x.CreatedAt}).ToListAsync();
    var totalIncome=entries.Where(x=>x.Type=="Income").Sum(x=>x.Amount);
    var totalExpenses=entries.Where(x=>x.Type=="Expense").Sum(x=>x.Amount);
    var expenseCategories=entries.Where(x=>x.Type=="Expense").GroupBy(x=>x.Category).Select(x=>new{category=x.Key,total=x.Sum(y=>y.Amount),entries=x.Count()}).OrderByDescending(x=>x.total).ToList();
    return Results.Ok(new{month,currency="EUR",totalIncome,totalExpenses,savings=totalIncome-totalExpenses,expenseCategories,entries});
});
secured.MapPost("/homes/{homeId:guid}/budget/entries", (Guid homeId, CreateBudgetEntryRequest input, ClaimsPrincipal p, AppDbContext db) =>
    SaveBudgetEntry(db, homeId, p.UserId(), input));
secured.MapPut("/homes/{homeId:guid}/budget/entries/{entryId:guid}", (Guid homeId, Guid entryId, CreateBudgetEntryRequest input, ClaimsPrincipal p, AppDbContext db) =>
    SaveBudgetEntry(db, homeId, p.UserId(), input, entryId));

static async Task<IResult> SaveBudgetEntry(AppDbContext db, Guid homeId, Guid userId, CreateBudgetEntryRequest input, Guid? entryId = null)
{
    if(!await IsMember(db,homeId,userId))return Results.Forbid();
    var requestedType=input.Type?.Trim();
    var type=string.Equals(requestedType,"Income",StringComparison.OrdinalIgnoreCase)?"Income":string.Equals(requestedType,"Expense",StringComparison.OrdinalIgnoreCase)?"Expense":null;
    if(type is null)return Results.BadRequest(new{message="El movimiento debe ser un ingreso o un gasto."});
    var description=input.Description?.Trim()??"";var category=input.Category?.Trim()??"";var notes=input.Notes?.Trim();
    if(string.IsNullOrWhiteSpace(description)||description.Length>120)return Results.BadRequest(new{message="La descripción es obligatoria y no puede superar 120 caracteres."});
    if(string.IsNullOrWhiteSpace(category)||category.Length>80)return Results.BadRequest(new{message="La categoría es obligatoria y no puede superar 80 caracteres."});
    if(input.Amount<=0||input.Amount>1_000_000_000)return Results.BadRequest(new{message="El importe debe ser mayor que cero."});
    if(input.OccurredOn.Year<2000||input.OccurredOn.Year>2100)return Results.BadRequest(new{message="La fecha del movimiento no es válida."});
    if(notes?.Length>500)return Results.BadRequest(new{message="Las notas no pueden superar 500 caracteres."});
    var entry = entryId is Guid id
        ? await db.BudgetEntries.SingleOrDefaultAsync(x => x.Id == id && x.HomeId == homeId)
        : new BudgetEntry { HomeId = homeId, CreatedById = userId };
    if (entry is null) return Results.NotFound();
    if (entry.ShoppingListItemId is not null)
        return Results.BadRequest(new { message = "Edita el importe de este movimiento desde Compras." });

    entry.Type = type;
    entry.Category = category;
    entry.Description = description;
    entry.Amount = input.Amount;
    entry.OccurredOn = input.OccurredOn;
    entry.Notes = string.IsNullOrWhiteSpace(notes) ? null : notes;
    if (entryId is null) db.BudgetEntries.Add(entry);
    await db.SaveChangesAsync();
    var dto = new { entry.Id, entry.Type, entry.Category, entry.Description, entry.Amount, entry.OccurredOn, entry.Notes, entry.ShoppingListItemId, entry.CreatedById, entry.CreatedAt };
    return entryId is null ? Results.Created($"/api/homes/{homeId}/budget/entries/{entry.Id}", dto) : Results.Ok(dto);
}
secured.MapDelete("/homes/{homeId:guid}/budget/entries/{entryId:guid}", async (Guid homeId, Guid entryId, ClaimsPrincipal p, AppDbContext db) =>
{
    if(!await IsMember(db,homeId,p.UserId()))return Results.Forbid();
    var entry=await db.BudgetEntries.SingleOrDefaultAsync(x=>x.Id==entryId&&x.HomeId==homeId);if(entry is null)return Results.NotFound();
    if(entry.ShoppingListItemId is not null)return Results.BadRequest(new{message="Desmarca el producto en Compras para retirar este gasto vinculado."});
    db.BudgetEntries.Remove(entry);await db.SaveChangesAsync();return Results.NoContent();
});
secured.MapGet("/homes/{homeId:guid}/issues", async (Guid homeId, ClaimsPrincipal p, AppDbContext db) => {if(!await IsMember(db,homeId,p.UserId()))return Results.Forbid();return Results.Ok(await db.HouseholdIssues.Where(x=>x.HomeId==homeId).OrderBy(x=>x.Status=="Resolved").ThenByDescending(x=>x.CreatedAt).Select(x=>new{x.Id,x.HomeId,x.CreatedById,x.CreatedAt,x.Title,x.Description,x.Location,x.Priority,x.Status,x.AssignedUserId,x.LinkedTaskId,x.ResolvedAt,attachments=x.Attachments.OrderByDescending(a=>a.CreatedAt).Select(a=>new{a.Id,a.OriginalFileName,a.ContentType,a.Size,a.CreatedById,a.CreatedAt,downloadUrl=$"/api/homes/{homeId}/issues/{x.Id}/attachments/{a.Id}"}).ToList()}).ToListAsync());});
secured.MapPost("/homes/{homeId:guid}/issues", async (Guid homeId, CreateIssueRequest input, ClaimsPrincipal p, AppDbContext db) => {if(!await IsMember(db,homeId,p.UserId()))return Results.Forbid();if(input.AssignedUserId is not null&&!await IsMember(db,homeId,input.AssignedUserId.Value))return Results.BadRequest(new{message="La persona responsable no pertenece al hogar."});var issue=new HouseholdIssue{HomeId=homeId,CreatedById=p.UserId(),Title=input.Title.Trim(),Description=input.Description,Location=input.Location,Priority=input.Priority??"Normal",AssignedUserId=input.AssignedUserId};db.HouseholdIssues.Add(issue);await db.SaveChangesAsync();return Results.Created($"/api/homes/{homeId}/issues/{issue.Id}",issue);});
secured.MapPatch("/homes/{homeId:guid}/issues/{issueId:guid}", async (Guid homeId, Guid issueId, UpdateIssueRequest input, ClaimsPrincipal p, AppDbContext db) => {if(!await IsMember(db,homeId,p.UserId()))return Results.Forbid();var issue=await db.HouseholdIssues.SingleOrDefaultAsync(x=>x.Id==issueId&&x.HomeId==homeId);if(issue is null)return Results.NotFound();if(input.Status is not null){if(input.Status is not ("Pending" or "Repairing" or "Resolved"))return Results.BadRequest(new{message="Estado de incidencia no válido."});issue.Status=input.Status;issue.ResolvedAt=input.Status=="Resolved"?DateTimeOffset.UtcNow:null;}if(input.AssignedUserId.HasValue){if(!await IsMember(db,homeId,input.AssignedUserId.Value))return Results.BadRequest(new{message="La persona responsable no pertenece al hogar."});issue.AssignedUserId=input.AssignedUserId;}await db.SaveChangesAsync();return Results.Ok(issue);});
secured.MapPost("/homes/{homeId:guid}/issues/{issueId:guid}/create-task", async (Guid homeId, Guid issueId, ClaimsPrincipal p, AppDbContext db) => {if(!await IsMember(db,homeId,p.UserId()))return Results.Forbid();var issue=await db.HouseholdIssues.SingleOrDefaultAsync(x=>x.Id==issueId&&x.HomeId==homeId);if(issue is null)return Results.NotFound();if(issue.LinkedTaskId is Guid linkedId)return Results.Ok(new{taskId=linkedId});var task=new TaskItem{HomeId=homeId,CreatedById=p.UserId(),Title=$"Resolver: {issue.Title}",Description=issue.Description,Priority=issue.Priority,AssignedUserId=issue.AssignedUserId,DueAt=DateTimeOffset.UtcNow.AddDays(1)};db.Tasks.Add(task);issue.LinkedTaskId=task.Id;await db.SaveChangesAsync();return Results.Created($"/api/homes/{homeId}/tasks/{task.Id}",new{taskId=task.Id});});
secured.MapPost("/homes/{homeId:guid}/issues/{issueId:guid}/attachments", async (Guid homeId, Guid issueId, HttpRequest request, ClaimsPrincipal p, AppDbContext db, CancellationToken cancellationToken) =>
{
    if (!await IsMember(db, homeId, p.UserId())) return Results.Forbid();
    if (!await db.HouseholdIssues.AnyAsync(x => x.Id == issueId && x.HomeId == homeId, cancellationToken)) return Results.NotFound();
    if (!request.HasFormContentType) return Results.BadRequest(new { message = "Envía el archivo como multipart/form-data en el campo 'file'." });

    var form = await request.ReadFormAsync(cancellationToken);
    var file = form.Files.GetFile("file");
    if (file is null || file.Length == 0) return Results.BadRequest(new { message = "Selecciona un archivo no vacío." });
    if (file.Length > maxAttachmentSize) return Results.BadRequest(new { message = "El archivo no puede superar 10 MB." });

    var originalFileName = Path.GetFileName(file.FileName).Trim();
    if (string.IsNullOrWhiteSpace(originalFileName) || originalFileName.Length > 255) return Results.BadRequest(new { message = "El nombre del archivo no es válido." });
    var extension = Path.GetExtension(originalFileName);
    if (!attachmentContentTypes.TryGetValue(extension, out var contentType)) return Results.BadRequest(new { message = "Tipo de archivo no permitido. Usa imágenes, PDF, texto o documentos de Office." });

    var storedFileName = $"{Guid.NewGuid():N}{extension.ToLowerInvariant()}";
    var issueDirectory = Path.Combine(attachmentRoot, homeId.ToString("N"), issueId.ToString("N"));
    Directory.CreateDirectory(issueDirectory);
    var storedPath = Path.Combine(issueDirectory, storedFileName);
    try
    {
        await using (var stream = new FileStream(storedPath, FileMode.CreateNew, FileAccess.Write, FileShare.None, 81920, FileOptions.Asynchronous))
            await file.CopyToAsync(stream, cancellationToken);
        var attachment = new IssueAttachment { HomeId=homeId, IssueId=issueId, CreatedById=p.UserId(), OriginalFileName=originalFileName, StoredFileName=storedFileName, ContentType=contentType, Size=file.Length };
        db.IssueAttachments.Add(attachment);
        await db.SaveChangesAsync(cancellationToken);
        return Results.Created($"/api/homes/{homeId}/issues/{issueId}/attachments/{attachment.Id}", AttachmentDto(attachment));
    }
    catch
    {
        if (File.Exists(storedPath)) File.Delete(storedPath);
        throw;
    }
}).DisableAntiforgery();
secured.MapGet("/homes/{homeId:guid}/issues/{issueId:guid}/attachments/{attachmentId:guid}", async (Guid homeId, Guid issueId, Guid attachmentId, ClaimsPrincipal p, AppDbContext db) =>
{
    if (!await IsMember(db, homeId, p.UserId())) return Results.Forbid();
    var attachment = await db.IssueAttachments.AsNoTracking().SingleOrDefaultAsync(x => x.Id == attachmentId && x.IssueId == issueId && x.HomeId == homeId);
    if (attachment is null) return Results.NotFound();
    var path = AttachmentPath(attachmentRoot, attachment);
    return File.Exists(path) ? Results.File(path, attachment.ContentType, attachment.OriginalFileName, enableRangeProcessing:true) : Results.NotFound();
});
secured.MapDelete("/homes/{homeId:guid}/issues/{issueId:guid}/attachments/{attachmentId:guid}", async (Guid homeId, Guid issueId, Guid attachmentId, ClaimsPrincipal p, AppDbContext db) =>
{
    var userId = p.UserId();
    if (!await IsMember(db, homeId, userId)) return Results.Forbid();
    var attachment = await db.IssueAttachments.SingleOrDefaultAsync(x => x.Id == attachmentId && x.IssueId == issueId && x.HomeId == homeId);
    if (attachment is null) return Results.NotFound();
    var canDelete = attachment.CreatedById == userId || await db.HomeMembers.AnyAsync(x => x.HomeId == homeId && x.UserId == userId && x.Role == "Admin");
    if (!canDelete) return Results.Forbid();
    var path = AttachmentPath(attachmentRoot, attachment);
    db.IssueAttachments.Remove(attachment);
    await db.SaveChangesAsync();
    if (File.Exists(path)) File.Delete(path);
    return Results.NoContent();
});
secured.MapGet("/homes/{homeId:guid}/documents", async (Guid homeId, ClaimsPrincipal p, AppDbContext db) =>
{
    var userId = p.UserId();
    var role = await db.HomeMembers.Where(x => x.HomeId == homeId && x.UserId == userId).Select(x => x.Role).SingleOrDefaultAsync();
    if (role is null) return Results.Forbid();
    var isAdmin = role == "Admin";
    return Results.Ok(await db.Documents.AsNoTracking()
        .Where(x => x.HomeId == homeId && (!x.IsPrivate || x.CreatedById == userId || x.Permissions.Any(permission => permission.UserId == userId)))
        .OrderByDescending(x => x.CreatedAt)
        .Select(x => new { x.Id,x.HomeId,x.CreatedById,x.CreatedAt,x.Title,x.Description,x.OriginalFileName,x.ContentType,x.Size,x.IsPrivate,allowedUserIds=x.Permissions.Select(permission=>permission.UserId).ToList(),canManage=x.CreatedById==userId||isAdmin,downloadUrl=$"/api/homes/{homeId}/documents/{x.Id}/download" })
        .ToListAsync());
});
secured.MapPost("/homes/{homeId:guid}/documents", async (Guid homeId, HttpRequest request, ClaimsPrincipal p, AppDbContext db, CancellationToken cancellationToken) =>
{
    var userId = p.UserId();
    if (!await IsMember(db, homeId, userId)) return Results.Forbid();
    if (!request.HasFormContentType) return Results.BadRequest(new { message = "Envía el documento como multipart/form-data en el campo 'file'." });
    var form = await request.ReadFormAsync(cancellationToken);
    var file = form.Files.GetFile("file");
    var title = form["title"].ToString().Trim();
    var description = form["description"].ToString().Trim();
    var isPrivate = bool.TryParse(form["isPrivate"].FirstOrDefault(), out var privateValue) && privateValue;
    if (string.IsNullOrWhiteSpace(title) || title.Length > 120) return Results.BadRequest(new { message = "El título es obligatorio y no puede superar 120 caracteres." });
    if (description.Length > 1000) return Results.BadRequest(new { message = "La descripción no puede superar 1000 caracteres." });
    if (file is null || file.Length == 0) return Results.BadRequest(new { message = "Selecciona un documento no vacío." });
    if (file.Length > maxDocumentSize) return Results.BadRequest(new { message = "El documento no puede superar 20 MB." });
    var originalFileName = Path.GetFileName(file.FileName).Trim();
    if (string.IsNullOrWhiteSpace(originalFileName) || originalFileName.Length > 255) return Results.BadRequest(new { message = "El nombre del documento no es válido." });
    var extension = Path.GetExtension(originalFileName);
    if (!attachmentContentTypes.TryGetValue(extension, out var contentType)) return Results.BadRequest(new { message = "Tipo de documento no permitido. Usa imágenes, PDF, texto o documentos de Office." });

    var allowedUserIds = new HashSet<Guid>();
    foreach (var value in form["allowedUserIds"])
    {
        if (!Guid.TryParse(value, out var allowedUserId)) return Results.BadRequest(new { message = "La lista de personas autorizadas no es válida." });
        if (allowedUserId != userId) allowedUserIds.Add(allowedUserId);
    }
    if (isPrivate && allowedUserIds.Count > 0)
    {
        var memberCount = await db.HomeMembers.CountAsync(x => x.HomeId == homeId && allowedUserIds.Contains(x.UserId), cancellationToken);
        if (memberCount != allowedUserIds.Count) return Results.BadRequest(new { message = "Alguna persona autorizada no pertenece al hogar." });
    }

    var document = new SharedDocument { HomeId=homeId,CreatedById=userId,Title=title,Description=string.IsNullOrWhiteSpace(description)?null:description,OriginalFileName=originalFileName,StoredFileName=$"{Guid.NewGuid():N}{extension.ToLowerInvariant()}",ContentType=contentType,Size=file.Length,IsPrivate=isPrivate };
    if (isPrivate) document.Permissions = allowedUserIds.Select(id => new DocumentPermission { DocumentId=document.Id,HomeId=homeId,UserId=id }).ToList();
    var documentDirectory = Path.Combine(documentRoot, homeId.ToString("N"), document.Id.ToString("N"));
    Directory.CreateDirectory(documentDirectory);
    var storedPath = Path.Combine(documentDirectory, document.StoredFileName);
    try
    {
        await using (var stream = new FileStream(storedPath, FileMode.CreateNew, FileAccess.Write, FileShare.None, 81920, FileOptions.Asynchronous))
            await file.CopyToAsync(stream, cancellationToken);
        db.Documents.Add(document);
        await db.SaveChangesAsync(cancellationToken);
        return Results.Created($"/api/homes/{homeId}/documents/{document.Id}", DocumentDto(document, true));
    }
    catch
    {
        if (File.Exists(storedPath)) File.Delete(storedPath);
        throw;
    }
}).DisableAntiforgery();
secured.MapPut("/homes/{homeId:guid}/documents/{documentId:guid}/access", async (Guid homeId, Guid documentId, UpdateDocumentAccessRequest input, ClaimsPrincipal p, AppDbContext db) =>
{
    var userId = p.UserId();
    if (!await IsMember(db, homeId, userId)) return Results.Forbid();
    var document = await db.Documents.Include(x=>x.Permissions).SingleOrDefaultAsync(x=>x.Id==documentId&&x.HomeId==homeId);
    if (document is null) return Results.NotFound();
    var isAdmin = await db.HomeMembers.AnyAsync(x=>x.HomeId==homeId&&x.UserId==userId&&x.Role=="Admin");
    if (document.CreatedById != userId && !isAdmin) return Results.Forbid();
    var allowedUserIds = input.AllowedUserIds.Where(id=>id!=userId).Distinct().ToArray();
    if (input.IsPrivate && allowedUserIds.Length > 0 && await db.HomeMembers.CountAsync(x=>x.HomeId==homeId&&allowedUserIds.Contains(x.UserId)) != allowedUserIds.Length) return Results.BadRequest(new{message="Alguna persona autorizada no pertenece al hogar."});
    db.DocumentPermissions.RemoveRange(document.Permissions);
    document.IsPrivate=input.IsPrivate;
    document.Permissions=input.IsPrivate?allowedUserIds.Select(id=>new DocumentPermission{DocumentId=document.Id,HomeId=homeId,UserId=id}).ToList():[];
    await db.SaveChangesAsync();
    return Results.Ok(DocumentDto(document, true));
});
secured.MapGet("/homes/{homeId:guid}/documents/{documentId:guid}/download", async (Guid homeId, Guid documentId, ClaimsPrincipal p, AppDbContext db) =>
{
    var userId = p.UserId();
    if (!await IsMember(db, homeId, userId)) return Results.Forbid();
    var document = await db.Documents.AsNoTracking().SingleOrDefaultAsync(x=>x.Id==documentId&&x.HomeId==homeId&&(!x.IsPrivate||x.CreatedById==userId||x.Permissions.Any(permission=>permission.UserId==userId)));
    if (document is null) return Results.NotFound();
    var path=DocumentPath(documentRoot,document);
    return File.Exists(path)?Results.File(path,document.ContentType,document.OriginalFileName,enableRangeProcessing:true):Results.NotFound();
});
secured.MapDelete("/homes/{homeId:guid}/documents/{documentId:guid}", async (Guid homeId, Guid documentId, ClaimsPrincipal p, AppDbContext db) =>
{
    var userId=p.UserId();
    if(!await IsMember(db,homeId,userId))return Results.Forbid();
    var document=await db.Documents.SingleOrDefaultAsync(x=>x.Id==documentId&&x.HomeId==homeId);
    if(document is null)return Results.NotFound();
    var isAdmin=await db.HomeMembers.AnyAsync(x=>x.HomeId==homeId&&x.UserId==userId&&x.Role=="Admin");
    if(document.CreatedById!=userId&&!isAdmin)return Results.Forbid();
    var path=DocumentPath(documentRoot,document);
    db.Documents.Remove(document);await db.SaveChangesAsync();
    if(File.Exists(path))File.Delete(path);
    return Results.NoContent();
});
app.MapHub<HomeHub>("/hubs/home");
app.MapGet("/health/live", () => Results.Ok(new { status = "live" }));
app.MapGet("/health/ready", DatabaseHealth);
app.MapGet("/health", DatabaseHealth);
if (builder.Configuration.GetValue("Database:MigrateOnStartup", false))
{
    await using var scope = app.Services.CreateAsyncScope();
    var database = scope.ServiceProvider.GetRequiredService<AppDbContext>();
    await database.Database.MigrateAsync();
}
app.Run();

static async Task<IResult> DatabaseHealth(
    AppDbContext db,
    ILoggerFactory loggerFactory,
    CancellationToken cancellationToken)
{
    var logger = loggerFactory.CreateLogger("DatabaseHealth");
    try
    {
        if (await db.Database.CanConnectAsync(cancellationToken))
            return Results.Ok(new { status = "ready" });

        logger.LogWarning("La comprobación de disponibilidad de PostgreSQL ha fallado.");
        return Results.Json(new { status = "unavailable" }, statusCode: StatusCodes.Status503ServiceUnavailable);
    }
    catch (Exception exception)
    {
        logger.LogWarning(exception, "No se ha podido comprobar la disponibilidad de PostgreSQL.");
        return Results.Json(new { status = "unavailable" }, statusCode: StatusCodes.Status503ServiceUnavailable);
    }
}

static void MapHomeResource<TEntity,TRequest>(RouteGroupBuilder group, string route, Func<AppDbContext,DbSet<TEntity>> set, Action<TEntity,TRequest,Guid> fill) where TEntity : HomeEntity, new()
{
    group.MapGet(route, async (Guid homeId, ClaimsPrincipal p, AppDbContext db) => await db.HomeMembers.AnyAsync(x => x.HomeId == homeId && x.UserId == p.UserId()) ? Results.Ok(await set(db).Where(x => x.HomeId == homeId).OrderByDescending(x => x.CreatedAt).ToListAsync()) : Results.Forbid());
    group.MapPost(route, async (Guid homeId, TRequest input, ClaimsPrincipal p, AppDbContext db) => { if (!await db.HomeMembers.AnyAsync(x => x.HomeId == homeId && x.UserId == p.UserId())) return Results.Forbid(); var entity = new TEntity { HomeId = homeId }; fill(entity,input,p.UserId()); set(db).Add(entity); await db.SaveChangesAsync(); return Results.Created($"{route}/{entity.Id}",entity); });
}
static Task<bool> IsMember(AppDbContext db, Guid homeId, Guid userId) => db.HomeMembers.AnyAsync(x => x.HomeId == homeId && x.UserId == userId);
static bool IsSerializationFailure(Exception exception)
{
    for(var current=exception;current is not null;current=current.InnerException)
        if(current is PostgresException { SqlState: PostgresErrorCodes.SerializationFailure })return true;
    return false;
}
static DateOnly HomeDate(string timeZoneId){try{return DateOnly.FromDateTime(TimeZoneInfo.ConvertTime(DateTimeOffset.UtcNow,TimeZoneInfo.FindSystemTimeZoneById(timeZoneId)).DateTime);}catch(TimeZoneNotFoundException){return DateOnly.FromDateTime(DateTime.UtcNow);}catch(InvalidTimeZoneException){return DateOnly.FromDateTime(DateTime.UtcNow);}}
static object AttachmentDto(IssueAttachment attachment) => new { attachment.Id,attachment.OriginalFileName,attachment.ContentType,attachment.Size,attachment.CreatedById,attachment.CreatedAt,downloadUrl=$"/api/homes/{attachment.HomeId}/issues/{attachment.IssueId}/attachments/{attachment.Id}" };
static string AttachmentPath(string root, IssueAttachment attachment) => Path.Combine(root, attachment.HomeId.ToString("N"), attachment.IssueId.ToString("N"), Path.GetFileName(attachment.StoredFileName));
static object DocumentDto(SharedDocument document, bool canManage) => new { document.Id,document.HomeId,document.CreatedById,document.CreatedAt,document.Title,document.Description,document.OriginalFileName,document.ContentType,document.Size,document.IsPrivate,allowedUserIds=document.Permissions.Select(x=>x.UserId).ToArray(),canManage,downloadUrl=$"/api/homes/{document.HomeId}/documents/{document.Id}/download" };
static object InvitationDto(HomeInvitation invitation) => new { invitation.Id,invitation.Email,invitation.Token,invitation.ExpiresAt,inviteUrl=$"homemanager://invite?token={Uri.EscapeDataString(invitation.Token)}" };
static string DocumentPath(string root, SharedDocument document) => Path.Combine(root, document.HomeId.ToString("N"), document.Id.ToString("N"), Path.GetFileName(document.StoredFileName));
static object ReminderDto(Reminder reminder) => new { reminder.Id,reminder.TargetType,reminder.TargetId,reminder.Title,reminder.ScheduledAt,reminder.SentAt,reminder.DeliveryAttempts,reminder.LastError };
static object ProductDto(Product product) => new { product.Id,product.HomeId,product.CreatedById,product.CreatedAt,product.Name,product.Category,product.Quantity,product.Unit,product.MinimumQuantity,product.Location,product.Barcode };
static object RecipeDto(Recipe recipe) => new { recipe.Id,recipe.HomeId,recipe.Name,recipe.Description,recipe.Servings,recipe.PreparationMinutes,recipe.KilocaloriesPerServing,recipe.Diet,ingredients=recipe.Ingredients.Select(i=>new{i.Id,i.ProductId,i.Name,i.Quantity,i.Unit}).ToList() };
static List<RecipeIngredient> CreateRecipeIngredients(CreateRecipeRequest input) => input.Ingredients.Select(x=>new RecipeIngredient{Name=x.Name.Trim(),Quantity=x.Quantity,Unit=x.Unit.Trim(),ProductId=x.ProductId}).ToList();
static string? NormalizeOptionalText(string? value){var normalized=value?.Trim();return string.IsNullOrWhiteSpace(normalized)?null:normalized;}
static string? ValidateRecipe(CreateRecipeRequest input)
{
    var name=input.Name?.Trim()??"";
    if(name.Length is < 1 or > 120)return "El nombre de la receta debe tener entre 1 y 120 caracteres.";
    if(input.Description?.Trim().Length>4000)return "La preparación no puede superar los 4000 caracteres.";
    if(input.Servings is < 1 or > 100)return "Las raciones deben estar entre 1 y 100.";
    if(input.KilocaloriesPerServing is < 1 or > 10000)return "Indica entre 1 y 10000 kcal por ración.";
    if(input.Diet is not (null or "" or "Vegan" or "Vegetarian" or "Fish" or "Meat"))return "El tipo de receta no es válido.";
    if(input.PreparationMinutes is < 0 or > 2880)return "El tiempo de preparación debe estar entre 0 y 2880 minutos.";
    if(input.Ingredients is null||input.Ingredients.Length>100)return "La receta no puede tener más de 100 ingredientes.";
    if(input.Ingredients.Any(x=>x is null||string.IsNullOrWhiteSpace(x.Name)||x.Name.Trim().Length>120||x.Quantity<=0||x.Quantity>100000||string.IsNullOrWhiteSpace(x.Unit)||x.Unit.Trim().Length>40))return "Revisa el nombre, la cantidad y la unidad de cada ingrediente.";
    return null;
}
static string? NormalizeMealType(string? value) => value?.Trim().ToLowerInvariant() switch
{
    "breakfast" or "desayuno" => "Breakfast",
    "lunch" or "almuerzo" or "comida" => "Lunch",
    "snack" or "merienda" => "Snack",
    "dinner" or "cena" => "Dinner",
    _ => null
};
static async Task<IResult> SaveMeal(AppDbContext db, Guid homeId, Guid userId, Guid? mealId, CreateMealRequest input)
{
    if (!await IsMember(db, homeId, userId)) return Results.Forbid();
    var title = input.Title?.Trim() ?? "";
    var mealType = NormalizeMealType(input.MealType);
    if (title.Length is < 1 or > 120) return Results.BadRequest(new { message = "El nombre de la comida debe tener entre 1 y 120 caracteres." });
    if (mealType is null) return Results.BadRequest(new { message = "El tipo debe ser desayuno, almuerzo, merienda o cena." });
    if (input.Servings is < 1 or > 100)
        return Results.BadRequest(new { message = "Indica entre 1 y 100 raciones." });
    if (input.RecipeId is not null && input.BaseRecipe is not null)
        return Results.BadRequest(new { message = "Elige una receta guardada o una receta base." });
    var creationKey = mealId is null ? input.CreationKey?.Trim() : null;
    if (creationKey is { Length: < 1 or > 100 })
        return Results.BadRequest(new { message = "La clave de creación de la comida no es válida." });

    await using var transaction = input.BaseRecipe is not null || creationKey is not null ? await db.Database.BeginTransactionAsync() : null;
    if (transaction is not null)
        await db.Database.ExecuteSqlInterpolatedAsync($"SELECT 1 FROM \"Homes\" WHERE \"Id\" = {homeId} FOR UPDATE");
    if (creationKey is not null)
    {
        var existing = await db.Meals.AsNoTracking().SingleOrDefaultAsync(item => item.HomeId == homeId && item.CreationKey == creationKey);
        if (existing is not null) return Results.Ok(MealDto(existing));
    }
    var meal = mealId is { } id
        ? await db.Meals.SingleOrDefaultAsync(item => item.HomeId == homeId && item.Id == id)
        : new MealPlanEntry { HomeId = homeId, CreatedById = userId, CreationKey = creationKey };
    if (meal is null) return Results.NotFound();
    var recipeId = input.RecipeId;
    if (recipeId is not null && !await db.Recipes.AnyAsync(recipe => recipe.HomeId == homeId && recipe.Id == recipeId))
        return Results.BadRequest(new { message = "La receta no pertenece al hogar." });

    if (input.BaseRecipe is { } template)
    {
        var validation = ValidateRecipe(template);
        if (validation is not null) return Results.BadRequest(new { message = validation });
        if (template.Ingredients.Length == 0 || template.Ingredients.Any(ingredient => ingredient.ProductId is not null))
            return Results.BadRequest(new { message = "La receta base necesita ingredientes sin vincular." });
        var name = template.Name.Trim();
        var search = name.ToLowerInvariant();
        recipeId = await db.Recipes.Where(recipe => recipe.HomeId == homeId && recipe.Name.ToLower() == search && recipe.Ingredients.Any())
            .OrderBy(recipe => recipe.CreatedAt).ThenBy(recipe => recipe.Id).Select(recipe => (Guid?)recipe.Id).FirstOrDefaultAsync();
        if (recipeId is null)
        {
            var recipe = new Recipe
            {
                HomeId = homeId, CreatedById = userId, Name = name,
                Description = NormalizeOptionalText(template.Description), Servings = template.Servings,
                PreparationMinutes = template.PreparationMinutes, Ingredients = CreateRecipeIngredients(template),
                Diet = NormalizeOptionalText(template.Diet), KilocaloriesPerServing = template.KilocaloriesPerServing,
            };
            db.Recipes.Add(recipe);
            recipeId = recipe.Id;
        }
    }

    meal.Title = title;
    meal.MealType = mealType;
    meal.PlannedFor = input.PlannedFor;
    meal.Servings = recipeId is null ? null : input.Servings ?? (meal.RecipeId == recipeId ? meal.Servings : null);
    meal.RecipeId = recipeId;
    if (mealId is null) db.Meals.Add(meal);
    await db.SaveChangesAsync();
    if (transaction is not null) await transaction.CommitAsync();
    var dto = MealDto(meal);
    return mealId is null ? Results.Created($"/api/homes/{homeId}/meals/{meal.Id}", dto) : Results.Ok(dto);
}
static object MealDto(MealPlanEntry meal) =>
    new { meal.Id, meal.Title, meal.MealType, meal.PlannedFor, meal.RecipeId, meal.Servings, meal.CookedAt, meal.CreatedById, meal.CreatedAt };
static string? NormalizeBarcode(string? value){var barcode=value?.Trim();return string.IsNullOrWhiteSpace(barcode)||barcode.Length>128?null:barcode;}
static bool SameShoppingText(string left, string right) => string.Equals(left, right, StringComparison.OrdinalIgnoreCase);
static async Task<IResult> PrepareMenuShopping(AppDbContext db, Guid homeId, Guid userId,
    Func<Task<List<RecipeIngredient>?>> loadIngredients)
{
    if (!await IsMember(db, homeId, userId)) return Results.Forbid();
    await using var transaction = await db.Database.BeginTransactionAsync(System.Data.IsolationLevel.Serializable);
    try
    {
        var ingredients = await loadIngredients();
        if (ingredients is null) return Results.NotFound();

        var products = await db.Products.AsNoTracking().Where(x => x.HomeId == homeId)
            .OrderBy(x => x.CreatedAt).ThenBy(x => x.Id).ToListAsync();
        var groups = ingredients.Select(ingredient =>
        {
            var product = products.FirstOrDefault(x => x.Id == ingredient.ProductId &&
                SameShoppingText(x.Unit, ingredient.Unit));
            product ??= products.FirstOrDefault(x => SameShoppingText(x.Name, ingredient.Name) &&
                SameShoppingText(x.Unit, ingredient.Unit));
            return (Ingredient: ingredient, Product: product);
        }).GroupBy(x => (ProductId: x.Product?.Id, Name: (x.Product?.Name ?? x.Ingredient.Name).ToLowerInvariant(),
            Unit: x.Ingredient.Unit.ToLowerInvariant())).ToArray();

        const string listName = "Ingredientes del menú";
        var list = await db.ShoppingLists.Include(x => x.Items)
            .OrderBy(x => x.CreatedAt).FirstOrDefaultAsync(x => x.HomeId == homeId && x.Name == listName);
        int added = 0, updated = 0, alreadyAvailable = 0;
        foreach (var group in groups)
        {
            var (ingredient, product) = group.First();
            var name = product?.Name ?? ingredient.Name;
            var unit = product?.Unit ?? ingredient.Unit;
            var missing = group.Sum(x => x.Ingredient.Quantity) - (product?.Quantity ?? 0);
            if (missing <= 0)
            {
                alreadyAvailable++;
                continue;
            }
            if (list is null)
            {
                list = new ShoppingList { HomeId = homeId, CreatedById = userId, Name = listName };
                db.ShoppingLists.Add(list);
            }
            var matching = list.Items.Where(x => !x.IsReceived && SameShoppingText(x.Unit, unit) &&
                (x.ProductId is Guid linkedId && product is not null ? linkedId == product.Id : SameShoppingText(x.Name, name))).ToArray();
            var shortfall = missing - matching.Sum(x => x.Quantity);
            if (shortfall <= 0) continue;

            var existing = matching.FirstOrDefault(x => !x.IsPurchased);
            if (existing is null)
            {
                list.Items.Add(new ShoppingListItem
                {
                    ProductId = product?.Id, Name = name, Unit = unit, Quantity = shortfall, AddedById = userId
                });
                added++;
            }
            else
            {
                existing.Quantity += shortfall;
                updated++;
            }
        }
        await db.SaveChangesAsync();
        await transaction.CommitAsync();
        return Results.Ok(new { shoppingListId = list?.Id, shoppingListName = listName, ingredients = groups.Length, added, updated, alreadyAvailable });
    }
    catch (Exception exception) when (IsSerializationFailure(exception))
    {
        return Results.Conflict(new { message = "La compra cambió en otro dispositivo. Vuelve a intentarlo." });
    }
}
static async Task ReceiveShoppingItem(AppDbContext db, Guid homeId, Guid userId, ShoppingListItem item, string reason,
    string idempotencyKey, bool allowCompatibleUnits = false)
{
    Product? product = null;
    if (item.ProductId is Guid productId)
    {
        var linked = await db.Products.SingleOrDefaultAsync(x => x.HomeId == homeId && x.Id == productId);
        if (linked is not null && SameShoppingText(linked.Unit, item.Unit)) product = linked;
    }
    var name = item.Name.ToLowerInvariant();
    var unit = item.Unit.ToLowerInvariant();
    product ??= db.Products.Local.FirstOrDefault(x => x.HomeId == homeId &&
        SameShoppingText(x.Name, item.Name) && SameShoppingText(x.Unit, item.Unit));
    product ??= await db.Products.FirstOrDefaultAsync(x => x.HomeId == homeId && x.Name.ToLower() == name && x.Unit.ToLower() == unit);
    if (product is null && allowCompatibleUnits)
    {
        var byName = await db.Products.Where(x => x.HomeId == homeId && x.Name.ToLower() == name).ToListAsync();
        var matches = byName.Concat(db.Products.Local.Where(x => x.HomeId == homeId && SameShoppingText(x.Name, item.Name)))
            .DistinctBy(x => x.Id).Where(x => MenuIngredients.UnitsAreCompatible(x.Unit, item.Unit)).Take(2).ToArray();
        if (matches.Length == 1) product = matches[0];
    }
    if (product is null)
    {
        product = new Product
        {
            HomeId = homeId, CreatedById = userId, Name = item.Name, Unit = item.Unit,
            Category = NormalizeProductCategory(item.Category, item.Name),
        };
        db.Products.Add(product);
    }
    item.ProductId = product.Id;
    var quantity = allowCompatibleUnits ? MenuIngredients.ConvertMatchedQuantity(item.Quantity, item.Unit, product.Unit) : item.Quantity;
    product.Quantity += quantity;
    db.InventoryMovements.Add(new InventoryMovement
    {
        HomeId = homeId, CreatedById = userId, ProductId = product.Id, QuantityDelta = quantity,
        ResultingQuantity = product.Quantity, Reason = reason, IdempotencyKey = idempotencyKey,
    });
    item.IsReceived = true;
}
static string NormalizeProductCategory(string? category,string name)
{
    var allowed=new[]{"Alimentación","Limpieza","Huerto y jardín","Mascotas","Papelería","Baño e higiene","Cocina y menaje","Bebé y familia","Salud y botiquín","Bricolaje y herramientas","Otros"};
    var selected=allowed.FirstOrDefault(x=>x.Equals(category?.Trim(),StringComparison.OrdinalIgnoreCase));
    if(selected is not null)return selected;
    var normalized=name.ToLowerInvariant();
    if(new[]{"martillo","destornillador","taladro","broca","tornillo","alicate","arandela","tuerca","taco de pared","tacos de pared","llave allen","llave inglesa","lija","barniz","brocha","bombilla","cinta aislante","regleta","cúter","sargento","cinta métrica","pintura blanca","masilla para pared","silicona para juntas"}.Any(normalized.Contains))return "Bricolaje y herramientas";
    if(new[]{"detergente","lejía","lavavajillas","bayeta","esponja","limpiador","desinfectante","suavizante","escoba","fregona"}.Any(normalized.Contains))return "Limpieza";
    if(new[]{"semilla","abono","tierra","maceta","planta","regadera","huerto","jardín"}.Any(normalized.Contains))return "Huerto y jardín";
    if(new[]{"pienso","perro","gato","mascota","arena de gato"}.Any(normalized.Contains))return "Mascotas";
    if(new[]{"champú","gel de baño","pasta dental","cepillo dental","papel higiénico","desodorante"}.Any(normalized.Contains))return "Baño e higiene";
    if(new[]{"papel","bolígrafo","lapiz","lápiz","cuaderno","carpeta","rotulador","tijeras"}.Any(normalized.Contains))return "Papelería";
    return "Alimentación";
}
static bool IsValidCorrelationId(string? value) => value is { Length: > 0 and <= 64 }
    && value.All(character => char.IsAsciiLetterOrDigit(character) || character is '-' or '_' or '.');
static CreatedRefreshToken CreateRefreshToken(Guid userId, Guid? familyId, int refreshTokenDays)
{
    var rawToken = Base64UrlEncoder.Encode(RandomNumberGenerator.GetBytes(64));
    return new CreatedRefreshToken(rawToken, new RefreshToken
    {
        UserId = userId,
        FamilyId = familyId ?? Guid.NewGuid(),
        TokenHash = HashOpaqueToken(rawToken),
        ExpiresAt = DateTimeOffset.UtcNow.AddDays(refreshTokenDays)
    });
}
static string HashOpaqueToken(string token) =>
    Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(token)));
static object CreateAuthResponse(User user, string refreshToken, string jwtKey, int accessTokenMinutes)
{
    var claims = new[]
    {
        new Claim(JwtRegisteredClaimNames.Sub, user.Id.ToString()),
        new Claim(JwtRegisteredClaimNames.Email, user.Email),
        new Claim("ver", user.TokenVersion.ToString())
    };
    var expiresAt = DateTime.UtcNow.AddMinutes(accessTokenMinutes);
    var token = new JwtSecurityToken(
        "HomeManager", "HomeManager.Mobile", claims, expires: expiresAt,
        signingCredentials: new SigningCredentials(
            new SymmetricSecurityKey(Encoding.UTF8.GetBytes(jwtKey)), SecurityAlgorithms.HmacSha256));
    return new
    {
        accessToken = new JwtSecurityTokenHandler().WriteToken(token),
        refreshToken,
        expiresIn = accessTokenMinutes * 60,
        user = new { user.Id, user.Name, user.Email }
    };
}
static TaskBoardTemplateCard[]? TaskBoardTemplateCards(string? template)
{
    if(string.IsNullOrWhiteSpace(template))return [];
    return template.Trim().ToLowerInvariant() switch
    {
        "daily" =>
        [
            new("Ventilar y hacer las camas","Empezar el día dejando los dormitorios listos.",["Abrir ventanas","Hacer las camas","Recoger ropa"]),
            new("Recoger la cocina","Dejar despejadas las superficies principales.",["Guardar vajilla","Limpiar encimera","Revisar basura"]),
            new("Revisar ropa y lavadoras","Comprobar si hace falta poner, tender o recoger ropa.",[]),
            new("Orden rápido de la casa","Dedicar unos minutos a devolver cada cosa a su sitio.",[]),
            new("Preparar el día siguiente","Dejar listas las cosas importantes de mañana.",["Revisar agenda","Preparar mochilas o bolsos","Dejar ropa preparada"])
        ],
        "weekly" =>
        [
            new("Planificar el menú semanal","Decidir las comidas principales antes de comprar.",[]),
            new("Preparar la lista de compra","Revisar despensa, nevera e inventario.",["Revisar faltantes","Añadir productos habituales","Comprobar cantidades"]),
            new("Cambiar sábanas y toallas",null,[]),
            new("Limpieza general","Repaso semanal de las zonas principales.",["Baños","Cocina","Suelos","Polvo"]),
            new("Revisar la agenda familiar","Comprobar citas, tareas y necesidades de la próxima semana.",[])
        ],
        "cleaning" =>
        [
            new("Limpiar la cocina",null,["Encimera y fregadero","Placa y electrodomésticos","Suelo"]),
            new("Limpiar los baños",null,["Lavabo y espejo","Ducha o bañera","Inodoro","Suelo"]),
            new("Aspirar y fregar suelos",null,[]),
            new("Quitar el polvo","Repasar muebles, estanterías y superficies.",[]),
            new("Organizar la lavandería",null,["Separar ropa","Poner lavadora","Tender o secar","Guardar ropa"])
        ],
        "project" =>
        [
            new("Definir el objetivo","Concretar qué resultado queremos conseguir.",[]),
            new("Preparar materiales","Hacer inventario y conseguir lo necesario.",[]),
            new("Repartir responsabilidades","Asignar cada parte del proyecto.",[]),
            new("Ejecutar el trabajo","Completar las acciones principales.",[]),
            new("Revisar el resultado","Comprobar pendientes y dar el proyecto por terminado.",[])
        ],
        _ => null
    };
}
static async Task DeleteHomesDataAsync(AppDbContext db, Guid[] homeIds, CancellationToken cancellationToken)
{
    await db.Reminders.Where(x => homeIds.Contains(x.HomeId)).ExecuteDeleteAsync(cancellationToken);
    await db.DocumentPermissions.Where(x => homeIds.Contains(x.HomeId)).ExecuteDeleteAsync(cancellationToken);
    await db.Documents.Where(x => homeIds.Contains(x.HomeId)).ExecuteDeleteAsync(cancellationToken);
    await db.IssueAttachments.Where(x => homeIds.Contains(x.HomeId)).ExecuteDeleteAsync(cancellationToken);
    await db.HouseholdIssues.Where(x => homeIds.Contains(x.HomeId)).ExecuteDeleteAsync(cancellationToken);
    await db.BudgetEntries.Where(x => homeIds.Contains(x.HomeId)).ExecuteDeleteAsync(cancellationToken);
    await db.ShoppingListItems.Where(x => homeIds.Contains(x.ShoppingList.HomeId)).ExecuteDeleteAsync(cancellationToken);
    await db.ShoppingReceiptImports.Where(x => homeIds.Contains(x.HomeId)).ExecuteDeleteAsync(cancellationToken);
    await db.ShoppingLists.Where(x => homeIds.Contains(x.HomeId)).ExecuteDeleteAsync(cancellationToken);
    await db.InventoryBatches.Where(x => homeIds.Contains(x.HomeId)).ExecuteDeleteAsync(cancellationToken);
    await db.InventoryMovements.Where(x => homeIds.Contains(x.HomeId)).ExecuteDeleteAsync(cancellationToken);
    await db.RecipeIngredients.Where(x => homeIds.Contains(x.Recipe.HomeId)).ExecuteDeleteAsync(cancellationToken);
    await db.Meals.Where(x => homeIds.Contains(x.HomeId)).ExecuteDeleteAsync(cancellationToken);
    await db.MealTemplates.Where(x => homeIds.Contains(x.HomeId)).ExecuteDeleteAsync(cancellationToken);
    await db.Recipes.Where(x => homeIds.Contains(x.HomeId)).ExecuteDeleteAsync(cancellationToken);
    await db.Products.Where(x => homeIds.Contains(x.HomeId)).ExecuteDeleteAsync(cancellationToken);
    await db.TaskChecklistItems.Where(x => homeIds.Contains(x.Task.HomeId)).ExecuteDeleteAsync(cancellationToken);
    await db.Tasks.Where(x => homeIds.Contains(x.HomeId)).ExecuteDeleteAsync(cancellationToken);
    await db.TaskBoards.Where(x => homeIds.Contains(x.HomeId)).ExecuteDeleteAsync(cancellationToken);
    await db.Events.Where(x => homeIds.Contains(x.HomeId)).ExecuteDeleteAsync(cancellationToken);
    await db.HomeInvitations.Where(x => homeIds.Contains(x.HomeId)).ExecuteDeleteAsync(cancellationToken);
    await db.HomeMembers.Where(x => homeIds.Contains(x.HomeId)).ExecuteDeleteAsync(cancellationToken);
    await db.Homes.Where(x => homeIds.Contains(x.Id)).ExecuteDeleteAsync(cancellationToken);
}
static void TryDeleteHomeStorage(string root, Guid homeId, ILogger logger)
{
    try
    {
        var resolvedRoot = Path.GetFullPath(root).TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
        var directory = Path.GetFullPath(Path.Combine(root, homeId.ToString("N")));
        if (!directory.StartsWith(resolvedRoot, StringComparison.OrdinalIgnoreCase))
            throw new InvalidOperationException("La ruta del hogar queda fuera del almacenamiento privado.");
        if (Directory.Exists(directory)) Directory.Delete(directory, recursive: true);
    }
    catch (Exception exception)
    {
        logger.LogError(exception, "No se pudo borrar el almacenamiento privado del hogar {HomeId}.", homeId);
    }
}
static void TryDeleteFileAndEmptyParent(string path, ILogger logger)
{
    try
    {
        if (File.Exists(path)) File.Delete(path);
        var directory = Path.GetDirectoryName(path);
        if (directory is not null && Directory.Exists(directory) && !Directory.EnumerateFileSystemEntries(directory).Any())
            Directory.Delete(directory);
    }
    catch (Exception exception)
    {
        logger.LogError(exception, "No se pudo borrar el archivo privado {Path}.", path);
    }
}
public partial class Program { }
internal sealed class ReadOnlyOperation;
public record UpdateProductCategoryRequest(string Category);
public record UpdateProductDetailsRequest(string Name, string? Location, decimal MinimumQuantity, string? Category);
public record CreatedRefreshToken(string RawToken, RefreshToken Entity); public record RegisterRequest(string Name,string Email,string Password); public record LoginRequest(string Email,string Password); public record RefreshSessionRequest(string RefreshToken); public record PasswordResetRequest(string Email); public record PasswordResetConfirmRequest(string Token,string NewPassword); public record UpdateProfileRequest(string Name,string Email,string CurrentPassword); public record ChangePasswordRequest(string CurrentPassword,string NewPassword); public record DeleteAccountRequest(string Password,string Confirmation); public record CreateHomeRequest(string Name,string? TimeZone); public record InviteRequest(string Email); public record UpdateMemberRoleRequest(string Role); public record PushDeviceRequest(string ExpoPushToken,string Platform); public record CreateReminderRequest(string TargetType,Guid TargetId,DateTimeOffset ScheduledAt,string IdempotencyKey);
public record ShoppingBatchRequest(string Name, string IdempotencyKey, Guid? SourceListId, ShoppingBatchRow[] Items);
public record ShoppingBatchRow(Guid Id, decimal Quantity);
internal record ShoppingBatchProduct(Guid Id, Guid? ProductId, string Name, string Unit, string? Category);
public record TaskBoardTemplateCard(string Title,string? Description,string[] Checklist); public record CreateTaskBoardRequest(string Name,string? Description,string? Template=null); public record AssignTaskBoardRequest(Guid? BoardId); public record CreateTaskRequest(string Title,string? Description,DateTimeOffset? DueAt,string? Priority,Guid? AssignedUserId,string[]? Checklist,Guid? BoardId=null, int? RepeatEveryDays=null, DateOnly? RoutineDate=null, TimeOnly? RoutineTime=null, Guid[]? RotationUserIds=null); public record UpdateTaskRequest(string? Title,string? Description,DateTimeOffset? DueAt,string? Priority,string? Status,Guid? AssignedUserId, DateOnly? PostponeTo=null, bool StopRecurrence=false, Guid[]? RotationUserIds=null); public record AddChecklistItemRequest(string Title); public record ToggleChecklistItemRequest(bool IsCompleted); public record CreateEventRequest(string Title,DateTimeOffset StartsAt,DateTimeOffset? EndsAt,bool IsPrivate=false); public record CreateMealRequest(string Title,string MealType,DateOnly PlannedFor,Guid? RecipeId=null,CreateRecipeRequest? BaseRecipe=null,int? Servings=null,string? CreationKey=null); public record CreateProductRequest(string Name,decimal Quantity,string Unit,decimal MinimumQuantity,string? Location,string? Barcode=null,string? Category=null); public record AssignBarcodeRequest(string Barcode); public record CreateShoppingListRequest(string Name); public record RecipeIngredientRequest(string Name,decimal Quantity,string Unit,Guid? ProductId); public record CreateRecipeRequest(string Name,string? Description,int Servings,int PreparationMinutes,RecipeIngredientRequest[] Ingredients,int? KilocaloriesPerServing=null,string? Diet=null); public record InventoryMovementRequest(decimal QuantityDelta,string Reason,string IdempotencyKey,bool UseBatches=false); public record CreateInventoryBatchRequest(decimal Quantity,DateOnly ExpiresOn,string? LotCode,string? Location,string IdempotencyKey); public record ConsumeInventoryBatchRequest(decimal Quantity,string IdempotencyKey); public record CreateShoppingItemRequest(string Name,decimal Quantity,string Unit,Guid? ProductId,string? Category=null); public record UpdateShoppingItemRequest(bool IsPurchased,decimal? ActualPrice,string? BudgetCategory=null,bool ConfirmReceipt=false,string? Name=null,decimal? Quantity=null,string? Unit=null); public record ReceiveShoppingListRequest(string IdempotencyKey); public record CreateBudgetEntryRequest(string Type,string Category,string Description,decimal Amount,DateOnly OccurredOn,string? Notes); public record CreateIssueRequest(string Title,string? Description,string? Location,string? Priority,Guid? AssignedUserId); public record UpdateIssueRequest(string? Status,Guid? AssignedUserId); public record UpdateDocumentAccessRequest(bool IsPrivate,Guid[] AllowedUserIds);
static class ClaimsExtensions
{
    public static Guid UserId(this ClaimsPrincipal principal)
    {
        var value = principal.FindFirstValue(JwtRegisteredClaimNames.Sub)
            ?? principal.FindFirstValue(ClaimTypes.NameIdentifier);

        return Guid.TryParse(value, out var userId)
            ? userId
            : throw new UnauthorizedAccessException("El token no contiene un identificador de usuario válido.");
    }
}

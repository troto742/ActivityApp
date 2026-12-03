using System.Net;
using System.Net.Mail;

namespace HomeManager.Api;

public interface IPasswordResetDelivery
{
    Task SendAsync(string email, string resetLink, CancellationToken cancellationToken);
}

public sealed class PasswordResetDelivery(
    IConfiguration configuration,
    IWebHostEnvironment environment,
    ILogger<PasswordResetDelivery> logger) : IPasswordResetDelivery
{
    public async Task SendAsync(
        string email,
        string resetLink,
        CancellationToken cancellationToken)
    {
        if (environment.IsDevelopment() || environment.IsEnvironment("Testing"))
        {
            logger.LogInformation(
                "Enlace de recuperación de desarrollo para {Email}: {ResetLink}",
                email,
                resetLink);
            return;
        }

        var host = configuration["PasswordReset:Smtp:Host"];
        var from = configuration["PasswordReset:Smtp:From"];
        if (string.IsNullOrWhiteSpace(host) || string.IsNullOrWhiteSpace(from))
            throw new InvalidOperationException(
                "PasswordReset:Smtp:Host y PasswordReset:Smtp:From son obligatorios en producción.");

        using var message = new MailMessage(from, email)
        {
            Subject = "Recupera tu contraseña de Home Manager",
            Body = $"Abre este enlace para elegir una contraseña nueva. Caduca pronto y solo puede usarse una vez:\n\n{resetLink}",
            IsBodyHtml = false
        };
        using var client = new SmtpClient(
            host,
            configuration.GetValue("PasswordReset:Smtp:Port", 587))
        {
            EnableSsl = configuration.GetValue("PasswordReset:Smtp:EnableSsl", true)
        };
        var username = configuration["PasswordReset:Smtp:Username"];
        var password = configuration["PasswordReset:Smtp:Password"];
        if (!string.IsNullOrWhiteSpace(username))
            client.Credentials = new NetworkCredential(username, password);
        await client.SendMailAsync(message, cancellationToken);
    }
}

using System.Buffers.Binary;
using System.ComponentModel;
using System.Diagnostics;

namespace HomeManager.Api;

internal static class ReceiptOcr
{
    public const int MaxBytes = 8 * 1024 * 1024;
    private static readonly SemaphoreSlim Workers = new(2);

    public static async Task<IResult> Read(IFormFile file, IConfiguration configuration, ILogger logger, CancellationToken cancellationToken)
    {
        if (file.Length is <= 0 or > MaxBytes)
            return Results.BadRequest(new { message = "Elige una imagen JPG o PNG de hasta 8 MB." });
        if (!await Workers.WaitAsync(0, cancellationToken))
            return Results.StatusCode(StatusCodes.Status429TooManyRequests);

        try
        {
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
            timeout.CancelAfter(TimeSpan.FromSeconds(20));
            await using var memory = new MemoryStream((int)file.Length);
            await file.CopyToAsync(memory, timeout.Token);
            if (!HasSupportedDimensions(memory.GetBuffer().AsSpan(0, (int)memory.Length)))
                return Results.BadRequest(new { message = "Elige un JPG o PNG válido de hasta 24 megapíxeles." });

            var start = new ProcessStartInfo
            {
                FileName = configuration["ReceiptOcr:Executable"] ?? "tesseract",
                UseShellExecute = false, CreateNoWindow = true,
                RedirectStandardInput = true, RedirectStandardOutput = true, RedirectStandardError = true,
            };
            foreach (var argument in new[] { "stdin", "stdout", "-l", "spa+eng", "--psm", "6" })
                start.ArgumentList.Add(argument);
            start.Environment["OMP_THREAD_LIMIT"] = "1";
            using var process = new Process { StartInfo = start };
            try
            {
                process.Start();
                var output = process.StandardOutput.ReadToEndAsync(timeout.Token);
                var errors = process.StandardError.ReadToEndAsync(timeout.Token);
                memory.Position = 0;
                await memory.CopyToAsync(process.StandardInput.BaseStream, timeout.Token);
                process.StandardInput.Close();
                await process.WaitForExitAsync(timeout.Token);
                await errors;
                var text = await output;
                if (process.ExitCode != 0)
                    return Results.UnprocessableEntity(new { message = "No se pudo leer la imagen. Puedes cambiar la foto o introducir los productos a mano." });
                return Results.Ok(ReceiptText.Parse(text));
            }
            catch (Win32Exception error)
            {
                logger.LogWarning("No se pudo iniciar el lector de tickets (error {Code}).", error.NativeErrorCode);
                return Results.Json(new { message = "El lector de tickets no está disponible. Puedes revisar el ticket a mano." },
                    statusCode: StatusCodes.Status503ServiceUnavailable);
            }
            catch (IOException)
            {
                return Results.UnprocessableEntity(new { message = "No se pudo leer la imagen del ticket." });
            }
            finally
            {
                try { if (!process.HasExited) process.Kill(entireProcessTree: true); }
                catch (InvalidOperationException) { }
            }
        }
        catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested)
        {
            return Results.Json(new { message = "La lectura tardó demasiado. Prueba con una foto más nítida." },
                statusCode: StatusCodes.Status504GatewayTimeout);
        }
        finally
        {
            Workers.Release();
        }
    }

    private static bool HasSupportedDimensions(ReadOnlySpan<byte> image)
    {
        if (image.Length >= 24 && image[..8].SequenceEqual(new byte[] { 137, 80, 78, 71, 13, 10, 26, 10 }) &&
            image[12..16].SequenceEqual("IHDR"u8))
            return ValidSize(BinaryPrimitives.ReadUInt32BigEndian(image[16..20]), BinaryPrimitives.ReadUInt32BigEndian(image[20..24]));
        if (image.Length < 4 || image[0] != 0xff || image[1] != 0xd8) return false;
        var index = 2;
        while (index + 3 < image.Length && image[index++] == 0xff)
        {
            while (index < image.Length && image[index] == 0xff) index++;
            if (index + 2 >= image.Length) break;
            var marker = image[index++];
            var size = BinaryPrimitives.ReadUInt16BigEndian(image[index..]);
            if (size < 2 || index + size > image.Length) return false;
            if (marker is 0xc0 or 0xc1 or 0xc2 or 0xc3 or 0xc5 or 0xc6 or 0xc7 or 0xc9 or 0xca or 0xcb or 0xcd or 0xce or 0xcf)
                return size >= 7 && ValidSize(BinaryPrimitives.ReadUInt16BigEndian(image[(index + 5)..]),
                    BinaryPrimitives.ReadUInt16BigEndian(image[(index + 3)..]));
            index += size;
        }
        return false;
    }

    private static bool ValidSize(uint width, uint height) =>
        width is > 0 and <= 12_000 && height is > 0 and <= 12_000 && (long)width * height <= 24_000_000;
}

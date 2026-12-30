using System.Globalization;
using System.Text.RegularExpressions;

namespace HomeManager.Api;

internal static partial class ReceiptText
{
    private static readonly string[] DateFormats = ["d/M/yyyy", "d-M-yyyy", "d/M/yy", "d-M-yy", "yyyy-MM-dd"];

    public static ParsedReceipt Parse(string text)
    {
        var lines = text.Split('\n').Select(line => Spaces().Replace(line.Trim(), " "))
            .Where(line => line.Length is > 0 and <= 200).Take(250).ToArray();
        var items = new List<ParsedReceiptLine>();
        string? merchant = null;
        DateOnly? occurredOn = null;
        decimal? reportedTotal = null;
        string? precedingName = null;
        foreach (var line in lines)
        {
            var date = TicketDate().Match(line);
            if (occurredOn is null && date.Success && DateOnly.TryParseExact(date.Value, DateFormats,
                CultureInfo.InvariantCulture, DateTimeStyles.None, out var parsedDate))
                occurredOn = parsedDate;

            var price = EndingPrice().Match(line);
            var hasPrice = price.Success && Money(price.Groups["amount"].Value, out _);
            var label = (hasPrice ? line[..price.Index] : line).Trim(' ', ':', '-', '€');
            if (hasPrice && TotalLabel().IsMatch(label))
            {
                if (Money(price.Groups["amount"].Value, out var total) && total >= 0) reportedTotal = total;
                precedingName = null;
                continue;
            }
            if (Metadata().IsMatch(label) || (!hasPrice && date.Success))
            {
                precedingName = null;
                continue;
            }
            if (!hasPrice)
            {
                precedingName = label.Any(char.IsLetter) ? label : null;
                // The first short line before prices often contains the shop name.
                if (merchant is null && items.Count == 0 && precedingName is { Length: >= 2 and <= 70 })
                    merchant = precedingName;
                continue;
            }
            if (!Money(price.Groups["amount"].Value, out var lineTotal) || lineTotal < 0) continue;

            label = LeadingCode().Replace(label, "");
            var amount = QuantityTail().Match(label);
            if (!amount.Success) amount = QuantityHead().Match(label);
            var quantity = 1m;
            var unit = "unidad";
            if (amount.Success && decimal.TryParse(amount.Groups["quantity"].Value.Replace(',', '.'),
                NumberStyles.AllowDecimalPoint, CultureInfo.InvariantCulture, out var parsedQuantity) &&
                parsedQuantity is > 0 and <= 100_000)
            {
                quantity = parsedQuantity;
                unit = amount.Groups["unit"].Value.ToLowerInvariant() switch
                {
                    "kg" => "kg", "g" => "g", "l" => "l", "ml" => "ml", _ => "unidad",
                };
                label = label.Remove(amount.Index, amount.Length).Trim(' ', ':', '-', '€');
                if (label.Length == 0 && precedingName != merchant) label = precedingName ?? "";
            }
            precedingName = null;
            if (label.Length is < 1 or > 120 || !label.Any(char.IsLetter)) continue;
            var needsReview = amount.Groups["unitPrice"].Success && Money(amount.Groups["unitPrice"].Value, out var unitPrice) &&
                Math.Abs(quantity * unitPrice - lineTotal) > 0.02m;
            items.Add(new ParsedReceiptLine(label, quantity, unit, lineTotal, needsReview));
            if (items.Count == 100) break;
        }
        return new ParsedReceipt(merchant, occurredOn, reportedTotal, items);
    }

    private static bool Money(string value, out decimal amount)
    {
        var separator = Math.Max(value.LastIndexOf('.'), value.LastIndexOf(','));
        var normalized = value[..separator].Replace(".", "").Replace(",", "") + "." + value[(separator + 1)..];
        return decimal.TryParse(normalized, NumberStyles.AllowLeadingSign | NumberStyles.AllowDecimalPoint,
            CultureInfo.InvariantCulture, out amount);
    }

    [GeneratedRegex(@"\s+")] private static partial Regex Spaces();
    [GeneratedRegex(@"(?<![\d.,])(?<amount>-?\d{1,6}(?:[.,]\d{3})*[.,]\d{2})\s*(?:€|EUR)?(?:\s+[A-Z])?$", RegexOptions.IgnoreCase)]
    private static partial Regex EndingPrice();
    [GeneratedRegex(@"^(?:TOTAL(?:\s+(?:A PAGAR|COMPRA|TICKET|EUR|€))?|IMPORTE TOTAL|A PAGAR)\s*[:€]?$", RegexOptions.IgnoreCase)]
    private static partial Regex TotalLabel();
    [GeneratedRegex(@"^(?:SUBTOTAL|TOTAL|IVA\b|BASE IMPONIBLE|CUOTA\b|DESCUENTO|PROMOCI[ÓO]N|DTO\.?\s|PAGO|TARJETA|VISA|MASTERCARD|EFECTIVO|CAMBIO|ENTREGADO|TICKET\b|FACTURA\b|CAJA\b|FECHA\b|HORA\b|C[.]?[IF][.]?[FI]\b|NIF\b|CIF\b|TEL\b|GRACIAS|OPERACI[ÓO]N|AUTORIZACI[ÓO]N|CLIENTE\b|PUNTOS\b|WWW\.|HTTP)", RegexOptions.IgnoreCase)]
    private static partial Regex Metadata();
    [GeneratedRegex(@"\b(?:\d{1,2}[/-]\d{1,2}[/-]\d{2,4}|\d{4}-\d{2}-\d{2})\b")]
    private static partial Regex TicketDate();
    [GeneratedRegex(@"^\d{7,14}\s+")] private static partial Regex LeadingCode();
    [GeneratedRegex(@"(?:^|\s)(?<quantity>\d{1,5}(?:[.,]\d{1,3})?)\s*(?:(?<unit>kg|ml|g|l|uds?\.?|unidades?)\s*(?:[x×*]\s*(?<unitPrice>\d+[.,]\d{2})\s*(?:€\s*)?(?:/\s*(?:kg|g|ml|l))?)?|[x×*]\s*(?<unitPrice>\d+[.,]\d{2}))$", RegexOptions.IgnoreCase)]
    private static partial Regex QuantityTail();
    [GeneratedRegex(@"^(?<quantity>\d{1,5}(?:[.,]\d{1,3})?)\s*(?:(?<unit>kg|ml|g|l|uds?\.?|unidades?)\s+|[x×*]\s+)", RegexOptions.IgnoreCase)]
    private static partial Regex QuantityHead();
}

internal sealed record ParsedReceiptLine(string Name, decimal Quantity, string Unit, decimal LineTotal, bool NeedsReview);
internal sealed record ParsedReceipt(string? Merchant, DateOnly? OccurredOn, decimal? ReportedTotal, IReadOnlyList<ParsedReceiptLine> Lines);

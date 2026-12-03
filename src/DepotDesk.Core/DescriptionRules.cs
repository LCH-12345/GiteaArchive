using System.Text.RegularExpressions;

namespace DepotDesk.Core;

/// <summary>docs/03 §5：改动说明 trim 后至少 1 个字符，且不含任何空白字符。</summary>
public static class DescriptionRules
{
    private static readonly Regex Whitespace = new(@"\s", RegexOptions.Compiled);

    public static bool IsValid(string? description)
    {
        var value = (description ?? "").Trim();
        return value.Length >= 1 && !Whitespace.IsMatch(value);
    }

    /// <summary>前端显示用的错误文案；null 表示通过。</summary>
    public static string? Validate(string? description)
    {
        if (string.IsNullOrWhiteSpace(description)) return "请填写改动说明";
        if (Whitespace.IsMatch(description.Trim())) return "改动说明不能包含空格或换行";
        return null;
    }
}

using DepotDesk.Core;
using Xunit;

namespace DepotDesk.Tests;

public class DescriptionRulesTests
{
    [Theory]
    [InlineData("修复登录跳转")]
    [InlineData("x")]
    [InlineData("  abc  ")]
    public void IsValid_AcceptsOneNonWhitespaceToken(string value)
    {
        Assert.True(DescriptionRules.IsValid(value));
        Assert.Null(DescriptionRules.Validate(value));
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("   ")]
    [InlineData("a b")]
    [InlineData("a\tb")]
    [InlineData("a\nb")]
    [InlineData("a\r\nb")]
    public void IsValid_RejectsEmptyOrWhitespace(string? value)
    {
        Assert.False(DescriptionRules.IsValid(value));
        Assert.NotNull(DescriptionRules.Validate(value));
    }
}

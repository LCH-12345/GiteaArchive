using DepotDesk.Core;
using Xunit;

namespace DepotDesk.Tests;

public class PathRulesTests
{
    [Theory]
    [InlineData(@"D:\A\B\C\E.txt", @"C:\", "A/B/C/E.txt")]
    [InlineData(@"D:\A\B\C\E.txt", null, "A/B/C/E.txt")]
    [InlineData(@"D:\A\B\C\E.txt", @"D:\A", "B/C/E.txt")]
    [InlineData(@"D:/A/B/C/E.txt", @"D:\A\", "B/C/E.txt")]
    [InlineData(@"D:\A\B\C\E.txt", @"E:\Work", "A/B/C/E.txt")]
    public void RepoPathFromSource_StripsRootOrDrive(string source, string? root, string expected)
    {
        Assert.Equal(expected, PathRules.RepoPathFromSource(source, root));
    }

    [Fact]
    public void NormalizeRoot_AddsDriveSeparatorAndTrailingSlash()
    {
        var normalized = PathRules.NormalizeRoot("D:");
        Assert.True(Path.IsPathRooted(normalized));
        Assert.EndsWith("\\", normalized);
        Assert.Equal("D:\\", normalized);
    }

    [Fact]
    public void NormalizeRoot_RejectsRelative()
    {
        Assert.Throws<PathRuleException>(() => PathRules.NormalizeRoot("relative\\dir"));
        Assert.Throws<PathRuleException>(() => PathRules.NormalizeRoot("  "));
    }

    [Theory]
    [InlineData("../evil.txt")]
    [InlineData("a/../../evil.txt")]
    [InlineData(@"..\..\evil.txt")]
    public void ResolveTarget_RejectsEscape(string repoPath)
    {
        Assert.Throws<PathRuleException>(() => PathRules.ResolveTarget(@"C:\Work", repoPath));
    }

    [Fact]
    public void ResolveTarget_JoinsUnderRoot()
    {
        var root = Path.Combine(Path.GetTempPath(), "depotdesk-pathrule");
        var target = PathRules.ResolveTarget(root, "pages/index.html");
        Assert.StartsWith(PathRules.NormalizeRoot(root), target, StringComparison.OrdinalIgnoreCase);
        Assert.EndsWith(Path.Combine("pages", "index.html"), target, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public void NormalizeRelative_UnifiesSeparators()
    {
        Assert.Equal("a/b/c.txt", PathRules.NormalizeRelative("a//b\\c.txt"));
        Assert.Throws<PathRuleException>(() => PathRules.NormalizeRelative("a:b/c.txt"));
        Assert.Throws<PathRuleException>(() => PathRules.NormalizeRelative("a/./c.txt"));
    }

    [Fact]
    public void IsUnderRoot_ComparesProperPrefix()
    {
        var root = Path.Combine(Path.GetTempPath(), "depotdesk-under");
        var child = Path.Combine(root, "x.txt");
        Assert.True(PathRules.IsUnderRoot(root, child));
        Assert.False(PathRules.IsUnderRoot(root, root));
        Assert.False(PathRules.IsUnderRoot(root, root + "-other\\x.txt"));
    }
}

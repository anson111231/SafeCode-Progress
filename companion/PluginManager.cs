using System.Reflection;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace ProgressTools;

// The two desktop packages carry the exact same embedded marketplace. Only the
// official CLI may install/enable it. Do not edit ~/.claude/settings.json here.
internal sealed class PluginManager
{
    private const string Market = "safecode-extensions";
    private const string Name = "safecode-progress";
    private const string Plugin = Name + "@" + Market;
    private readonly string root, source, cli;
    private readonly string? sandbox;
    internal static string CurrentVersion => "0.2.0";
    internal static Version EngineVersion(string text)
    {
        var m=Regex.Match(text,@"^(?<ver>\d+\.\d+\.\d+)(?:\s|$)");
        if (!m.Success || !Version.TryParse(m.Groups["ver"].Value,out var version) || version < new Version(2,1,286))
            throw new InvalidOperationException("Claude Code 版本无法确认或过旧。请先更新 Claude Desktop。");
        return version;
    }
    private static IEnumerable<string> Candidates()
    {
        string exe = OperatingSystem.IsWindows() ? "claude.exe" : "claude";
        var roots=new List<string> { Path.Combine(Locations.Support,"Claude-3p"), Path.Combine(Locations.Support,"Claude") };
        if (OperatingSystem.IsWindows())
        {
            foreach (var app in new[] { "Claude-3p", "Claude" })
            {
                foreach (var family in Locations.Families)
                    foreach (string leaf in new[] { "Local", "Roaming" })
                        roots.Add(Path.Combine(Locations.Support,"Packages",family,"LocalCache",leaf,app));
                var roaming=Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData);
                if (Path.IsPathFullyQualified(roaming)) roots.Add(Path.Combine(roaming,app));
            }
        }
        foreach (var r in roots.Where(Path.IsPathFullyQualified))
        {
            var versions=Locations.Children(Path.Combine(r,"claude-code"))
                .Where(v=>Version.TryParse(Path.GetFileName(v),out _)).OrderByDescending(v=>Version.Parse(Path.GetFileName(v)));
            foreach (var folder in versions)
            {
                foreach (var bin in Locations.Children(folder).Append(folder))
                {
                    if (OperatingSystem.IsMacOS()) yield return Path.Combine(bin,"claude.app/Contents/MacOS/claude");
                    yield return Path.Combine(bin,exe);
                }
            }
        }
        if (Path.IsPathFullyQualified(Locations.Home)) yield return Path.Combine(Locations.Home,".local","bin",exe);
    }

    internal PluginManager(string? testHome=null)
    {
        sandbox=testHome;
        root=Path.Combine(testHome??Locations.Support,"SafeCode-Progress");
        source=Path.Combine(root,"marketplace");
        if (testHome==null && Environment.GetEnvironmentVariable("CLAUDE_CONFIG_DIR") is {Length:>0} profile &&
            !IsHere(profile,Path.Combine(Locations.Home,".claude")))
            throw new IOException("检测到自定义的 Claude 配置目录。请在目标配置的插件管理中手动操作，未变更。");
        string? reason=null;
        string? engine=null;
        foreach (var candidate in Candidates().Distinct())
        {
            if (!File.Exists(candidate)) continue;
            reason=External.VerificationError(candidate,testHome!=null);
            if (reason==null) { engine=candidate; break; }
        }
        cli=engine ?? throw new IOException(reason ??
            (OperatingSystem.IsWindows() ? "W01 · " : "") +
            "未找到 Claude Code 引擎。请先在 Claude Desktop 中打开一次本地 Code 会话。");
        if (new DirectoryInfo(root).LinkTarget!=null || new DirectoryInfo(source).LinkTarget!=null)
            throw new IOException("目录已重定向，已取消操作。");
        if (OperatingSystem.IsWindows()) Directory.CreateDirectory(root);
        else Directory.CreateDirectory(root,UnixFileMode.UserRead|UnixFileMode.UserWrite|UnixFileMode.UserExecute);
        var version=External.Invoke(cli, ["--version"],cwd:root,sandbox:sandbox);
        if (version.Code!=0) throw new IOException("读取 Claude Code 版本失败。");
        Console.WriteLine("Claude Code " + EngineVersion(version.Text));
    }

    private string Call(params string[] args)
    {
        var result=External.Invoke(cli, new[]{"plugin"}.Concat(args), cwd:root, sandbox:sandbox);
        if (result.Code!=0) throw new IOException("Claude 插件管理操作失败（"+args[0]+"）。请在插件管理中检查版本、组织策略和市场来源。");
        return result.Text;
    }
    private static IEnumerable<JsonNode> ArrayItems(string json) =>
        JsonNode.Parse(json) is JsonArray a ? a.OfType<JsonObject>() : throw new IOException("插件清单格式已变化，已停用自动操作。");

    private static bool IsHere(string? path, string expected)
        => path!=null && Path.IsPathFullyQualified(path) &&
           string.Equals(Path.TrimEndingDirectorySeparator(Path.GetFullPath(path)), Path.GetFullPath(expected),
               OperatingSystem.IsWindows()?StringComparison.OrdinalIgnoreCase:StringComparison.Ordinal);
    private bool OwnMarket()
    {
        var entries=ArrayItems(Call("marketplace","list","--json")).Where(x=>x["name"]?.ToString()==Market).ToArray();
        if (entries.Length==0) return false;
        if (entries.Length != 1 || entries[0]["source"]?.ToString()!="directory" || !IsHere(entries[0]["path"]?.ToString(),source))
            throw new IOException("同名市场已指向其他目录或 GitHub，未改变该来源。请使用原来源更新。");
        return true;
    }
    private JsonNode? Installed()
    {
        var entries=ArrayItems(Call("list","--json")).Where(x=>x["id"]?.ToString()==Plugin).ToArray();
        if (entries.Any(x=>x["scope"]?.ToString()!="user") || entries.Length>1)
            throw new IOException("发现非用户级或重复安装，未更改。请通过原来的插件管理入口操作。");
        return entries.FirstOrDefault();
    }
    private static IEnumerable<(string path,byte[] data)> Files()
    {
        var asm = typeof(PluginManager).Assembly;
        foreach (var key in asm.GetManifestResourceNames().Where(x=>x.StartsWith("catalog/",StringComparison.Ordinal)))
        {
            using var input=asm.GetManifestResourceStream(key)!;
            using var bytes=new MemoryStream();
            input.CopyTo(bytes);
            yield return (key[8..],bytes.ToArray());
        }
    }
    private static bool Matches(string folder, bool pluginOnly=false) => Files().All(pair =>
    {
        const string prefix="plugins/"+Name+"/";
        if (pluginOnly && !pair.path.StartsWith(prefix,StringComparison.Ordinal)) return true;
        var path=Path.Combine(folder,pluginOnly?pair.path[prefix.Length..]:pair.path);
        var file=new FileInfo(path);
        if (!file.Exists || file.Length!=pair.data.Length || file.LinkTarget!=null) return false;
        for (var parent=file.Directory;parent!=null;parent=parent.Parent)
        {
            if (parent.LinkTarget!=null) return false;
            if (IsHere(parent.FullName,folder)) break;
        }
        return File.ReadAllBytes(path).AsSpan().SequenceEqual(pair.data);
    });
    private void VerifyInstallation()
    {
        var installed=Installed();
        if (!OwnMarket() || installed?["enabled"]?.GetValue<bool>()!=true ||
            installed["version"]?.ToString()!=CurrentVersion || !Matches(source))
            throw new IOException("插件未启用，或本地版本及文件尚未通过检查。");
        var folder=installed["readFromFolder"]?.ToString();
        if (!string.IsNullOrEmpty(folder))
        {
            if (!IsHere(folder,Path.Combine(source,"plugins",Name)))
                throw new IOException("Claude 的加载目录与安装记录不匹配。");
        }
        else if (installed["installPath"]?.ToString() is not string path ||
                 !Path.IsPathFullyQualified(path) || !Matches(path,true))
            throw new IOException("Claude 的插件缓存未通过检查，请重新安装。");
    }
    internal void Check()
    {
        VerifyInstallation();
        Console.WriteLine("已确认插件 " + CurrentVersion + " 的来源、文件、用户级安装和启用状态。");
        if (sandbox==null) Console.WriteLine("当前会话仍需单独验证。若启用了 allowManagedHooksOnly，个人插件无法运行。");
    }
    private void Validate(string stage)
    {
        if (!Matches(stage) || !File.Exists(Path.Combine(stage,".claude-plugin","marketplace.json")))
            throw new IOException("安装包缺少文件。");
        Call("validate","--strict",stage);
        var plugin=Path.Combine(stage,"plugins",Name);
        Call("validate","--strict",plugin);
        Call("test",plugin);
    }
    private void Register(bool existingMarket, bool installed)
    {
        if (!existingMarket) Call("marketplace","add",source,"--scope","user","--json");
        else Call("marketplace","update", Market,"--json");
        if (!installed) Call("install",Plugin,"--scope","user","--json");
        else
        {
            Call("update",Plugin,"--scope","user","--json");
            if (Installed()?["enabled"]?.GetValue<bool>() != true) Call("enable",Plugin,"--scope","user");
        }
    }
    internal void Install()
    {
        using var gate=new FileStream(Path.Combine(root,"action.lock"),FileMode.OpenOrCreate,FileAccess.Write,FileShare.None);
        var stage=Path.Combine(root,"staging-"+Guid.NewGuid().ToString("N"));
        var keep=Path.Combine(root,"backup-"+Guid.NewGuid().ToString("N"));
        var known=OwnMarket();
        var prior=Installed();
        if (prior!=null && !known) throw new IOException("该插件已由其他方式管理。请先在插件管理中检查原有来源。");
        if (prior!=null && Version.TryParse(prior["version"]?.ToString(),out var ver) && ver>Version.Parse(CurrentVersion))
            throw new IOException("本机插件版本更高，未自动降级。");
        if (Directory.Exists(source) && !File.Exists(Path.Combine(source,".claude-plugin","marketplace.json")))
            throw new IOException("发现同名目录，已停止以免覆盖其他文件。");
        try
        {
            foreach (var (path,data) in Files())
            {
                var dest=Path.Combine(stage,path);
                Directory.CreateDirectory(Path.GetDirectoryName(dest)!);
                File.WriteAllBytes(dest,data);
            }
            Validate(stage);
            if (Directory.Exists(source)) Directory.Move(source,keep);
            try
            {
                Directory.Move(stage,source);
                Register(known,prior!=null);
                VerifyInstallation();
            }
            catch
            {
                if (Directory.Exists(source)) Directory.Move(source,stage);
                if (Directory.Exists(keep)) Directory.Move(keep,source);
                try
                {
                    if (!known && OwnMarket()) Call("marketplace","remove",Market,"--scope","user","--json");
                    else if (known && Directory.Exists(source))
                    {
                        if (prior==null && Installed()!=null) Call("uninstall",Plugin,"--scope","user","--keep-data","--json");
                        Call("marketplace","update",Market,"--json");
                        if (prior!=null)
                        {
                            Call("update",Plugin,"--scope","user","--json");
                            if (prior["enabled"]?.GetValue<bool>()==false) Call("disable",Plugin,"--scope","user");
                        }
                    }
                }
                catch { Console.Error.WriteLine("自动恢复未完全确认，请在插件管理中检查。"); }
                throw;
            }
            if (Directory.Exists(keep)&&Matches(keep)) RemoveOwnFiles(keep);
            Console.WriteLine(sandbox==null ?
                "已核对本地插件 " + CurrentVersion + "，用户级已启用。请在允许个人插件的 Code 会话中检查输入框上方的进度栏。" :
                "隔离测试通过 · 安装并核对插件 " + CurrentVersion);
        }
        finally { if (Directory.Exists(stage)) RemoveOwnFiles(stage); }
    }

    private static void RemoveOwnFiles(string folder)
    {
        if(new DirectoryInfo(folder).LinkTarget!=null) return;
        foreach(var (path,data) in Files())
        {
            var target=Path.Combine(folder,path);
            var d=new DirectoryInfo(Path.GetDirectoryName(target)!);
            bool linked=false;
            for (var p=d; p!=null&&!IsHere(p.FullName,folder); p=p.Parent)
                if (p.LinkTarget!=null) linked=true;
            if (linked || !File.Exists(target) || new FileInfo(target).LinkTarget!=null ||
                !File.ReadAllBytes(target).AsSpan().SequenceEqual(data)) continue;
            File.Delete(target);
            while (d!=null && d.Exists && !d.EnumerateFileSystemInfos().Any())
            {
                var last=IsHere(d.FullName,folder);
                d.Delete();
                if (last) break;
                d=d.Parent;
            }
        }
    }

    internal void Remove()
    {
        using var gate=new FileStream(Path.Combine(root,"action.lock"),FileMode.OpenOrCreate,FileAccess.Write,FileShare.None);
        bool known=OwnMarket();
        if (Installed()!=null)
        {
            if (!known) throw new IOException("无法确认插件属于本地市场，未变更。");
            Call("uninstall",Plugin,"--scope","user","--keep-data","--json");
        }
        if (known) Call("marketplace","remove",Market,"--scope","user","--json");
        if (Installed()!=null || OwnMarket()) throw new IOException("插件卸载尚未确认。");
        if (Directory.Exists(source)) RemoveOwnFiles(source);
        Console.WriteLine(sandbox==null ? "已核对插件和本地市场均已移除。" :
            "隔离测试通过 · 已移除测试插件和临时市场，正式配置未改动。");
    }
}

using System.Text;
using System.Text.Json;
using System.Reflection;
using ProgressTools;

// Disposable child process used by the process I/O tests.
if (args.Length == 1)
{
    Console.OutputEncoding = new UTF8Encoding(false);
    if (args[0] == "--blocked") Thread.Sleep(10000);
    else if (args[0] == "--overflow") Console.Write(new string('x', 8 * 1024 * 1024 + 1));
    else if (args[0] == "--output")
    {
        for (int index=0;index<96;index++)
        {
            Console.Error.Write(new string('z',4096));
            Console.Write(new string('a',4096));
        }
        Console.Write("读完");
        Environment.ExitCode = 29;
    }
    else throw new ArgumentException();
    return;
}
(int Code,string Text) Child(string op, int timeout=15)
{
    var self = Environment.ProcessPath!;
    string[] flags = Path.GetFileNameWithoutExtension(self).Equals("dotnet",StringComparison.OrdinalIgnoreCase)
        ? [Assembly.GetExecutingAssembly().Location, op] : [op];
    return External.Invoke(self, flags, timeout:timeout);
}

int passed=0;
void Test(string title, Action action)
{
    action();
    Console.WriteLine("PASS  "+title);
    passed++;
}
void Assert(bool yes)
{
    if(!yes) throw new Exception("Assertion failed");
}
void Fails<T>(Action act) where T:Exception
{
    try { act(); } catch(T) { return; }
    throw new Exception("expected "+typeof(T));
}
Test("Version checks fail closed", ()=>{
    Assert(PluginManager.EngineVersion("2.1.358 (Claude Code)").Build==358);
    Fails<InvalidOperationException>(()=>PluginManager.EngineVersion("2.1.279"));
    Fails<InvalidOperationException>(()=>PluginManager.EngineVersion("unrecognized"));
});
Test("Read both pipes without deadlock; preserve Unicode and exit status", ()=>{
    for(int index=0;index<5;index++)
    {
        var reply=Child("--output");
        Assert(reply.Code==29 && reply.Text==new string('a',96*4096)+"读完");
    }
});
Test("An oversized CLI reply fails closed", ()=>Fails<IOException>(()=>Child("--overflow")));
Test("Command timeout tears down the test child", ()=>Fails<TimeoutException>(()=>Child("--blocked",1)));
Test("Only the two macOS system temp aliases are mapped for isolated fixtures", ()=>{
    foreach (var original in new[] {"/tmp/sc-check","/var/folders/sc-check"})
    {
        var alias = original.Split('/')[1];
        bool mapped=OperatingSystem.IsMacOS() &&
            new DirectoryInfo("/"+alias).ResolveLinkTarget(true)?.FullName=="/private/"+alias;
        Assert(Locations.ScratchPath(original)==(mapped?"/private"+original:original));
    }
    foreach (var other in new[] {"/example/sc-check","/private/tmp/sc-check","/tmp-backup/check","/variable/x"})
        Assert(Locations.ScratchPath(other)==other);
});
Test("Windows publisher policy requires both valid status and an exact publisher", ()=>{
    Assert(External.WindowsSignatureError(0,"\uFEFFAnthropic, PBC\r\n")==null);
    Assert(External.WindowsSignatureError(0,"Anthropic, Inc.")==null);
    foreach(var publisher in new[] {"Other","Untrusted Anthropic, PBC","Anthropic, PBC\nother","Anthropic, PBC Inc",""})
        Assert(External.WindowsSignatureError(0,publisher)!=null);
    Assert(External.WindowsSignatureError(21,"Anthropic, PBC")!.StartsWith("W02"));
    Assert(External.WindowsSignatureError(22,"Anthropic, PBC")!.StartsWith("W03"));
    Assert(External.WindowsSignatureError(0,"Company")!.StartsWith("W04"));
});

Test("The engine directory list ignores missing paths and linked directories", () => {
    var scratch=Directory.CreateTempSubdirectory("sc-progress-folders-");
    try
    {
        Assert(Locations.Children(Path.Combine(scratch.FullName, "absent")).Length==0);
        var direct = scratch.CreateSubdirectory("2.1.358");
        File.WriteAllText(Path.Combine(scratch.FullName,"note.txt"),"fixture");
        if (!OperatingSystem.IsWindows())
            Directory.CreateSymbolicLink(Path.Combine(scratch.FullName,"linked"),direct.FullName);
        var found=Locations.Children(scratch.FullName);
        Assert(found.Length==1 && found[0]==direct.FullName);
    }
    finally { scratch.Delete(true); }
});

Test("Only the exact progress marketplace is embedded in the manager", () => {
    var asm=typeof(PluginManager).Assembly;
    const string prefix="catalog/plugins/safecode-progress/";
    var allowed=new[] {
        "catalog/.claude-plugin/marketplace.json",
        prefix + ".claude-plugin/plugin.json", prefix + ".claude-plugin/icon.png",
        prefix + "README.md", prefix + "LICENSE", prefix + "hooks/hooks.json",
        prefix + "hooks/register.js", prefix + "hooks/activity.js", prefix + "tests/desktop.test.ts"
    };
    Assert(asm.GetManifestResourceNames().Order().SequenceEqual(allowed.Order()));
    foreach (var filename in allowed)
    {
        using var content=asm.GetManifestResourceStream(filename)!;
        using var bytes=new MemoryStream();
        content.CopyTo(bytes);
        Assert(bytes.Length>0 && bytes.ToArray().AsSpan().SequenceEqual(File.ReadAllBytes(filename["catalog/".Length..])));
    }
    using var metadata=JsonDocument.Parse(asm.GetManifestResourceStream(prefix+".claude-plugin/plugin.json")!);
    Assert(metadata.RootElement.GetProperty("name").GetString()=="safecode-progress");
    Assert(metadata.RootElement.GetProperty("version").GetString()==PluginManager.CurrentVersion);
    Assert(metadata.RootElement.GetProperty("license").GetString()=="MIT");
});

Console.WriteLine($"PASS  {passed} tests");

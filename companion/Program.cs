using System.Text;
using System.Text.Json;
using ProgressTools;

Console.OutputEncoding = new UTF8Encoding(false);
if (OperatingSystem.IsWindows())
    Console.WriteLine("  Windows x64 测试版 · 请先选择 7 做隔离测试，失败时不要安装。");
bool tested = false;

void RoundTrip()
{
    tested = false;
    var scratch = Directory.CreateTempSubdirectory("sc-progress-check-");
    try
    {
        Console.WriteLine("隔离验证 · 不修改正式插件配置");
        var installer = new PluginManager(Locations.ScratchPath(scratch.FullName));
        installer.Install();
        installer.Install();
        installer.Check();
        installer.Remove();
    }
    finally { scratch.Delete(true); }
    tested = true;
    Console.WriteLine("全部隔离测试通过 · 正式插件配置未改动。");
    Console.WriteLine("隔离测试仅验证安装流程。请在允许个人插件的本地 Code 会话中核对实际显示。");
}

void Run(string command)
{
    switch (command)
    {
        case "install":
            if (OperatingSystem.IsWindows() && !tested) RoundTrip();
            new PluginManager().Install();
            break;
        case "check": new PluginManager().Check(); break;
        case "remove": new PluginManager().Remove(); break;
        case "self-test": RoundTrip(); break;
        default: throw new ArgumentException("可用操作为 self-test / install / check / remove");
    }
}

bool TryRun(string operation)
{
    try { Run(operation); return true; }
    catch (JsonException)
    {
        Console.Error.WriteLine("插件清单格式无法识别，请核对本机 Claude Code 版本。未输出配置内容。");
    }
    catch (Exception e) { Console.Error.WriteLine(e.Message); }
    return false;
}

if (args.Length == 1) return TryRun(args[0]) ? 0 : 1;
if (args.Length != 0) return 2;
while (true)
{
    Console.WriteLine("\n  SafeCode Progress   " + PluginManager.CurrentVersion +
        (OperatingSystem.IsWindows() ? "   ·   Windows x64 测试版\n" : "   ·   Mac 版\n"));
    Console.WriteLine("  1  安装或更新进度插件        2  移除进度插件");
    Console.WriteLine("  7  隔离测试                  8  检查安装状态");
    Console.WriteLine("  0  退出");
    Console.WriteLine("\n  首次使用请先选 7。看到「全部隔离测试通过」后再选 1。");
    Console.Write("\n  请选择  >  ");
    var answer = Console.ReadLine()?.Trim();
    if (answer == null || answer == "0") return 0;
    var command = answer switch
    {
        "1" => "install", "2" => "remove", "7" => "self-test", "8" => "check", _ => ""
    };
    if (command == "")
    {
        Console.WriteLine("  请输入 1、2、7、8 或 0。");
        continue;
    }
    if (command is "install" or "remove")
    {
        Console.WriteLine(command == "install"
            ? "将通过本机 Claude Code 引擎为当前用户安装进度插件。请确认安装包来源可信。"
            : "将移除本工具安装的进度插件和本地市场。");
        Console.Write("  确认请键入 Y 并回车  >  ");
        if (!string.Equals(Console.ReadLine()?.Trim(), "Y", StringComparison.OrdinalIgnoreCase)) continue;
    }
    TryRun(command);
    Console.Write("\n  按回车返回…");
    if (Console.ReadLine() == null) return 0;
}

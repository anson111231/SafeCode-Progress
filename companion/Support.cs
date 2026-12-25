using System.Diagnostics;
using System.Text;
using System.Text.RegularExpressions;

namespace ProgressTools
{
    internal static class Locations
    {
        internal static readonly string Home = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
        internal static readonly string Support = OperatingSystem.IsMacOS()
            ? Path.Combine(Home, "Library/Application Support") : Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        internal static readonly string[] Families = { "AnthropicPBC.Claude_fnn82j28hfe8t", "Claude_pzs8sxrjxfjjc" };

        // macOS uses /var/folders by default and /tmp if TMPDIR is unset.
        // Normalize these two OS aliases only for our new temporary fixture.
        // Never resolve an arbitrary symlink in a user's profile.
        internal static string ScratchPath(string path)
        {
            if (OperatingSystem.IsMacOS())
            {
                foreach (var prefix in new[] { "/var", "/tmp" })
                    if (path.StartsWith(prefix + "/", StringComparison.Ordinal) &&
                        new DirectoryInfo(prefix).ResolveLinkTarget(true)?.FullName == "/private" + prefix)
                        return "/private" + path;
            }
            return path;
        }

        internal static string[] Children(string root) => Directory.Exists(root) ?
            Directory.GetDirectories(root).Where(path=>(File.GetAttributes(path)&FileAttributes.ReparsePoint)==0).ToArray() : [];

    }

    internal static class External
    {
        // Drain each pipe on its own blocking reader. In particular, do not
        // rely on the async Unix PipeStream/Socket completion path at shutdown.
        // The subprocess can emit many lines while the main thread times out.
        private sealed class Reader
        {
            private readonly Thread thread;
            private readonly StringBuilder? result;
            private bool failed, tooLarge;

            internal Reader(StreamReader input, bool keep)
            {
                result = keep ? new StringBuilder() : null;
                thread = new Thread(() =>
                {
                    try
                    {
                        var buffer = new char[4096];
                        int length;
                        while ((length = input.Read(buffer, 0, buffer.Length)) > 0)
                        {
                            if (result == null || tooLarge) continue;
                            if (result.Length + length > 8 * 1024 * 1024) tooLarge = true;
                            else result.Append(buffer, 0, length);
                        }
                    }
                    catch (Exception) { failed = true; }
                }) { IsBackground = true };
                thread.Start();
            }
            internal string Finish()
            {
                if (!thread.Join(5000)) throw new TimeoutException("本机组件输出未按时关闭。");
                if (failed || tooLarge) throw new IOException("本机组件输出异常或过大，已停止操作。");
                return result?.ToString().Trim() ?? "";
            }
        }

        internal static (int Code, string Text) Invoke(string file, IEnumerable<string> args,
            string? target=null, int timeout=45, string? cwd=null, string? sandbox=null)
        {
            var start=new ProcessStartInfo(file) {UseShellExecute=false,CreateNoWindow=true,RedirectStandardOutput=true,
                RedirectStandardError=true,RedirectStandardInput=true,StandardOutputEncoding=Encoding.UTF8,StandardErrorEncoding=Encoding.UTF8};
            if (cwd!=null) start.WorkingDirectory=cwd;
            if (sandbox!=null)
            {
                start.Environment["CLAUDE_CONFIG_DIR"]=Path.Combine(sandbox, "config");
                start.Environment["HOME"]=sandbox;
                start.Environment["USERPROFILE"]=sandbox;
                start.Environment["ANTHROPIC_BASE_URL"]="http://127.0.0.1:1";
                start.Environment["ANTHROPIC_API_KEY"]="offline-test";
                start.Environment.Remove("ANTHROPIC_AUTH_TOKEN");
                start.Environment.Remove("CLAUDE_CODE_OAUTH_TOKEN");
            }
            foreach(var item in args) start.ArgumentList.Add(item);
            if(target!=null) start.Environment["SC_VERIFY_TARGET"]=target;
            start.Environment["CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC"]="1";
            start.Environment["DISABLE_AUTOUPDATER"]="1";
            using var p=Process.Start(start) ?? throw new IOException("无法启动本机组件。");
            p.StandardInput.Close();
            var output=new Reader(p.StandardOutput,true);
            var errors=new Reader(p.StandardError,false);
            bool timedOut=!p.WaitForExit(timeout*1000);
            if (timedOut)
            {
                if (!p.HasExited) p.Kill(true);
                if (!p.WaitForExit(5000)) throw new TimeoutException("本次检查未能及时退出。");
            }
            var text=output.Finish();
            errors.Finish();
            if (timedOut) throw new TimeoutException("本次检查超时。");
            return (p.ExitCode,text);
        }

        internal static string? WindowsSignatureError(int code, string output)
        {
            if (code==21) return "W02 · Windows 未确认引擎签名，未运行该文件。";
            if (code!=0) return "W03 · 系统验签未能完成，请检查 PowerShell 和系统策略。";
            var publisher=output.Trim().TrimStart('\uFEFF');
            if (publisher.Length==0) return "W03 · 系统未返回签名信息。";
            return Regex.IsMatch(publisher, @"\AAnthropic(?:,? (?:PBC|Inc\.?))?\z",
                RegexOptions.IgnoreCase|RegexOptions.CultureInvariant) ? null :
                "W04 · 签名发布者不匹配，未运行该文件。";
        }

        internal static string? VerificationError(string executable, bool verbose=false)
        {
            if (OperatingSystem.IsMacOS())
                return Invoke("/usr/bin/codesign", ["--verify","--strict","-R=anchor apple generic and certificate leaf[subject.OU] = \"Q6L2SF6YDW\"",executable]).Code==0
                    ? null : "Claude Code 引擎签名未通过。";
            if (OperatingSystem.IsWindows())
            {
                var ps7=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),"PowerShell","7","pwsh.exe");
                bool modern=Path.IsPathFullyQualified(ps7) && File.Exists(ps7);
                var host=modern ? ps7 : Path.Combine(Environment.SystemDirectory,@"WindowsPowerShell\v1.0\powershell.exe");
                if (verbose) Console.WriteLine("引擎检查 · 已找到候选文件 · "+(modern?"PowerShell 7":"Windows PowerShell"));
                // Never launch a candidate on exit code alone. The signature
                // must be Valid and the actual signer must be allowlisted.
                const string script="""
                    $ErrorActionPreference = 'Stop'
                    try {
                        $s = Microsoft.PowerShell.Security\Get-AuthenticodeSignature -LiteralPath $env:SC_VERIFY_TARGET
                        if ($null -eq $s -or $null -eq $s.SignerCertificate -or $s.Status -ne 'Valid') { exit 21 }
                        [Console]::Out.WriteLine($s.SignerCertificate.GetNameInfo('SimpleName',$false))
                        exit 0
                    } catch { exit 22 }
                    """;
                try
                {
                    var reply=Invoke(host, ["-NoLogo","-NonInteractive","-NoProfile","-Command",script],executable);
                    return WindowsSignatureError(reply.Code,reply.Text);
                }
                catch (Exception e) when (e is System.ComponentModel.Win32Exception or IOException or TimeoutException)
                { return WindowsSignatureError(22,""); }
            }
            return "当前平台不受支持。";
        }
    }
}

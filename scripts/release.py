#!/usr/bin/env python3
"""Build redistributable archives from a short allowlist. No local configuration is shipped."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import platform
import stat
import subprocess
import tempfile
import time
import xml.etree.ElementTree as ET
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED

ROOT = Path(__file__).resolve().parents[1]
DIST = ROOT / "dist"
WORK = ROOT / ".work/release"
VERSION = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))["version"]
PLUGIN = "plugins/safecode-progress/"
NAMES = {"osx-arm64": "macOS-arm64", "win-x64": "Windows-x64-TEST", "offline": "offline"}
FILES = [".claude-plugin/marketplace.json"] + [PLUGIN + part for part in [
    "README.md", "LICENSE", ".claude-plugin/plugin.json", ".claude-plugin/icon.png", "hooks/hooks.json",
    "hooks/register.js", "hooks/activity.js", "tests/desktop.test.ts"]]


def sources():
    plugin = json.loads((ROOT / PLUGIN / ".claude-plugin/plugin.json").read_text(encoding="utf-8"))
    project = ET.parse(ROOT / "companion/ProgressTools.csproj")
    manifest = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))
    license_data = (ROOT / "LICENSE").read_bytes()
    if not (manifest.get("license") == plugin.get("license") ==
            project.findtext("./PropertyGroup/PackageLicenseExpression") == "MIT") or (
            (ROOT / PLUGIN / "LICENSE").read_bytes() != license_data or
            not license_data.startswith(b"MIT License") or b"Permission is hereby granted" not in license_data):
        raise ValueError("Missing or inconsistent MIT licensing in source, plugin or manager")
    if plugin["version"] != VERSION or project.findtext("./PropertyGroup/Version") != VERSION:
        raise ValueError("Plugin and manager versions must agree")
    if ('CurrentVersion => "' + VERSION + '"') not in (ROOT / "companion/PluginManager.cs").read_text(encoding="utf-8"):
        raise ValueError("Manager version mismatch")
    if VERSION not in (ROOT / "docs/安装说明.txt").read_text(encoding="utf-8").splitlines()[0]:
        raise ValueError("Installation notes must correspond to this version")
    # Running --plugin-dir can create a local type cache and editor settings.
    generated = ROOT / PLUGIN / ".claude-plugin/types"
    found = {p.relative_to(ROOT).as_posix() for p in (ROOT / PLUGIN).rglob("*")
             if p.is_file() and p.name != ".DS_Store" and generated not in p.parents
             and p != ROOT / PLUGIN / "tsconfig.json"}
    if found != set(FILES[1:]) or any((ROOT / f).is_symlink() for f in FILES):
        raise ValueError("Plugin file list differs from the package allowlist")
    return {"marketplace/" + f: (ROOT / f).read_bytes() for f in FILES}


def manager(rid):
    out = WORK / (rid + ("-native" if rid == "osx-arm64" else ""))
    name = "SafeCode-Progress" + (".exe" if rid == "win-x64" else "")
    if rid == "osx-arm64" and platform.system() != "Darwin":
        raise RuntimeError("The macOS package must be compiled and signed on a Mac.")
    flags = (["-p:PublishAot=true", "-p:StripSymbols=true"] if rid == "osx-arm64" else
             ["-p:PublishSingleFile=true", "-p:IncludeNativeLibrariesForSelfExtract=true",
              "-p:EnableCompressionInSingleFile=true"])
    subprocess.run(["dotnet", "publish", "companion", "-c", "Release", "-r", rid, "--self-contained", "true",
                    *flags, "-o", str(out)], check=True, cwd=ROOT)
    path = out / name
    data = {}
    if rid.startswith("osx"):
        subprocess.run(["codesign", "--force", "--sign", "-", "--timestamp=none", str(path)], check=True)
        subprocess.run(["codesign", "--verify", "--strict", str(path)], check=True)
        data["安装与管理.command"] = b'#!/bin/zsh\ncd -P -- "$(dirname "$0")" || exit 1\nexec ./SafeCode-Progress\n'
    db = ROOT / ("companion/bin/Release/net10.0/" + rid + "/SafeCode-Progress.deps.json")
    libraries = json.loads(db.read_text(encoding="utf-8-sig"))["libraries"]
    key = next(k for k in libraries if k.startswith("runtimepack.Microsoft.NETCore.App.Runtime." + rid + "/"))
    pack, version = key[len("runtimepack."):].split("/")
    locations = json.loads((ROOT / "companion/obj/project.assets.json").read_text(encoding="utf-8-sig"))["packageFolders"]
    if rid == "osx-arm64":
        for package in ("runtime.osx-arm64.microsoft.dotnet.ilcompiler", "microsoft.dotnet.ilcompiler"):
            for folder in locations:
                notice = Path(folder) / package / version / "THIRD-PARTY-NOTICES.TXT"
                if notice.is_file():
                    data["licenses/" + package + "-NOTICES.TXT"] = notice.read_bytes()
                    break
    locations = [Path(p) / pack.lower() / version for p in locations]
    if os.getenv("DOTNET_ROOT"):
        locations.append(Path(os.environ["DOTNET_ROOT"]) / "packs" / pack / version)
    for item in ("LICENSE.TXT", "THIRD-PARTY-NOTICES.TXT"):
        license_path = next((base / item for base in locations if (base / item).is_file()), None)
        if license_path is None:
            raise FileNotFoundError("Missing runtime notice " + str(pack) + "/" + version + "/" + item)
        data["licenses/dotnet-" + item] = license_path.read_bytes()
    data[name] = path.read_bytes()
    return data


def build(rid):
    entries = sources()
    entries["LICENSE"] = (ROOT / "LICENSE").read_bytes()
    entries["NOTICE.txt"] = (ROOT / "NOTICE").read_bytes()
    instructions = (ROOT / "docs/安装说明.txt").read_text(encoding="utf-8")
    if rid == "offline":
        instructions = ("SafeCode Progress " + VERSION + " · 仅含插件市场\n\n" +
                        "本包没有管理程序。解压后请保留 marketplace 文件夹。\n\n离线目录安装\n\n" +
                        instructions.split("\n离线目录安装\n\n")[1].split("\n回退\n")[0] +
                        "\n在 Claude 的插件管理中禁用或卸载。只支持本地 Code 会话。\n" +
                        "\n测试反馈请见 https://github.com/anson111231/SafeCode-Progress/issues/new/choose\n" +
                        "公开反馈时请勿粘贴日志、配置、会话文本或任何凭据。\n")
    else:
        entries.update(manager(rid))
    if rid == "win-x64":
        guide = (ROOT / "docs/Windows测试说明.txt").read_text(encoding="utf-8")
        if VERSION not in guide.splitlines()[0] or "Windows x64 测试版" not in guide.splitlines()[0]:
            raise ValueError("Windows test guide does not match this release")
        entries["Windows测试版-先读我.txt"] = guide.replace("\n", "\r\n").encode("utf-8-sig")
        instructions = "Windows x64 测试版 · 请先阅读「Windows测试版-先读我.txt」，隔离测试失败请停止。\n\n" + instructions
    entries["安装说明.txt"] = instructions.replace("\n", "\r\n").encode("utf-8-sig")
    base = "SafeCode-Progress-" + VERSION + "-" + NAMES[rid]
    filename = DIST / (base + ".zip")
    with tempfile.TemporaryDirectory(dir=WORK) as tmp:
        target = Path(tmp) / filename.name
        with ZipFile(target, "x") as archive:
            for name, content in sorted(entries.items()):
                meta = ZipInfo(base + "/" + name, time.gmtime()[:6])
                meta.create_system = 3
                executable = name.endswith((".exe", ".command")) or name == "SafeCode-Progress"
                meta.external_attr = (stat.S_IFREG | (0o755 if executable else 0o644)) << 16
                archive.writestr(meta, content, compress_type=ZIP_DEFLATED, compresslevel=6)
        with ZipFile(target) as archive:
            if archive.testzip() is not None or len(archive.namelist()) != len(entries):
                raise RuntimeError("CRC or package count mismatch")
            for name, content in entries.items():
                if archive.read(base + "/" + name) != content:
                    raise RuntimeError("Unpacked content mismatch")
        os.replace(target, filename)
    print("PASS", filename.name)


def checksum():
    expected = {f"SafeCode-Progress-{VERSION}-{name}.zip" for name in NAMES.values()}
    files = sorted(DIST.glob("SafeCode-Progress-" + VERSION + "-*.zip"))
    if any(p.name not in expected or p.is_symlink() for p in files):
        raise ValueError("Move old or unrecognized builds out of dist before packaging")
    lines = [hashlib.sha256(p.read_bytes()).hexdigest() + "  " + p.name for p in files]
    if not lines:
        raise ValueError("No release packages")
    (DIST / "SHA256SUMS.txt").write_bytes(("\n".join(lines) + "\n").encode("ascii"))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("targets", nargs="+", choices=list(NAMES) + ["checksums"])
    DIST.mkdir(exist_ok=True)
    WORK.mkdir(exist_ok=True, parents=True)
    for target in parser.parse_args().targets:
        if target != "checksums":
            build(target)
    checksum()

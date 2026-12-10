from __future__ import annotations

import argparse
import json
import re
import shutil
import subprocess
import sys
import tomllib
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1]
DEFAULT_PLUGIN = REPO_ROOT / "plugins" / "ai-harness"
REGISTER = Path("hooks") / "register.ts"
VALIDATE_TIMEOUT_SECONDS = 180
KEYS = ("hooks", "calls", "env_reads")

FORBIDDEN_HOOKS = re.compile(r"^(tool\.check|tool\.call|prompt\.submit)$")
FORBIDDEN_CALLS = re.compile(
    r"^(prompt\.submit|model\..+|env\.set|http\..+|net\..+|fetch.*|mcp\..+|tool\..+|agent\..+)$"
)
HOOK = re.compile(r"""\bon\(\s*["']([a-z]+\.[a-zA-Z.]+)["']""")
DOLLAR_CALL = re.compile(r"\$\.([a-z]+)\s*\.([a-zA-Z]+)\b")
ENV_READ = re.compile(r"""\$\.env\.get\(\s*["']([A-Za-z_][A-Za-z0-9_]*)["']""")
DOLLAR_HANDED_ON = re.compile(r"[\w.]+\(\s*\$\s*[,)]")


class Unable(Exception):
    pass


def allowlist(plugin: Path) -> dict[str, set[str]]:
    path = plugin / "ALLOWLIST.toml"
    try:
        data = tomllib.loads(path.read_text(encoding="utf-8"))
    except (OSError, tomllib.TOMLDecodeError) as error:
        raise Unable(f"{path}: {error}") from error
    allowed = {key: set(data.get(key, [])) for key in KEYS}
    if not allowed["calls"]:
        raise Unable(f"{path}: names no call, so every comparison would be vacuous")
    return allowed


def forbidden(hooks: set[str], calls: set[str]) -> list[str]:
    return [f"hook {hook} is forbidden" for hook in sorted(hooks) if FORBIDDEN_HOOKS.match(hook)] + [
        f"call {call} is forbidden" for call in sorted(calls) if FORBIDDEN_CALLS.match(call)
    ]


def source_problems(plugin: Path) -> list[str]:
    allowed = allowlist(plugin)
    problems = forbidden(allowed["hooks"], allowed["calls"])
    try:
        register = (plugin / REGISTER).read_text(encoding="utf-8")
    except OSError as error:
        raise Unable(f"{plugin / REGISTER}: {error}") from error
    hooks = set(HOOK.findall(register))
    calls = {f"{noun}.{verb}" for noun, verb in DOLLAR_CALL.findall(register)}
    reads = set(ENV_READ.findall(register))
    problems += [f"hook {hook} is not in the allowlist" for hook in sorted(hooks - allowed["hooks"])]
    problems += [f"call {call} is not in the allowlist" for call in sorted(calls - allowed["calls"])]
    problems += [f"env read {name} is not in the allowlist" for name in sorted(reads - allowed["env_reads"])]
    problems += [p for p in forbidden(hooks, calls) if p not in problems]
    for number, line in enumerate(register.splitlines(), 1):
        if DOLLAR_HANDED_ON.search(line):
            problems.append(f"{REGISTER}:{number}: $ handed on rather than called")
    for path in sorted((plugin / "hooks").rglob("*.ts")):
        relative = path.relative_to(plugin)
        if relative == REGISTER or path.name.endswith(".test.ts") or "tests" in relative.parts:
            continue
        for number, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
            if DOLLAR_CALL.search(line):
                problems.append(f"{relative}:{number}: a $ call outside {REGISTER}")
    return problems


def validate_uses(binary: str, plugin: Path) -> dict[str, dict]:
    try:
        result = subprocess.run(
            [binary, "plugin", "validate", "--json", str(plugin)],
            capture_output=True,
            text=True,
            timeout=VALIDATE_TIMEOUT_SECONDS,
            check=False,
        )
    except (OSError, subprocess.TimeoutExpired) as error:
        raise Unable(f"claude plugin validate --json {plugin}: {error}") from error
    try:
        report = json.loads(result.stdout)
    except json.JSONDecodeError as error:
        detail = (result.stderr or result.stdout)[:400]
        raise Unable(
            f"claude plugin validate --json {plugin} exited {result.returncode} with no JSON: {detail!r}"
        ) from error
    return {
        module["module"]: module["uses"]
        for content in report.get("contents", [])
        for module in content.get("modules", [])
    }


def validate_problems(binary: str, plugin: Path) -> list[str]:
    allowed = allowlist(plugin)
    modules = validate_uses(binary, plugin)
    if not modules:
        return ["validate reported no hooks module"]
    problems: list[str] = []
    for module, uses in sorted(modules.items()):
        found = {
            "hooks": set(uses.get("events", [])),
            "calls": set(uses.get("calls", [])),
            "env_reads": set(uses.get("env", {}).get("reads", [])),
        }
        if not found["calls"]:
            problems.append(f"{module} validate reported no call, so the comparison would be vacuous")
        for key in KEYS:
            problems += [
                f"{module} {key}: {item} is not in the allowlist" for item in sorted(found[key] - allowed[key])
            ]
            problems += [
                f"{module} {key}: {item} is allow-listed but not reported" for item in sorted(allowed[key] - found[key])
            ]
        problems += [f"{module} {p}" for p in forbidden(found["hooks"], found["calls"])]
        problems += [
            f"{module} env write {name} is forbidden" for name in sorted(uses.get("env", {}).get("writes", []))
        ]
        problems += [
            f"{module} network host {host} is forbidden" for host in sorted(uses.get("hosts", {}).get("named", []))
        ]
    return problems


def plugins(paths: list[str]) -> list[Path]:
    return [Path(path).resolve() for path in paths] if paths else [DEFAULT_PLUGIN]


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(
        description=(
            "Hold each plugin to its ALLOWLIST.toml, by a source scan of hooks/register.ts and by "
            "the uses that `claude plugin validate --json` reports. Exit 0 clean, 1 on any "
            "problem, 2 when a plugin or claude cannot be read."
        )
    )
    parser.add_argument("--no-validate", action="store_true", help="run the source scan only")
    parser.add_argument("plugins", nargs="*", help="plugin directories (default: plugins/ai-harness)")
    args = parser.parse_args(argv)
    binary = None
    if not args.no_validate:
        binary = shutil.which("claude")
        if binary is None:
            print("allowlist: claude is not on PATH; pass --no-validate for the source scan only", file=sys.stderr)
            return 2
    total = 0
    try:
        targets = plugins(args.plugins)
        for plugin in targets:
            problems = source_problems(plugin)
            if binary is not None:
                problems += validate_problems(binary, plugin)
            for problem in problems:
                print(f"{plugin.name}: {problem}")
            total += len(problems)
    except Unable as error:
        print(f"allowlist: unable: {error}", file=sys.stderr)
        return 2
    readings = "source scan" if binary is None else "source scan and validate"
    print(f"allowlist: {len(targets)} plugin(s) checked by {readings}, {total} problem(s)")
    return 1 if total else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))

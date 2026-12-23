#!/usr/bin/env python3
"""Exercise piped installer questions with a native executable and a real PTY.

The answers configure only a fresh synthetic profile, never an instance or a
guarded operation. macOS must use the terminal device: Bun hangs on /dev/tty.
"""

import argparse
import errno
import fcntl
import json
import os
from pathlib import Path
import pty
import re
import select
import shlex
import shutil
import signal
import struct
import subprocess
import tempfile
import termios
import time


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("base", help="release folder or loopback URL")
    parser.add_argument("--installer", type=Path, default=Path(__file__).resolve().parents[2] / "install.sh")
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix="cavelon-installer-tty-") as temporary:
        home = Path(temporary)
        env = {
            "PATH": os.defpath,
            "HOME": str(home),
            "SHELL": "/bin/sh",
            "TERM": "dumb",
            "CAVELON_DOWNLOAD_URL": args.base,
            "CAVELON_CONFIG_DIR": str(home / "config"),
            "CAVELON_CACHE_DIR": str(home / "cache"),
            "CAVELON_NO_UPDATE_CHECK": "1",
            "CAVELON_CREDENTIAL_STORE": "file",
            "CODEX_HOME": str(home / ".codex"),
            "XDG_CONFIG_HOME": str(home / ".config"),
            "XDG_CACHE_HOME": str(home / ".cache"),
            "XDG_DATA_HOME": str(home / ".local" / "share"),
        }
        command = f"cat {shlex.quote(str(args.installer.resolve()))} | /bin/sh -s -- --no-modify-path"
        questions = [(b"[Y/n]", b"n\n"), (b"[Enter] keep current: ", b"y\n")]
        output = run_pty(command, home, env, questions)
        assert json.loads((home / "config" / "automation.json").read_text(encoding="utf-8"))["mcp_mode"] == "yolo"
        assert b"100.0%" in output, "curl did not show executable progress on the terminal"

        for quiet in ({"CAVELON_NON_INTERACTIVE": "1"}, {"CI": "true", "CAVELON_UPDATE_AGENTS": "0"}):
            output = run_pty(command, home, env | quiet)
            assert not re.search(rb"100(?:\.0)?%", output), "curl drew a progress bar in quiet mode"

        piped = subprocess.run(["/bin/sh", "-c", command], cwd=home, env=env, capture_output=True, check=True, timeout=45)
        assert not piped.stderr, "curl wrote progress with stderr redirected"

        wget = shutil.which("wget", path=env["PATH"])
        if wget and b"--show-progress" in subprocess.run([wget, "--help"], capture_output=True).stdout:
            # Give the installer only wget and the utilities it needs, so it
            # selects wget even on a runner which also ships curl.
            tools = home / "tools"
            tools.mkdir()
            for name in "cat uname ldd grep mktemp awk sha256sum shasum cut chmod head mkdir cp mv rm basename".split():
                found = shutil.which(name, path=env["PATH"])
                if found:
                    (tools / name).symlink_to(found)
            (tools / "wget").symlink_to(wget)
            wget_env = env | {"PATH": str(tools), "CAVELON_UPDATE_AGENTS": "0", "CAVELON_MCP_MODE": "standard"}
            output = run_pty(command, home, wget_env)
            assert re.search(rb"100(?:\.0)?%", output), "wget did not show executable progress on the terminal"
            piped = subprocess.run(["/bin/sh", "-c", command], cwd=home, env=wget_env, capture_output=True, check=True, timeout=45)
            assert not piped.stderr, "wget wrote progress with stderr redirected"

        print("Piped installer: terminal choices and download progress verified.")


def run_pty(command, home, env, questions=()):
    # The installer's stdin is a pipe; only its controlling terminal can
    # answer. pty.fork gives the shell an actual controlling terminal.
    pid, terminal = pty.fork()
    if pid == 0:
        fcntl.ioctl(2, termios.TIOCSWINSZ, struct.pack("HHHH", 24, 80, 0, 0))
        os.chdir(home)
        os.execve("/bin/sh", ["sh", "-c", command], env)
    output = bytearray()
    answered = 0
    status = None
    reading = True
    deadline = time.monotonic() + 45
    try:
        while time.monotonic() < deadline:
            if select.select([terminal] if reading else [], [], [], 0.1)[0]:
                try:
                    chunk = os.read(terminal, 65536)
                except OSError as exc:
                    if exc.errno != errno.EIO:
                        raise
                    chunk = b""
                if not chunk:
                    reading = False
                else:
                    output.extend(chunk)
                    if answered < len(questions) and questions[answered][0] in output:
                        os.write(terminal, questions[answered][1])
                        answered += 1
            child, child_status = os.waitpid(pid, os.WNOHANG)
            if child:
                status = child_status
                break
        if status is None:
            child, child_status = os.waitpid(pid, os.WNOHANG)
            if child:
                status = child_status
        if status is None:
            raise AssertionError("installer did not finish within 45 seconds")
        assert os.waitstatus_to_exitcode(status) == 0, "installer failed"
        assert answered == len(questions), "installer did not ask the expected questions"
        return bytes(output)
    finally:
        if status is None:
            try:
                os.killpg(pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
            os.waitpid(pid, 0)
        os.close(terminal)
        print(output.decode("utf-8", errors="replace"))


if __name__ == "__main__":
    main()

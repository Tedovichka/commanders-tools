#!/usr/bin/env python3
"""Drives a running client over its -control socket (ControlServer.h) and keeps the pictures as PNG.

    drive.py <port> <user data folder> <out folder> <script>

A line of the script is a command of the game, or:
    wait <seconds>          the wall clock
    until <seconds> <text>  asks for status until its reply holds the text
    shot <name>             a picture of the window, <out>/<name>.png
    set NAME <path> <command>  $NAME in the lines after it is that part of the reply: x,y joins with a space; of the
                            objects of a reply the first of a template, as AmericaVehicleDozer.id
The replies go to stdout. Ends the game with quit at the end of the script.
"""
import base64, json, os, re, socket, struct, sys, time, zlib


class Socket:
    def __init__(self, port, wait):
        end = time.time() + wait
        while True:
            try:
                self.s = socket.create_connection(("127.0.0.1", port), 5)
                break
            except OSError:
                if time.time() > end:
                    raise
                time.sleep(0.25)
        self.s.settimeout(90)
        key = base64.b64encode(os.urandom(16)).decode()
        self.s.sendall(f"GET / HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
                       f"Sec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\n\r\n".encode())
        head = b""
        while b"\r\n\r\n" not in head:
            piece = self.s.recv(1)
            if not piece:
                raise OSError("closed in the handshake")
            head += piece

    def take(self, n):
        out = b""
        while len(out) < n:
            piece = self.s.recv(n - len(out))
            if not piece:
                raise OSError("closed")
            out += piece
        return out

    def ask(self, text):
        data, mask = text.encode(), os.urandom(4)
        head = bytes([0x81]) + (bytes([0x80 | len(data)]) if len(data) < 126 else bytes([0x80 | 126]) + struct.pack(">H", len(data)))
        self.s.sendall(head + mask + bytes(b ^ mask[i & 3] for i, b in enumerate(data)))
        first, size = self.take(2)
        size &= 127
        if size == 126:
            size = struct.unpack(">H", self.take(2))[0]
        elif size == 127:
            size = struct.unpack(">Q", self.take(8))[0]
        return self.take(size).decode("utf-8", "replace")


def png(bmp, path):
    data = open(bmp, "rb").read()
    offset, = struct.unpack_from("<I", data, 10)
    w, h, _, bits = struct.unpack_from("<iiHH", data, 18)
    step, stride = bits // 8, (w * bits // 8 + 3) & ~3
    rows = []
    for y in range(abs(h)):
        line = offset + (abs(h) - 1 - y if h > 0 else y) * stride
        row = data[line:line + w * step]
        rgb = bytearray(w * 3)
        rgb[0::3], rgb[1::3], rgb[2::3] = row[2::step], row[1::step], row[0::step]
        rows.append(b"\0" + bytes(rgb))
    chunk = lambda kind, body: struct.pack(">I", len(body)) + kind + body + struct.pack(">I", zlib.crc32(kind + body))
    with open(path, "wb") as f:
        f.write(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, abs(h), 8, 2, 0, 0, 0))
                + chunk(b"IDAT", zlib.compress(b"".join(rows), 6)) + chunk(b"IEND", b""))


def part(reply, path):
    try:
        data = json.loads(reply)
    except ValueError:
        return ""
    if "." in path:
        name, _, path = path.partition(".")
        data = next((o for o in data.get("objects", []) if o.get("template") == name), {})
    return " ".join(str(data.get(key, "")) for key in path.split(","))


def pictures(home):
    return {os.path.join(d, f): os.path.getsize(os.path.join(d, f)) for d, _, names in os.walk(home) for f in names if f.startswith("sshot")}


def main():
    port, home, out, script = int(sys.argv[1]), sys.argv[2], sys.argv[3], sys.argv[4]
    os.makedirs(out, exist_ok=True)
    game, names = Socket(port, 90), {}
    for line in open(script):
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        line = re.sub(r"\$([A-Z]+)", lambda m: names.get(m.group(1), m.group(0)), line)
        word, _, rest = line.partition(" ")
        if word == "set":
            name, path, command = rest.split(" ", 2)
            reply = game.ask(command)
            names[name] = part(reply, path)
            print(line, "=", names[name] or reply[:300], flush=True)
        elif word == "ids":
            # ids NAME <slot> <Template> [<Template>...]: the numbers of its objects of those templates, with commas
            name, slot, wanted = rest.split(" ", 2)
            # a scenario's army comes a moment after the match shows
            for _ in range(30):
                listed = json.loads(game.ask("objects " + slot)).get("objects", [])
                names[name] = ",".join(str(o["id"]) for o in listed if o.get("template") in wanted.split())
                if names[name]:
                    break
                time.sleep(0.2)
            print(line, "=", names[name] or "none", flush=True)
        elif word == "open":
            # open <window> <command>: the command again and again until the window is there
            window, command = rest.split(" ", 1)
            tries = 0
            while tries < 8 and window not in game.ask("uitree"):
                game.ask(command)
                tries += 1
                time.sleep(0.8)
            print(line, "after", tries, flush=True)
        elif word == "wait":
            time.sleep(float(rest))
        elif word == "until":
            limit, _, text = rest.partition(" ")
            end, reply = time.time() + float(limit), ""
            while time.time() < end:
                reply = game.ask("status")
                if text in reply:
                    break
                time.sleep(0.25)
            print("until", text, "->", reply[:300], flush=True)
        elif word == "shot":
            before = pictures(home)
            reply = game.ask("screenshot lines")
            end, new = time.time() + 15, None
            while time.time() < end and new is None:
                now = pictures(home)
                fresh = [p for p in now if p not in before and now[p] > 0]
                if fresh:
                    time.sleep(0.3)
                    new = fresh[0]
                time.sleep(0.05)
            if new is None:
                print("shot", rest, "none:", reply[:200], flush=True)
            elif new.endswith(".bmp"):
                png(new, os.path.join(out, rest + ".png"))
            else:
                os.replace(new, os.path.join(out, rest + os.path.splitext(new)[1]))
        else:
            print(line, "->", game.ask(line)[:int(os.environ.get("REPLY", "400"))], flush=True)
    try:
        game.ask("quit")
    except OSError:
        pass


main()

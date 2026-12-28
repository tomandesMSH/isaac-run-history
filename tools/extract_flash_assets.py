"""Extract the original Flash game's graphics for the web page: web/public/gfx/flash/ and its manifest.json.

Used when the page shows runs of the Flash version (FlashTBoI-RunHistory) instead of Rebirth's.

Usage: python tools/extract_flash_assets.py <isaac.swf> --ffdec <ffdec-cli.jar> [--java java]
isaac.swf is the decrypted game SWF, dumped from your own copy with FlashTBoI-RunHistory's flash/tools/swfdump.py.
Needs Pillow, Java and JPEXS FFDec.

Sprites of the game (SWF character ids):
  3354         items, frame = item id
  720          pills, cards and trinkets, frames 29 - 62 = trinket id
  6174, 6218   the boss intro's portraits and names, frame = boss id
  6314, 6400, 6466   a room's floor, side wall and top wall, frame = kind of room
"""
import argparse
import json
import os
import subprocess
import tempfile

from PIL import Image, ImageOps

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "web", "public", "gfx", "flash")
ITEMS, TRINKETS, PORTRAITS, NAMES, FLOOR, SIDE, TOP = 3354, 720, 6174, 6218, 6314, 6400, 6466

# key (the same as Rebirth's floors, for the music), name, frame of the room sprites
ROOMS = [("basement", "Basement", 1), ("cellar", "Cellar", 21), ("caves", "Caves", 4), ("catacombs", "Catacombs", 22),
         ("depths", "Depths", 7), ("necropolis", "Necropolis", 23), ("womb", "Womb", 10), ("sheol", "Sheol", 45),
         ("cathedral", "Cathedral", 26), ("chest", "The Chest", 27)]


def scaled(im, x, y):
    return im.resize((round(im.width * x), round(im.height * y)), Image.LANCZOS)


def room(frame):
    """A whole room at twice the game's size, put together like the game's room sprite (6468)."""
    out = Image.new("RGBA", (1364, 1279))

    def put(im, x, y):
        layer = Image.new("RGBA", out.size)
        layer.paste(im, (x, y))
        out.alpha_composite(layer)

    side, top = scaled(frame(SIDE), 0.95834, 0.98195), scaled(frame(TOP), 0.93651, 1.08014)
    put(frame(FLOOR), 20, 371)
    put(side, 1, 0)
    put(ImageOps.mirror(side), 1165, 1)
    put(ImageOps.flip(top), 46, 1048)
    put(top, 46, 289)
    return out.crop((42, 365, 1286, 1176))


def floor_tile(im):
    """The middle of a room's floor, mirrored so that it repeats without seams."""
    im = im.crop((160, 160, im.width - 160, im.height - 160)).convert("RGB")
    im = im.resize((im.width // 2, im.height // 2), Image.LANCZOS)
    tile = Image.new("RGB", (im.width * 2, im.height * 2))
    tile.paste(im, (0, 0))
    tile.paste(ImageOps.mirror(im), (im.width, 0))
    tile.paste(ImageOps.flip(tile.crop((0, 0, tile.width, im.height))), (0, im.height))
    return tile


def icon(im, size=128):
    """The drawing in the middle of a square, in the game's proportions."""
    box = im.getbbox()
    if not box:
        return None
    im = im.crop(box)
    if max(im.size) > size:
        im.thumbnail((size, size), Image.LANCZOS)
    out = Image.new("RGBA", (size, size))
    out.paste(im, ((size - im.width) // 2, (size - im.height) // 2))
    return out


def save(im, *path):
    path = os.path.join(OUT, *path)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    if path.endswith(".webp"):
        im.save(path, quality=82, method=6)
    else:
        im.quantize(255, method=Image.Quantize.FASTOCTREE, dither=Image.Dither.NONE).save(path, optimize=True)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("swf")
    ap.add_argument("--ffdec", required=True)
    ap.add_argument("--java", default="java")
    a = ap.parse_args()
    with tempfile.TemporaryDirectory() as tmp:
        ids = ",".join(map(str, (ITEMS, TRINKETS, PORTRAITS, NAMES, FLOOR, SIDE, TOP)))
        subprocess.run([a.java, "-Xmx4g", "-jar", a.ffdec, "-zoom", "2", "-format", "sprite:png", "-selectid", ids,
                        "-export", "sprite", tmp, a.swf], check=True, stdout=subprocess.DEVNULL)

        def frame(sprite, n):
            return Image.open(os.path.join(tmp, f"DefineSprite_{sprite}", f"{n}.png")).convert("RGBA")

        manifest = {"version": 1, "items": [], "trinkets": [], "bosses": {}, "backgrounds": [], "defaultBackground": "basement"}
        for kind, sprite, frames in (("items", ITEMS, range(1, 199)), ("trinkets", TRINKETS, range(29, 63))):
            for n in frames:
                im = icon(frame(sprite, n))
                if im:
                    save(im, kind, f"{n}.png")
                    manifest[kind].append(n)
        for n in range(1, 43):
            sizes = {}
            for key, sprite, limit, suffix in (("portrait", PORTRAITS, (340, 280), ""), ("nameImg", NAMES, (320, 90), "-name")):
                im = frame(sprite, n)
                if im.getbbox():
                    im = im.crop(im.getbbox())
                    im.thumbnail(limit, Image.LANCZOS)
                    save(im, "bosses", f"{n}{suffix}.png")
                    sizes[key] = [(im.width + 1) // 2, (im.height + 1) // 2]
            manifest["bosses"][n] = sizes
        for key, name, n in ROOMS:
            save(room(lambda sprite: frame(sprite, n)), "rooms", f"{key}.webp")
            save(floor_tile(frame(FLOOR, n)), "floors", f"{key}.webp")
            manifest["backgrounds"].append({"key": key, "name": name})
    with open(os.path.join(OUT, "manifest.json"), "w", encoding="utf-8", newline="\n") as f:
        json.dump(manifest, f)
        f.write("\n")
    print(len(manifest["items"]), "items,", len(manifest["trinkets"]), "trinkets,", len(manifest["bosses"]), "bosses,",
          len(ROOMS), "rooms")


if __name__ == "__main__":
    main()
